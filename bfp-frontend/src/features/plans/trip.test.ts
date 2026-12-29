import { describe, expect, it } from "vitest";
import { defaultTrip, isoAt, lakeClock, parseClock, resolveWindow, serverLureName, type Trip } from "./trip";

const EST = -5 * 3600;
// Dec 28 2026, 1:07 PM in Georgia
const NOW = new Date("2026-12-28T18:07:00Z");
const SUN = { sunrise: parseClock("7:41 AM"), sunset: parseClock("5:36 PM") };
const trip = (p: Partial<Trip>): Trip => ({ ...defaultTrip(null), ...p });

describe("fishing window", () => {
  it("first use: now (next quarter hour) for four hours, lake time", () => {
    const r = resolveWindow(trip({}), NOW, EST, SUN);
    expect(r).toMatchObject({ ok: true, start: "2026-12-28T13:15:00-05:00", end: "2026-12-28T17:15:00-05:00", minutes: 240 });
  });
  it("tomorrow 7–11 AM", () => {
    expect(resolveWindow(trip({ dayOffset: 1, startMode: "time", time: "07:00", duration: 240 }), NOW, EST, SUN))
      .toMatchObject({ ok: true, start: "2026-12-29T07:00:00-05:00", end: "2026-12-29T11:00:00-05:00" });
  });
  it("sunrise to sunset uses that day's sun times", () => {
    expect(resolveWindow(trip({ dayOffset: 2, startMode: "sunrise", duration: "daylight" }), NOW, EST, SUN))
      .toMatchObject({ ok: true, start: "2026-12-30T07:41:00-05:00", end: "2026-12-30T17:36:00-05:00", minutes: 595 });
  });
  it("explains instead of moving an endpoint", () => {
    expect(resolveWindow(trip({ dayOffset: 1, startMode: "now" }), NOW, EST, SUN).ok).toBe(false);
    expect(resolveWindow(trip({ startMode: "time", time: "09:00" }), NOW, EST, SUN)).toMatchObject({ ok: false });
    expect(resolveWindow(trip({ dayOffset: 8 }), NOW, EST, SUN).ok).toBe(false);
    expect(resolveWindow(trip({ dayOffset: 3, startMode: "sunrise" }), NOW, EST, { sunrise: null, sunset: null }).ok).toBe(false);
    expect(resolveWindow(trip({ startMode: "time", time: "18:00", duration: "daylight" }), NOW, EST, SUN).ok).toBe(false);
  });
  it("a late start can run past midnight into the next date", () => {
    expect(resolveWindow(trip({ startMode: "time", time: "22:00", duration: 180 }), NOW, EST, SUN))
      .toMatchObject({ ok: true, start: "2026-12-28T22:00:00-05:00", end: "2026-12-29T01:00:00-05:00" });
  });
  it("clock helpers", () => {
    expect(lakeClock(NOW, EST)).toEqual({ date: "2026-12-28", minutes: 13 * 60 + 7 });
    expect(parseClock("12:05 AM")).toBe(5);
    expect(parseClock("12:30 PM")).toBe(750);
    expect(isoAt("2026-12-28", 1500, 19800)).toBe("2026-12-29T01:00:00+05:30");
  });
  it("remembered window and access carry over; clarity never does", () => {
    const t = defaultTrip({ startMode: "time", time: "06:30", duration: 120, access: "kayak", clarity: "muddy" } as any);
    expect([t.startMode, t.time, t.duration, t.access, t.clarity]).toEqual(["time", "06:30", 120, "kayak", "unknown"]);
  });
  it("lure ids map to the plan server's names", () => {
    expect(serverLureName("flat_sided_crankbait")).toBe("flat-sided crankbait");
    expect(serverLureName("ned_rig")).toBe("ned rig");
  });
});
