// Menyesuaikan program aktif ke hari lari pilihan atlet (mis. Sen/Rab/Kam/Sab, Minggu libur).
// 1) Sesi di hari yang tidak dipilih DIPINDAH ke hari lari kosong di minggu yang sama bila jarak aman:
//    sesi keras/long ≥48 jam dari sesi keras/long lain dan bukan H-1 long run.
// 2) Bila tidak ada tempat: lari ringan → libur, separuh km ke easy run terdekat (maks 14 km, tidak di taper);
//    sesi keras/long → dilaporkan (tidak diubah).
// Sesi hari ini & yang sudah lewat tidak disentuh. Minggu taper: tidak ada pemindahan (R11), hanya
// lari ringan hari Minggu yang diliburkan.
import type { Change, PlanSnapshot } from "@/lib/engine/model";
import type { DayKey, Session } from "@/lib/engine/types";
import { DAY_KEYS } from "@/lib/engine/types";
import { isActive } from "@/lib/engine/snapshot";
import { scaleEasyPatch } from "@/lib/engine/build";
import { addDays, daysBetween } from "@/lib/dates";

const MOVABLE = new Set(["easy", "recovery", "easy_strides", "shakeout"]);
const TARGET = new Set(["easy", "easy_strides"]);
export const EASY_MAX_KM = 14;
const KEY = (s: Pick<Session, "is_hard" | "type">) => s.is_hard || s.type.startsWith("long") || s.type === "race";

export interface RunDaysAdjustment {
  changes: Change[];
  moved: Array<{ session: Session; to: string }>;
  /** sesi keras di hari non-pilihan pada minggu taper: susunan taper tidak diubah (R11), dibiarkan */
  keptTaper: Session[];
  removed: Session[];
  movedKm: number;
  droppedKm: number;
  problems: Session[];
}

export function adjustToRunDays(snap: PlanSnapshot, runDays: DayKey[], today: string): RunDaysAdjustment {
  const allowed = new Set(runDays);
  const active = snap.sessions.filter(isActive);
  // posisi sesi setelah perpindahan (untuk cek jarak antar sesi kunci)
  const pos = new Map(active.map((s) => [s.id, s.date]));
  const occupied = new Set(active.map((s) => s.date));
  const off = active
    .filter((s) => s.date > today && s.type !== "race" && !allowed.has(s.day))
    .sort((a, b) => Number(KEY(b)) - Number(KEY(a)) || a.date.localeCompare(b.date));

  const changes: Change[] = [];
  const moved: RunDaysAdjustment["moved"] = [];
  const removed: Session[] = [];
  const problems: Session[] = [];
  const keptTaper: Session[] = [];
  const added = new Map<string, number>();
  let movedKm = 0, droppedKm = 0;

  const keyDates = (exceptId: string) => active.filter((x) => x.id !== exceptId && KEY(x)).map((x) => pos.get(x.id)!);
  const longDates = () => active.filter((x) => x.type.startsWith("long")).map((x) => pos.get(x.id)!);
  const weekStart = (s: Session) => snap.weeks.find((w) => w.week === s.week)!.start;

  for (const s of off) {
    const isTaper = !!snap.weeks.find((w) => w.week === s.week)?.is_taper;
    // minggu taper: tidak ada pemindahan (R11); hari Minggu tetap diliburkan bila sesi ringan
    if (isTaper && (!MOVABLE.has(s.type) || s.day !== "sun")) { keptTaper.push(s); continue; }
    const start = weekStart(s);
    const cands = DAY_KEYS.map((d, i) => ({ d, date: addDays(start, i) }))
      .filter(({ d, date }) => allowed.has(d) && date > today && !occupied.has(date))
      .filter(({ date }) => {
        if (!KEY(s)) return true;
        if (keyDates(s.id).some((k) => Math.abs(daysBetween(k, date)) < 2)) return false;
        return !s.type.startsWith("long") ? !longDates().includes(addDays(date, 1)) : true;
      })
      .sort((a, b) => Math.abs(daysBetween(a.date, s.date)) - Math.abs(daysBetween(b.date, s.date)) || a.date.localeCompare(b.date));
    const to = isTaper ? undefined : cands[0];
    if (to) {
      changes.push({ op: "update_session", id: s.id, patch: { date: to.date, day: to.d, moved_from: s.date, notes: [...s.notes, `Dipindah dari ${s.day} (hari lari pilihan atlet)`] } });
      occupied.delete(s.date);
      occupied.add(to.date);
      pos.set(s.id, to.date);
      moved.push({ session: s, to: to.date });
      continue;
    }
    if (!MOVABLE.has(s.type)) { problems.push(s); continue; }
    changes.push({ op: "update_session", id: s.id, patch: { status: "rest", notes: [...s.notes, `Hari ${s.day} libur (pilihan atlet)`] } });
    occupied.delete(s.date);
    removed.push(s);
    const taper = snap.weeks.find((w) => w.week === s.week)?.is_taper;
    const share = taper ? 0 : Math.round(s.planned_km * 0.5 * 2) / 2;
    const target = active
      .filter((t) => t.week === s.week && t.date > today && allowed.has(t.day) && TARGET.has(t.type) && t.id !== s.id)
      .sort((a, b) => Math.abs(daysBetween(a.date, s.date)) - Math.abs(daysBetween(b.date, s.date)))[0];
    if (!target || share <= 0) { droppedKm += s.planned_km; continue; }
    const cur = target.planned_km + (added.get(target.id) ?? 0);
    const add = Math.max(0, Math.min(share, EASY_MAX_KM - cur));
    if (add > 0) added.set(target.id, (added.get(target.id) ?? 0) + add);
    movedKm += add;
    droppedKm += s.planned_km - add;
  }
  for (const [id, add] of added) {
    const t = snap.sessions.find((x) => x.id === id)!;
    changes.push({ op: "update_session", id, patch: scaleEasyPatch(t, (t.planned_km + add) / t.planned_km, `+${add} km dari hari libur`) });
  }
  return { changes, moved, keptTaper, removed, movedKm: Math.round(movedKm * 10) / 10, droppedKm: Math.round(droppedKm * 10) / 10, problems };
}
