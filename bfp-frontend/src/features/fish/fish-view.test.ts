import { describe, expect, it } from "vitest";
import { defaultPlan, fishingTime, fitBounds, isArchived, planTitle, sessionPlans, sessionWater } from "./fish-view";

const row = (id: string, lake: string, start: string | null, made = "2026-12-20T08:00:00Z") =>
  ({ id, lake_name: lake, generation_date: made, planned_start: start, planned_end: null });

describe("Fish Mode helpers", () => {
  it("session water for the builder; none for unnamed water", () => {
    expect(sessionWater({ lakeType: "known", lakeId: "fox", lakeName: "Fox Lake", source: "detected" }, { lat: 33.4, lng: -83.7 }))
      .toMatchObject({ lake_type: "known", lake_id: "fox", name: "Fox Lake", lat: 33.4, lng: -83.7 });
    expect(sessionWater({ lakeType: "unidentified", lakeId: null, lakeName: "Unidentified water", source: "unidentified" }, null)).toBeNull();
    expect(sessionWater(null, null)).toBeNull();
  });

  it("this lake's plans: today, then upcoming, then previous", () => {
    const now = new Date(2026, 11, 28, 9, 0);
    const rows = [
      row("other", "Lake Oconee", "2026-12-28T07:00:00-05:00"),
      row("old", "Fox Lake", "2026-12-20T07:00:00-05:00"),
      row("next", "fox lake ", "2026-12-30T07:00:00-05:00"),
      row("today", "Fox Lake", "2026-12-28T07:00:00-05:00"),
    ];
    const got = sessionPlans(rows, "Fox Lake", now).map((r) => r.id);
    expect(got).toEqual(["today", "next", "old"]);
    expect(sessionPlans(rows, "", now)).toEqual([]);
    expect(defaultPlan(sessionPlans(rows, "Fox Lake", now), "old", now)?.id).toBe("old");
    expect(defaultPlan(sessionPlans(rows, "Fox Lake", now), "gone", now)?.id).toBe("today");
    expect(defaultPlan([], null)).toBeNull();
  });

  it("an earlier day's plan is never opened by itself, only when it's picked", () => {
    const now = new Date(2026, 11, 28, 9, 0);
    const old = [row("old", "Fox Lake", "2026-12-20T07:00:00-05:00"), row("unplanned", "Fox Lake", null, "2026-12-26T15:00:00Z")];
    expect(defaultPlan(old, null, now)).toBeNull();
    expect(defaultPlan(old, "old", now)?.id).toBe("old");
    expect(planTitle(old[0], now)).toBe("Plan from Sun, Dec 20");
    const next = row("next", "Fox Lake", "2026-12-30T07:00:00-05:00");
    expect(defaultPlan([next, ...old], null, now)?.id).toBe("next");
    expect(planTitle(next, now)).toBe("Plan for Wed, Dec 30");
  });
  it("a morning plan lasts the day, and a night trip keeps its plan past midnight", () => {
    const morning = { ...row("m", "Fox Lake", new Date(2026, 11, 28, 6).toISOString()), planned_end: new Date(2026, 11, 28, 10).toISOString() };
    expect(isArchived(morning, new Date(2026, 11, 28, 20))).toBe(false);
    const night = { ...row("n", "Fox Lake", new Date(2026, 11, 27, 18).toISOString()), planned_end: new Date(2026, 11, 27, 23).toISOString() };
    expect(isArchived(night, new Date(2026, 11, 28, 1))).toBe(false);
    expect(isArchived(night, new Date(2026, 11, 28, 9))).toBe(true);
  });

  it("fit lake: shoreline, else chart, else the trail; nothing invented", () => {
    const ring = [[{ lat: 33.4, lng: -83.74 }, { lat: 33.46, lng: -83.73 }, { lat: 33.45, lng: -83.72 }]];
    expect(fitBounds({ outline: ring })).toEqual([[-83.74, 33.4], [-83.72, 33.46]]);
    expect(fitBounds({ chartBbox: [-83.8, 33.3, -83.7, 33.5] })).toEqual([[-83.8, 33.3], [-83.7, 33.5]]);
    expect(fitBounds({ trail: [{ lat: 33.4, lng: -83.74 }], fix: { lat: 33.41, lng: -83.73 } })).toEqual([[-83.74, 33.4], [-83.73, 33.41]]);
    expect(fitBounds({ trail: [{ lat: 33.4, lng: -83.74 }], fix: { lat: 33.4001, lng: -83.7401 } })).toBeNull();
    expect(fitBounds({})).toBeNull();
  });

  it("fishing time", () => {
    expect(fishingTime(6060)).toBe("1h 41m");
    expect(fishingTime(720)).toBe("12m");
    expect(fishingTime(45)).toBe("45s");
  });
});
