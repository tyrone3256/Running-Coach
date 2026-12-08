// Jadwal gym yang ikut program lari (satu kunjungan per hari, Minggu libur).
// Prinsip: beban kaki ditaruh LANGSUNG SETELAH 2 lari terberat minggu itu ("hari keras tetap keras,
// hari easy tetap easy"), tidak sehari sebelum long run, tidak di hari berurutan. Gym atas di hari tanpa lari.
import type { PlanSnapshot as FullSnapshot } from "@/lib/engine/model";
type PlanSnapshot = Pick<FullSnapshot, "weeks" | "sessions" | "races">;
import type { Session } from "@/lib/engine/types";
import { isActive } from "@/lib/engine/snapshot";
import { addDays, dayKey, daysBetween } from "@/lib/dates";

export interface GymPlan {
  title: string;
  detail: string;
  /** dikerjakan langsung setelah lari (satu kunjungan) */
  afterRun: boolean;
  legs: boolean;
}

/** Tanpa beban kaki berat sejak H-10 race. */
export const NO_LEGS_BEFORE_RACE_DAYS = 10;

const LONG = (s: Session) => s.type.startsWith("long") || s.type === "race";
const intensity = (s: Session) => (s.is_hard ? 2 : s.type === "easy_strides" || s.type === "easy_hill" ? 1 : 0);

function weekDates(snap: PlanSnapshot, date: string) {
  const w = snap.weeks.slice().reverse().find((x) => x.start <= date && daysBetween(x.start, date) < 7);
  if (!w) return null;
  return { week: w, dates: Array.from({ length: 7 }, (_, i) => addDays(w.start, i)) };
}

/** Hari gym kaki minggu ini: maks 2 lari non-long terberat, tidak berurutan, bukan H-1 long run. */
export function legDays(snap: PlanSnapshot, date: string): string[] {
  const wk = weekDates(snap, date);
  if (!wk) return [];
  const runs = snap.sessions.filter((s) => isActive(s) && wk.dates.includes(s.date));
  const longDates = runs.filter(LONG).map((s) => s.date);
  const cand = runs
    .filter((s) => !LONG(s) && s.type !== "recovery" && s.type !== "shakeout" && !longDates.includes(addDays(s.date, 1)))
    .sort((a, b) => intensity(b) - intensity(a) || a.date.localeCompare(b.date));
  const picked: string[] = [];
  for (const s of cand) {
    if (picked.length === 2) break;
    if (picked.some((d) => Math.abs(daysBetween(d, s.date)) < 2)) continue;
    picked.push(s.date);
  }
  return picked.sort();
}

/** Hari gym atas: maks 2 hari tanpa lari (bukan Minggu) — hari pertama & terakhir yang tersedia. */
export function upperDays(snap: PlanSnapshot, date: string): string[] {
  const wk = weekDates(snap, date);
  if (!wk) return [];
  const runDates = new Set(snap.sessions.filter((s) => isActive(s)).map((s) => s.date));
  const free = wk.dates.filter((d) => dayKey(d) !== "sun" && !runDates.has(d));
  if (free.length <= 2) return free;
  return [free[0], free[free.length - 1]];
}

export function gymForDay(snap: PlanSnapshot, date: string): GymPlan | null {
  if (dayKey(date) === "sun") return null;
  const wk = weekDates(snap, date);
  if (!wk) return null;
  const nextRace = snap.races.filter((r) => r.date >= date).sort((a, b) => a.date.localeCompare(b.date))[0];
  const toRace = nextRace ? daysBetween(date, nextRace.date) : Infinity;
  if (toRace <= 3) return null; // segar untuk race
  const light = wk.week.is_recovery_week || wk.week.is_taper;
  const sets = light ? "2 set, beban −20%, RPE ≤6" : "3 set, RPE ≤7 (sisakan 2–3 repetisi)";

  const legs = legDays(snap, date);
  const li = legs.indexOf(date);
  if (li >= 0) {
    if (toRace <= NO_LEGS_BEFORE_RACE_DAYS) {
      return { title: "Core + mobilitas (setelah lari)", detail: `Tanpa beban kaki — H-${toRace} race. Plank, dead bug, side plank, mobilitas pinggul 10–15′.`, afterRun: true, legs: false };
    }
    return li === 0
      ? { title: "Squat + quads (langsung setelah lari)", detail: `Low-bar squat ×5, split squat ×8/kaki, calf raise ×12 — ${sets}. Tidak sampai gagal. ±30′.`, afterRun: true, legs: true }
      : { title: "Deadlift + hamstring/glute (langsung setelah lari)", detail: `Deadlift ×5, RDL/hip thrust ×8, Copenhagen plank — ${sets}. Tidak sampai gagal. ±30′.`, afterRun: true, legs: true };
  }

  const upper = upperDays(snap, date);
  const ui = upper.indexOf(date);
  if (ui >= 0) {
    const dayBeforeLong = snap.sessions.some((s) => isActive(s) && LONG(s) && s.date === addDays(date, 1));
    return ui === 0
      ? { title: "Gym atas – bahu + core", detail: "Overhead press, row, lat pulldown/pull-up, dead bug. ±40′. Tanpa beban kaki.", afterRun: false, legs: false }
      : { title: "Gym atas – dada + punggung + core", detail: `Bench press, row, push-up, side plank. ±40′. Tanpa beban kaki${dayBeforeLong ? " (besok long run)" : ""}.`, afterRun: false, legs: false };
  }
  return null;
}
