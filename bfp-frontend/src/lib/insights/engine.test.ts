import { describe, expect, it } from "vitest";
import type { CatchEntry } from "@/components/CatchLog";
import {
  countOutings, eligible, groupOf, groups, inRange, leadFinding, outingUnit, personalBest, qualifies, readiness, scope,
  tripSummary,
} from "./engine";
import { lbOz } from "@/lib/weight";

let n = 0;
const c = (o: Partial<CatchEntry> & { day: string; hour?: number }): CatchEntry => ({
  id: `c${n++}`, lakeId: null, lakeType: "known", lakeName: o.lakeName ?? "Bull Sluice Lake", lakeLat: null, lakeLng: null,
  catchLat: null, catchLng: null, lure: "jerkbait", caughtAt: `${o.day}T${String(o.hour ?? 9).padStart(2, "0")}:00:00`,
  createdAt: "", source: "camera", ...o,
} as CatchEntry);

describe("outings: trips from Fish sessions, otherwise days", () => {
  it("counts calendar days, however many lakes, when catches have no session", () => {
    const es = [c({ day: "2026-03-01" }), c({ day: "2026-03-01", hour: 15 }), c({ day: "2026-03-02" }), c({ day: "2026-03-02", lakeName: "Lake Oconee" })];
    expect(outingUnit(es)).toBe("day");
    expect(countOutings(es)).toBe(2);
  });

  it("counts trips only when every catch has a session", () => {
    const es = [c({ day: "2026-03-01", session: { session_id: "a" } }), c({ day: "2026-03-01", session: { session_id: "b" } })];
    expect(outingUnit(es)).toBe("trip");
    expect(countOutings(es)).toBe(2);
    expect(outingUnit([...es, c({ day: "2026-03-03" })])).toBe("day");
  });
});

describe("findings need enough history (10 catches / 3 outings; group 5 / 3)", () => {
  it("never turns a few fish into a claim", () => {
    const es = [c({ day: "2026-03-01", waterTemp: 55 }), c({ day: "2026-03-02", waterTemp: 55 })];
    expect(readiness(es).ok).toBe(false);
    expect(readiness(es).needCatches).toBe(8);
    expect(leadFinding(es)).toBeNull();
  });

  it("finds a water band once the view and the band both qualify", () => {
    const es = [
      ...["03-01", "03-02", "03-03", "03-04", "03-05", "03-06"].map((d) => c({ day: `2026-${d}`, waterTemp: 54, lure: "jerkbait" })),
      ...["03-07", "03-08"].map((d) => c({ day: `2026-${d}`, waterTemp: 47, lure: "ned_rig" })),
      ...["03-09", "03-10"].map((d) => c({ day: `2026-${d}`, waterTemp: 62, lure: "ned_rig" })),
    ];
    const f = leadFinding(es)!;
    expect(f.headline).toMatch(/6 of 10 fish came (in 52–58°F water|on a jerkbait)/);
    expect(f.group.outings).toBe(6);
  });

  it("re-checks after a filter: a band can lose its finding", () => {
    const es = Array.from({ length: 10 }, (_, i) => c({ day: `2026-03-0${i % 2 + 1}`, waterTemp: 54 }));
    const g = groups(es, "water")[0];
    expect(g.count).toBe(10);
    expect(qualifies(g, es, "day")).toBe(false);   // only 2 days
  });

  it("does not lead with a group that is the whole view (nothing to compare)", () => {
    const es = Array.from({ length: 12 }, (_, i) => c({ day: `2026-04-${String(i + 1).padStart(2, "0")}`, waterTemp: 54, lure: "jerkbait", color: "pro blue" }));
    expect(leadFinding(es)).toBeNull();
  });
});

