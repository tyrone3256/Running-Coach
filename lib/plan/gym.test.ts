import { describe, expect, it } from "vitest";
import { gymForDay, legDays, upperDays } from "./gym";
import { adjustToRunDays, EASY_MAX_KM } from "./run-days";
import { baseSnapshot } from "@/test/engine-fixtures";
import { applyChanges, isActive } from "@/lib/engine/snapshot";
import { validateChange } from "@/lib/engine/guardrails";
import { addDays, dayKey } from "@/lib/dates";
import type { DayKey } from "@/lib/engine/types";

const snap = baseSnapshot();
const wk = (n: number) => snap.weeks.find((w) => w.week === n)!;
const day = (n: number, d: DayKey) => addDays(wk(n).start, ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].indexOf(d));
const NO_SUN: DayKey[] = ["tue", "wed", "thu", "sat"];

describe("jadwal gym (satu kunjungan, Minggu libur)", () => {
  it("W08: kaki langsung setelah 4×4 Selasa & tempo Kamis; atas Senin & Jumat; Rabu/Sabtu/Minggu tanpa gym", () => {
    expect(legDays(snap, day(8, "mon"))).toEqual([day(8, "tue"), day(8, "thu")]);
    expect(gymForDay(snap, day(8, "tue"))).toMatchObject({ title: expect.stringMatching(/^Squat/), afterRun: true, legs: true });
    expect(gymForDay(snap, day(8, "thu"))).toMatchObject({ title: expect.stringMatching(/^Deadlift/), afterRun: true, legs: true });
    expect(gymForDay(snap, day(8, "mon"))?.title).toMatch(/bahu/);
    expect(gymForDay(snap, day(8, "fri"))?.detail).toMatch(/besok long run/);
    for (const d of ["wed", "sat", "sun"] as DayKey[]) expect(gymForDay(snap, day(8, d))).toBeNull();
  });

  it("tidak pernah gym kaki sehari sebelum long run atau di hari berurutan", () => {
    for (const w of snap.weeks) {
      const legs = legDays(snap, w.start);
      expect(legs.length).toBeLessThanOrEqual(2);
      if (legs.length === 2) expect(legs[1] > addDays(legs[0], 1)).toBe(true);
      for (const d of legs) {
        expect(snap.sessions.some((s) => isActive(s) && s.date === addDays(d, 1) && s.type.startsWith("long"))).toBe(false);
      }
    }
  });

  it("minggu pemulihan: set dikurangi; H-10 race: tanpa beban kaki; H-3: tanpa gym", () => {
    const rec = snap.weeks.find((w) => w.is_recovery_week && w.week > 3)!;
    const recLeg = legDays(snap, rec.start)[0];
    expect(gymForDay(snap, recLeg)?.detail).toMatch(/2 set/);
    const race = snap.races[0].date;
    const near = snap.sessions.filter((s) => isActive(s) && s.date < race && s.date >= addDays(race, -10)).map((s) => s.date);
    for (const d of near) expect(gymForDay(snap, d)?.legs ?? false).toBe(false);
    expect(gymForDay(snap, addDays(race, -2))).toBeNull();
  });

  it("gym atas maksimal 2 hari tanpa lari (bukan Minggu)", () => {
    for (const w of snap.weeks.slice(2, 24)) {
      const u = upperDays(snap, w.start);
      expect(u.length).toBeLessThanOrEqual(2);
      expect(u.every((d) => dayKey(d) !== "sun")).toBe(true);
    }
  });
});

describe("sesuaikan program ke hari lari (Minggu libur)", () => {
  const today = "2026-12-08"; // Selasa W03
  const adj = adjustToRunDays(snap, NO_SUN, today);
  const after = applyChanges(snap, adj.changes);

  it("semua recovery run Minggu mendatang jadi libur; race Minggu 30 Mei tetap", () => {
    const sundays = after.sessions.filter((s) => s.day === "sun" && s.date >= today);
    expect(sundays.filter((s) => isActive(s)).map((s) => s.type)).toEqual(["race"]);
    expect(adj.removed.length).toBe(sundays.length - 1);
    expect(adj.problems).toEqual([]);
  });

  it("separuh km pindah ke easy Rabu (≤14 km); sesi lampau tidak disentuh; guardrail lolos", () => {
    expect(adj.movedKm).toBeGreaterThan(0);
    // tambahan km tidak membuat easy Rabu melewati 14 km (yang sudah >14 di Excel dibiarkan)
    for (const s of after.sessions.filter((x) => x.day === "wed" && x.date >= today)) {
      const orig = snap.sessions.find((x) => x.id === s.id)!.planned_km;
      expect(s.planned_km).toBeLessThanOrEqual(Math.max(EASY_MAX_KM, orig));
    }
    expect(after.sessions.filter((s) => s.date < today)).toEqual(snap.sessions.filter((s) => s.date < today));
    expect(validateChange(snap, after, adj.changes, today)).toMatchObject({ ok: true });
    const w12 = (s: typeof snap) => s.sessions.filter((x) => x.week === 12 && isActive(x)).reduce((a, x) => a + x.planned_km, 0);
    expect(w12(after)).toBeLessThan(w12(snap));
    expect(w12(after)).toBeGreaterThan(w12(snap) * 0.88); // volume turun <12%
  });

  it("gym kaki tetap Selasa & Kamis setelah penyesuaian", () => {
    expect(legDays(after, day(8, "mon"))).toEqual([day(8, "tue"), day(8, "thu")]);
    expect(gymForDay(after, day(8, "sun"))).toBeNull();
  });
});
