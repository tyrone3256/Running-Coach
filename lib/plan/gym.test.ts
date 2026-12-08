import { describe, expect, it } from "vitest";
import { daysToNextKey, gymForDay, legDay, upperDay } from "./gym";
import { adjustToRunDays, EASY_MAX_KM } from "./run-days";
import { pickQualityDays } from "./generate";
import { baseSnapshot } from "@/test/engine-fixtures";
import { applyChanges, isActive } from "@/lib/engine/snapshot";
import { validateChange } from "@/lib/engine/guardrails";
import { addDays, dayKey } from "@/lib/dates";
import type { DayKey } from "@/lib/engine/types";

const base = baseSnapshot();
const DAYS: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const day = (s: typeof base, n: number, d: DayKey) => addDays(s.weeks.find((w) => w.week === n)!.start, DAYS.indexOf(d));
const RUN_DAYS: DayKey[] = ["mon", "wed", "thu", "sat"];
const today = "2026-12-08"; // Selasa W03
const adj = adjustToRunDays(base, RUN_DAYS, today);
const snap = applyChanges(base, adj.changes);

describe("sesuaikan program: Sen/Rab/Kam/Sab, Minggu libur", () => {
  it("kualitas Selasa pindah ke Senin (W04 dst.), recovery Minggu jadi libur, race tetap", () => {
    expect(snap.sessions.find((s) => s.id === "W08-tue")).toMatchObject({ day: "mon", date: day(base, 8, "mon"), moved_from: day(base, 8, "tue"), type: "vo2_4x4" });
    const future = snap.sessions.filter((s) => isActive(s) && s.date > today);
    // Selasa hanya tersisa di minggu taper (susunan taper tidak diubah — R11)
    expect(future.filter((s) => s.day === "tue").map((s) => s.week)).toEqual([25, 26, 27]);
    expect(adj.keptTaper.map((s) => s.id)).toEqual(["W25-tue", "W26-tue", "W27-tue"]);
    expect(future.filter((s) => s.day === "sun").map((s) => s.type)).toEqual(["race"]);
    expect(adj.problems).toEqual([]);
  });

  it("sesi hari ini & lampau tidak disentuh", () => {
    expect(snap.sessions.filter((s) => s.date <= today)).toEqual(base.sessions.filter((s) => s.date <= today));
  });

  it("guardrail lolos: maks 2 keras, tidak berurutan, ≥48 jam antar sesi kunci, taper tidak naik", () => {
    expect(validateChange(base, snap, adj.changes, today)).toMatchObject({ ok: true });
    for (const w of snap.weeks.filter((x) => x.week >= 4)) {
      const keys = snap.sessions.filter((s) => isActive(s) && s.week === w.week && (s.is_hard || s.type.startsWith("long"))).map((s) => s.date).sort();
      for (let i = 1; i < keys.length; i++) expect(keys[i] > addDays(keys[i - 1], 1), `W${w.week}`).toBe(true);
    }
  });

  it("easy Rabu tidak melewati 14 km karena tambahan", () => {
    for (const s of snap.sessions.filter((x) => x.day === "wed" && x.date > today)) {
      expect(s.planned_km).toBeLessThanOrEqual(Math.max(EASY_MAX_KM, base.sessions.find((x) => x.id === s.id)!.planned_km));
    }
  });
});

describe("gym: kaki tidak pernah digabung dengan lari", () => {
  it("W08: Selasa gym kaki (tanpa lari, 48 jam ke tempo Kamis), Jumat gym atas, hari lari tanpa gym", () => {
    expect(legDay(snap, day(snap, 8, "mon"))).toEqual({ date: day(snap, 8, "tue"), light: false });
    expect(gymForDay(snap, day(snap, 8, "tue"))).toMatchObject({ title: expect.stringMatching(/^Gym kaki/), legs: true });
    expect(upperDay(snap, day(snap, 8, "mon"))).toBe(day(snap, 8, "fri"));
    expect(gymForDay(snap, day(snap, 8, "fri"))?.detail).toMatch(/besok long run/);
    for (const d of ["mon", "wed", "thu", "sat", "sun"] as DayKey[]) expect(gymForDay(snap, day(snap, 8, d))).toBeNull();
  });

  it("semua minggu setelah penyesuaian: gym kaki di hari tanpa lari & ≥48 jam ke sesi kunci", () => {
    for (const w of snap.weeks.filter((x) => x.week >= 4 && !x.is_taper)) {
      const l = legDay(snap, w.start)!;
      expect(snap.sessions.some((s) => isActive(s) && s.date === l.date), `W${w.week}`).toBe(false);
      expect(l.light, `W${w.week}`).toBe(false);
      expect(daysToNextKey(snap, l.date)).toBeGreaterThanOrEqual(2);
      expect(dayKey(l.date)).not.toBe("sun");
    }
  });

  it("jadwal lama (kualitas Sel & Kam): tidak ada hari 48 jam → kaki ringan saja", () => {
    const l = legDay(base, day(base, 8, "mon"))!;
    expect(l.light).toBe(true);
    expect(gymForDay(base, l.date)?.title).toMatch(/ringan/);
  });

  it("minggu pemulihan: set dikurangi; H-10 race tanpa beban kaki; H-3 tanpa gym", () => {
    const rec = snap.weeks.find((w) => w.is_recovery_week && w.week > 4)!;
    expect(gymForDay(snap, legDay(snap, rec.start)!.date)?.detail).toMatch(/2 set/);
    const race = snap.races[0].date;
    for (let i = 4; i <= 10; i++) expect(gymForDay(snap, addDays(race, -i))?.legs ?? false).toBe(false);
    expect(gymForDay(snap, addDays(race, -2))).toBeNull();
  });
});

describe("generator: hari kualitas menyisakan hari gym kaki", () => {
  it("Sen/Rab/Kam/Sab → kualitas Sen & Kam (Selasa kosong untuk kaki, 48 jam ke Kamis)", () => {
    expect(pickQualityDays(RUN_DAYS, "sat")).toEqual({ a: "mon", b: "thu" });
  });
});
