import { describe, expect, it } from "vitest";
import type { CatchEntry } from "@/components/CatchLog";
import { bestDay, groupOf, lakeStats, matchConditions, speciesRecords, techniqueCounts, totals } from "./engine";
import { chapters, nextMilestone, ranks, seasonOf, story, storyIn } from "./journey";

let n = 0;
const c = (o: Partial<CatchEntry> & { day: string; hour?: number }): CatchEntry => ({
  id: `c${String(n++).padStart(3, "0")}`, lakeId: null, lakeType: "known", lakeName: o.lakeName ?? "Bull Sluice Lake", lakeLat: null, lakeLng: null,
  catchLat: null, catchLng: null, lure: "paddle tail swimbait", caughtAt: `${o.day}T${String(o.hour ?? 9).padStart(2, "0")}:00:00`,
  createdAt: "", source: "camera", ...o,
} as CatchEntry);

describe("totals", () => {
  it("keeps fish, weighed fish, total and average separate; missing weights never count as zero", () => {
    const t = totals([c({ day: "2026-03-01", weight: 2 }), c({ day: "2026-03-01", weight: 3.06 }), c({ day: "2026-03-02" }), c({ day: "2026-03-02", weight: 0 })]);
    expect(t.fish).toBe(4);
    expect(t.weighed).toBe(2);
    expect(t.totalLb).toBeCloseTo(5.06);
    expect(t.avgLb).toBeCloseTo(2.53);
  });

  it("counts a catch once even if it arrives twice", () => {
    const e = c({ day: "2026-03-01", weight: 2 });
    expect(totals([e, e]).fish).toBe(1);
  });
});

describe("weight buckets", () => {
  it("include the lower bound and exclude the upper; exactly 5 lb is 5+", () => {
    expect(groupOf(c({ day: "2026-03-01", weight: 2.5 }), "weight")!.label).toBe("2.5–3 lb");
    expect(groupOf(c({ day: "2026-03-01", weight: 5 }), "weight")!.label).toBe("5+ lb");
    expect(groupOf(c({ day: "2026-03-01" }), "weight")).toBeNull();
  });
});

describe("records", () => {
  it("heaviest per species, earliest wins a tie; fish without weights are not a record", () => {
    const a = c({ day: "2026-03-01", weight: 4, species: "largemouth" });
    const b = c({ day: "2026-04-01", weight: 4, species: "Largemouth Bass" as CatchEntry["species"] });
    const s = c({ day: "2026-04-02", species: "spotted" });
    const r = speciesRecords([b, a, s]);
    expect(r[0].catch!.id).toBe(a.id);
    expect(r[2].catch).toBeNull();
    expect(r[2].caught).toBe(1);
    expect(r[1].caught).toBe(0);
  });

  it("best day: heaviest sum of valid weights, then more fish, then the earlier day", () => {
    const d = bestDay([
      c({ day: "2026-03-01", weight: 3 }), c({ day: "2026-03-01", weight: 3 }),
      c({ day: "2026-03-05", weight: 2 }), c({ day: "2026-03-05", weight: 2 }), c({ day: "2026-03-05", weight: 2 }),
      c({ day: "2026-03-09", weight: 6 }), c({ day: "2026-03-09" }),
    ])!;
    expect(d.date).toBe("2026-03-05");
    expect(d.totalLb).toBeCloseTo(6);
    const tie = bestDay([c({ day: "2026-03-01", weight: 6 }), c({ day: "2026-03-09", weight: 6 })])!;
    expect(tie.date).toBe("2026-03-01");
  });
});

describe("lakes and techniques", () => {
  it("ranks lakes by catches with their top lure", () => {
    const ls = lakeStats([c({ day: "2026-03-01", lakeName: "A" }), c({ day: "2026-03-01", lakeName: "B", lure: "popper" }), c({ day: "2026-03-02", lakeName: "B", lure: "popper" })]);
    expect(ls[0].name).toBe("B");
    expect(ls[0].topLure!.label).toMatch(/popper/i);
  });

  it("lists all five techniques, including those with no fish", () => {
    const t = techniqueCounts([c({ day: "2026-03-01" }), c({ day: "2026-03-01", lure: "popper" }), c({ day: "2026-03-01", lure: "popper" })]);
    expect(t).toHaveLength(5);
    expect(t[0].label).toBe("Topwater");
    expect(t.find((x) => x.label === "Vertical Reaction")!.count).toBe(0);
  });
});

