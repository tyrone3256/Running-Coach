// Jadwal gym yang ikut program lari (satu kunjungan per hari, Minggu libur).
// Keputusan atlet: latihan kaki TIDAK digabung dengan lari kualitas. Gym kaki hanya di hari TANPA lari,
// dengan jeda ≥48 jam ke sesi kunci berikutnya (lari keras / long run); gym atas di hari tanpa lari lainnya.
import type { PlanSnapshot as FullSnapshot } from "@/lib/engine/model";
import type { Session } from "@/lib/engine/types";
import { isActive } from "@/lib/engine/snapshot";
import { addDays, dayKey, daysBetween } from "@/lib/dates";

type PlanSnapshot = Pick<FullSnapshot, "weeks" | "sessions" | "races">;

export interface GymPlan {
  title: string;
  detail: string;
  legs: boolean;
  /** kaki ringan (tidak ada hari dengan jeda 48 jam ke sesi kunci) */
  light?: boolean;
}

/** Tanpa beban kaki berat sejak H-10 race. */
export const NO_LEGS_BEFORE_RACE_DAYS = 10;
/** Jeda minimum gym kaki → sesi kunci berikutnya (hari). */
export const LEG_GAP_DAYS = 2;

const KEY = (s: Session) => s.is_hard || s.type.startsWith("long") || s.type === "race";

function weekOf(snap: PlanSnapshot, date: string) {
  const w = snap.weeks.slice().reverse().find((x) => x.start <= date && daysBetween(x.start, date) < 7);
  if (!w) return null;
  return { week: w, dates: Array.from({ length: 7 }, (_, i) => addDays(w.start, i)) };
}

/** Hari tanpa lari (bukan Minggu) dalam minggu itu. */
export function freeDays(snap: PlanSnapshot, date: string): string[] {
  const wk = weekOf(snap, date);
  if (!wk) return [];
  const runs = new Set(snap.sessions.filter(isActive).map((s) => s.date));
  return wk.dates.filter((d) => dayKey(d) !== "sun" && !runs.has(d));
}

/** Hari ke sesi kunci berikutnya (lari keras / long run / race), dicari s.d. 14 hari. */
export function daysToNextKey(snap: PlanSnapshot, date: string): number {
  const keys = snap.sessions.filter((s) => isActive(s) && KEY(s) && s.date > date).map((s) => daysBetween(date, s.date));
  return keys.length ? Math.min(...keys) : 14;
}

/** Hari gym kaki: hari tanpa lari dengan jeda terbesar ke sesi kunci berikutnya (idealnya ≥48 jam). */
export function legDay(snap: PlanSnapshot, date: string): { date: string; light: boolean } | null {
  const free = freeDays(snap, date);
  if (!free.length) return null;
  const best = free.map((d) => ({ d, gap: daysToNextKey(snap, d) })).sort((a, b) => b.gap - a.gap || a.d.localeCompare(b.d))[0];
  return { date: best.d, light: best.gap < LEG_GAP_DAYS };
}

/** Hari gym atas: hari tanpa lari lain (utamakan H-1 long run). */
export function upperDay(snap: PlanSnapshot, date: string): string | null {
  const legs = legDay(snap, date)?.date;
  const free = freeDays(snap, date).filter((d) => d !== legs);
  if (!free.length) return null;
  const beforeLong = free.find((d) => snap.sessions.some((s) => isActive(s) && s.type.startsWith("long") && s.date === addDays(d, 1)));
  return beforeLong ?? free[free.length - 1];
}

export function gymForDay(snap: PlanSnapshot, date: string): GymPlan | null {
  if (dayKey(date) === "sun") return null;
  const wk = weekOf(snap, date);
  if (!wk) return null;
  const nextRace = snap.races.filter((r) => r.date >= date).sort((a, b) => a.date.localeCompare(b.date))[0];
  const toRace = nextRace ? daysBetween(date, nextRace.date) : Infinity;
  if (toRace <= 3) return null; // segar untuk race
  const lighter = wk.week.is_recovery_week || wk.week.is_taper;

  const legs = legDay(snap, date);
  if (legs?.date === date) {
    if (toRace <= NO_LEGS_BEFORE_RACE_DAYS) {
      return { title: "Core + mobilitas", detail: `Tanpa beban kaki — H-${toRace} race. Plank, dead bug, side plank, mobilitas pinggul 20′.`, legs: false };
    }
    if (legs.light) {
      return { title: "Gym kaki ringan + core", detail: "Jeda ke sesi kunci berikutnya <48 jam: bodyweight/beban ringan saja — split squat, glute bridge, calf raise 2×12, core. ±30′.", legs: true, light: true };
    }
    const sets = lighter ? "2 set, beban −20%, RPE ≤6" : "3 set, RPE ≤7 (sisakan 2–3 repetisi)";
    return {
      title: "Gym kaki + core (tanpa lari)",
      detail: `Squat ×5, Romanian deadlift ×6, split squat ×8/kaki, calf raise ×12, Copenhagen plank — ${sets}. Tidak sampai gagal. ±45′. Sesi kunci berikutnya ≥48 jam lagi.`,
      legs: true,
    };
  }
  if (upperDay(snap, date) === date) {
    const beforeLong = snap.sessions.some((s) => isActive(s) && s.type.startsWith("long") && s.date === addDays(date, 1));
    return { title: "Gym atas + core", detail: `Bench/overhead press, row, lat pulldown/pull-up, dead bug, side plank. ±40′. Tanpa beban kaki${beforeLong ? " (besok long run)" : ""}.`, legs: false };
  }
  return null;
}