describe("groups", () => {
  it("bands water 52 inclusive to 59 exclusive and leaves catches without a reading out", () => {
    expect(groupOf(c({ day: "2026-03-01", waterTemp: 52 }), "water")!.label).toBe("52–58°F");
    expect(groupOf(c({ day: "2026-03-01", waterTemp: 58.9 }), "water")!.label).toBe("52–58°F");
    expect(groupOf(c({ day: "2026-03-01", waterTemp: 59 }), "water")!.label).toBe("59–65°F");
    expect(groupOf(c({ day: "2026-03-01" }), "water")).toBeNull();
    expect(eligible([c({ day: "2026-03-01" }), c({ day: "2026-03-01", waterTemp: 50 })], "water")).toHaveLength(1);
  });

  it("puts times of day on the catch's local clock, with night wrapping past midnight", () => {
    expect(groupOf(c({ day: "2026-03-01", hour: 6 }), "time")!.label).toBe("5–8 AM");
    expect(groupOf(c({ day: "2026-03-01", hour: 2 }), "time")!.label).toBe("8 PM–5 AM");
    expect(groupOf(c({ day: "2026-03-01", hour: 21 }), "time")!.label).toBe("8 PM–5 AM");
  });

  it("orders lures by count and names them for anglers", () => {
    const es = [c({ day: "2026-03-01", lure: "ned_rig" }), c({ day: "2026-03-01", lure: "jerkbait" }), c({ day: "2026-03-02", lure: "jerkbait" })];
    expect(groups(es, "lure").map((g) => [g.label, g.count])).toEqual([["Jerkbait", 2], ["Ned Rig", 1]]);
  });
});

describe("scope", () => {
  it("filters by lake key and date range", () => {
    const es = [c({ day: "2026-03-01" }), c({ day: "2025-06-01" }), c({ day: "2026-03-01", lakeName: "Lake Oconee" })];
    const now = new Date("2026-12-30T12:00:00");
    expect(scope(es, "bull sluice lake", "all", now)).toHaveLength(2);
    expect(scope(es, null, "year", now)).toHaveLength(2);
    expect(scope(es, null, "lastyear", now)).toHaveLength(1);
    expect(inRange("2026-12-10", "30d", now)).toBe(true);
    expect(inRange("2026-10-10", "30d", now)).toBe(false);
  });
});

describe("trips and catch rate (completed Fish sessions only)", () => {
  it("divides linked catches by recorded hours and counts zero-catch trips", () => {
    const sessions = [
      { id: "a", ended_at: "2026-03-01T12:00:00", started_at: "2026-03-01T08:00:00", recorded_s: 4 * 3600, lake_name: "Bull Sluice Lake" },
      { id: "b", ended_at: "2026-03-02T12:00:00", started_at: "2026-03-02T08:00:00", recorded_s: 2 * 3600, lake_name: "Bull Sluice Lake" },
      { id: "live", started_at: "2026-03-03T08:00:00", recorded_s: 3600 },
    ];
    const es = [c({ day: "2026-03-01", session: { session_id: "a" } }), c({ day: "2026-03-01", session: { session_id: "a" } }), c({ day: "2026-02-01" })];
    const t = tripSummary(sessions, es, null, "all");
    expect(t.trips).toBe(2);
    expect(t.hours).toBe(6);
    expect(t.linkedCatches).toBe(2);
    expect(t.zeroCatchTrips).toBe(1);
    expect(t.rate).toBeCloseTo(1 / 3);
  });

  it("has no rate without completed, timed sessions", () => {
    expect(tripSummary([], [], null, "all").rate).toBeNull();
  });
});

describe("personal bests", () => {
  it("takes the heaviest weighed fish and writes pounds and ounces", () => {
    expect(personalBest([c({ day: "2026-03-01", weight: 3.5 }), c({ day: "2026-03-01", weight: 5.25 }), c({ day: "2026-03-01" })])!.weight).toBe(5.25);
    expect(lbOz(5.25)).toBe("5 lb 4 oz");
    expect(lbOz(2)).toBe("2 lb");
    expect(lbOz(2.99)).toBe("3 lb");
  });
});
