import { describe, expect, it } from "vitest";
import type { CatchEntry } from "@/components/CatchLog";
import { leadFinding, readiness } from "./engine";
import { busiestOuting, dayOuting, otherLakes, similarDays, withoutOutings } from "./similar";

let n = 0;
const c = (o: Partial<CatchEntry> & { day: string; hour?: number }): CatchEntry => ({
  id: `s${n++}`, lakeId: null, lakeType: "known", lakeName: o.lakeName ?? "Bull Sluice Lake", lakeLat: null, lakeLng: null,
  catchLat: null, catchLng: null, lure: "paddle tail swimbait", caughtAt: `${o.day}T${String(o.hour ?? 9).padStart(2, "0")}:00:00`,
  createdAt: "", source: "camera", skyCondition: "Clouds", ...o,
} as CatchEntry);

const Q = { lake: "bull sluice lake", lakeName: "Bull Sluice Lake", season: "Winter / Pre-Spawn", sky: ["Cloudy"] as string[] };

describe("similar days", () => {
  it("matches lake, season and sky; missing sky excluded only when a sky is required", () => {
    const es = [
      c({ day: "2026-12-12" }), c({ day: "2026-12-12", skyCondition: "Clear" }), c({ day: "2026-12-05", skyCondition: undefined }),
      c({ day: "2026-07-01" }), c({ day: "2026-12-12", lakeName: "Lake Varner" }),
    ];
    const r = similarDays(es, Q);
    expect(r.lakeCatches).toHaveLength(4);
    expect(r.inSeason).toHaveLength(3);
    expect(r.matches).toHaveLength(1);
    expect(r.missingSky).toBe(1);
    expect(similarDays(es, { ...Q, sky: "any" }).matches).toHaveLength(3);
  });

  it("counts sky entered by the angler separately from historical weather", () => {
    const r = similarDays([c({ day: "2026-12-12", weatherSource: "manual" }), c({ day: "2026-12-13", weatherSource: "backfill" })], Q);
    expect(r.manual).toBe(1);
    expect(r.historical).toBe(1);
  });

  it("offers other lakes grouped by lake, never mixed in", () => {
    const g = otherLakes([c({ day: "2026-12-12", lakeName: "Lake Varner" }), c({ day: "2026-12-12", lakeName: "Lake Varner" })], { ...Q, lake: "x", lakeName: "Nowhere" });
    expect(g).toHaveLength(1);
    expect(g[0].name).toBe("Lake Varner");
  });
});

describe("one-day check", () => {
  // 12 catches over 4 days; paddle tail 7 across 3 days, 5 of them on Dec 5
  const es = [
    ...Array.from({ length: 5 }, (_, i) => c({ day: "2026-12-05", hour: 7 + i })),
    c({ day: "2026-12-12" }), c({ day: "2026-12-19" }),
    c({ day: "2026-12-12", lure: "wacky rig" }), c({ day: "2026-12-12", lure: "wacky rig" }), c({ day: "2026-12-19", lure: "wacky rig" }),
    c({ day: "2026-12-26", lure: "jerkbait" }), c({ day: "2026-12-26", lure: "jerkbait" }),
  ];
  it("names the outing with the most catches in the group", () => {
    const paddle = es.filter((e) => e.lure === "paddle tail swimbait");
    const b = busiestOuting(paddle)!;
    expect(b.count).toBe(5);
    expect(b.of).toBe(7);
    expect(b.key).toBe(dayOuting(paddle[0]));
  });

  it("excluding that trip recomputes everything, and the highlight goes when support does", () => {
    expect(readiness(es).ok).toBe(true);
    const ex = withoutOutings(es, new Set([dayOuting(es[0])]));
    expect(ex).toHaveLength(7);
    expect(ex.filter((e) => e.lure === "paddle tail swimbait")).toHaveLength(2);
    expect(readiness(ex).ok).toBe(false);
    expect(leadFinding(ex)).toBeNull();
  });
});