describe("match conditions", () => {
  const es = [
    c({ day: "2026-03-01", skyCondition: "Clouds", temp: 60, windSpeed: 4 }),
    c({ day: "2026-03-02", skyCondition: "Clear", temp: 60, windSpeed: 4 }),
    c({ day: "2026-03-03", skyCondition: "Rain", temp: 70 }),
    c({ day: "2026-03-04", temp: 62, windSpeed: 12 }),
  ];
  it("ANDs across fields, ORs within sky, ranges inclusive", () => {
    expect(matchConditions(es, { sky: ["Cloudy", "Clear"], ranges: { air: [55, 60] } }).matches).toHaveLength(2);
  });
  it("excludes a missing value only for an active field, and counts each excluded catch once", () => {
    const r = matchConditions(es, { sky: ["Cloudy"], ranges: { wind: [0, 9] } });
    expect(r.matches).toHaveLength(1);
    expect(r.missing).toEqual({ sky: 1, wind: 1 });
    expect(r.excluded).toBe(2);
    expect(matchConditions(es, { sky: [], ranges: {} }).matches).toHaveLength(4);
  });
});

describe("journey story", () => {
  it("derives firsts over the whole log, then filters, and groups one catch's milestones", () => {
    const es = [
      c({ day: "2025-06-01", weight: 2, lakeName: "A" }),
      c({ day: "2025-07-01", weight: 3.4, lakeName: "B", lure: "popper" }),
      c({ day: "2025-08-01", weight: 5.5, lakeName: "B" }),
    ];
    const s = story(es);
    expect(s[s.length - 1].milestones.map((m) => m.title)).toEqual(["First Cast"]);
    const second = s.find((x) => x.catch.id === es[1].id)!;
    expect(second.milestones[0].title).toBe("New personal best");
    expect(second.milestones.map((m) => m.title)).toContain("Your first 3 lb bass");
    expect(second.milestones.map((m) => m.title)).toContain("First fish on B");
    const third = s.find((x) => x.catch.id === es[2].id)!;
    expect(third.milestones.map((m) => m.title)).toContain("The 5lb Club");
    // Filtering to lake B never makes its first catch "First Cast"
    expect(storyIn(es, "b", "all").flatMap((x) => x.milestones.map((m) => m.title))).not.toContain("First Cast");
  });

  it("Versatile counts five different lures (the old Technique Master)", () => {
    const es = ["popper", "jerkbait", "wacky rig", "texas rig", "buzzbait"].map((l, i) => c({ day: `2025-06-0${i + 1}`, lure: l }));
    expect(story(es)[0].milestones.map((m) => m.title)).toContain("Versatile");
  });

  it("offers the next milestone in reach", () => {
    expect(nextMilestone([])!.title).toBe("First Cast");
    expect(nextMilestone([c({ day: "2025-06-01", weight: 2.1 })])!.title).toBe("Your first 3 lb bass");
  });
});

describe("seasons and ranks", () => {
  it("winter runs across the new year", () => {
    expect(seasonOf("2026-12-20").key).toBe(seasonOf("2027-02-01").key);
    expect(seasonOf("2027-02-01").label).toBe("Winter 2026–27");
    expect(seasonOf("2027-03-01").name).toBe("Spawn / Spring");
  });

  it("marks the current season live even before a catch", () => {
    const ch = chapters([c({ day: "2025-06-01" })], new Date("2026-12-31T12:00:00"));
    expect(ch[0].live).toBe(true);
    expect(ch[0].catches).toHaveLength(0);
    expect(ch[1].label).toBe("Summer 2025");
  });

  it("lights a step at 1, 10, 50, 100 and 500 fish and says what's next", () => {
    const es = Array.from({ length: 58 }, (_, i) => c({ day: "2025-06-01", hour: 6 + (i % 10) }));
    const r = ranks(es);
    expect(r[0]).toMatchObject({ technique: "Horizontal Reaction", count: 58, lit: 3, rank: "Dialed", next: "42 to Specialist" });
    expect(r.find((x) => x.technique === "Vertical Reaction")).toMatchObject({ count: 0, lit: 0, rank: null, next: "1 to Initiated" });
  });
});
