import { describe, expect, it } from "vitest";
import { dayText, groupPlans, needsCreatedTime, tokenOf, windowText, type PlanRow } from "./plan-list";

const NOW = new Date(2026, 11, 28, 13, 0);    // Dec 28, 1 PM local
const row = (id: string, start?: string, end?: string, gen = "2026-12-28T15:00:00Z"): PlanRow =>
  ({ id, lake_name: "Fox Lake", generation_date: gen, planned_start: start ?? null, planned_end: end ?? null,
     plan_url: `https://bassclarity.com/plan?token=t-${id}` });

describe("Plans list", () => {
  it("groups by the day the plan is for, not when it was made", () => {
    const rows = [
      row("later-today", "2026-12-28T16:00:00-05:00", "2026-12-28T18:00:00-05:00"),
      row("tomorrow", "2026-12-29T07:00:00-05:00", "2026-12-29T11:00:00-05:00"),
      row("saturday", "2027-01-02T06:00:00-05:00", "2027-01-02T10:00:00-05:00"),
      row("this-morning-over", "2026-12-28T06:00:00-05:00", "2026-12-28T08:00:00-05:00"),
      row("old-no-window", undefined, undefined, "2026-12-20T15:00:00Z"),
      row("today-no-window"),
    ];
    const g = groupPlans(rows, NOW);
    expect(g.today.map((r) => r.id)).toEqual(["today-no-window", "later-today"]);   // soonest first
    expect(g.upcoming.map((r) => r.id)).toEqual(["tomorrow", "saturday"]);
    expect(g.previous.map((r) => r.id)).toEqual(["this-morning-over", "old-no-window"]);
  });
  it("labels", () => {
    const r = row("x", "2026-12-29T07:00:00-05:00", "2026-12-29T11:00:00-05:00");
    expect(windowText(r)).toBe("7:00–11:00 AM");
    expect(windowText(row("y", "2026-12-29T11:00:00-05:00", "2026-12-29T14:00:00-05:00"))).toBe("11:00 AM–2:00 PM");
    expect(dayText(r)).toBe("Tue, Dec 29");
    expect(tokenOf(r)).toBe("t-x");
  });
  it("the same lake and window show their creation time", () => {
    const a = row("a", "2026-12-29T07:00:00-05:00", "2026-12-29T11:00:00-05:00");
    const b = row("b", "2026-12-29T07:00:00-05:00", "2026-12-29T11:00:00-05:00");
    const c = row("c", "2026-12-29T08:00:00-05:00", "2026-12-29T11:00:00-05:00");
    expect([needsCreatedTime(a, [a, b, c]), needsCreatedTime(c, [a, b, c])]).toEqual([true, false]);
  });
});
