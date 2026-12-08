// Menyesuaikan program aktif ke hari lari pilihan atlet (mis. Minggu libur).
// Lari easy/recovery di hari yang tidak dipilih → libur; separuh km-nya pindah ke easy run terdekat di minggu
// yang sama (maks 14 km; tidak di minggu taper). Sesi keras / long run di hari terlarang TIDAK dipindah otomatis (dilaporkan).
import type { Change, PlanSnapshot } from "@/lib/engine/model";
import type { DayKey, Session } from "@/lib/engine/types";
import { isActive } from "@/lib/engine/snapshot";
import { scaleEasyPatch } from "@/lib/engine/build";
import { daysBetween } from "@/lib/dates";

const MOVABLE = new Set(["easy", "recovery", "easy_strides", "shakeout"]);
const TARGET = new Set(["easy", "easy_strides"]);
export const EASY_MAX_KM = 14;

export interface RunDaysAdjustment {
  changes: Change[];
  removed: Session[];
  /** km yang dipindah ke easy run lain */
  movedKm: number;
  /** km yang hilang dari program (tidak dipindah) */
  droppedKm: number;
  /** sesi keras/long di hari terlarang — perlu keputusan atlet */
  problems: Session[];
}

export function adjustToRunDays(snap: PlanSnapshot, runDays: DayKey[], today: string): RunDaysAdjustment {
  const allowed = new Set(runDays);
  const future = snap.sessions.filter((s) => isActive(s) && s.date >= today && s.type !== "race");
  const off = future.filter((s) => !allowed.has(s.day));
  const changes: Change[] = [];
  const removed: Session[] = [];
  const problems: Session[] = [];
  const added = new Map<string, number>();
  let movedKm = 0, droppedKm = 0;

  for (const s of off) {
    if (!MOVABLE.has(s.type)) { problems.push(s); continue; }
    changes.push({ op: "update_session", id: s.id, patch: { status: "rest", notes: [...s.notes, `Hari ${s.day} libur (pilihan atlet)`] } });
    removed.push(s);
    // minggu taper: volume tidak boleh naik (R11) → km hari libur tidak dipindah
    const taper = snap.weeks.find((w) => w.week === s.week)?.is_taper;
    const share = taper ? 0 : Math.round(s.planned_km * 0.5 * 2) / 2;
    const target = future
      .filter((t) => t.week === s.week && allowed.has(t.day) && TARGET.has(t.type) && t.id !== s.id)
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
    const factor = (t.planned_km + add) / t.planned_km;
    changes.push({ op: "update_session", id, patch: scaleEasyPatch(t, factor, `+${add} km dari hari libur`) });
  }
  return { changes, removed, movedKm: Math.round(movedKm * 10) / 10, droppedKm: Math.round(droppedKm * 10) / 10, problems };
}
