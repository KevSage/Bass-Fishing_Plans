import { describe, expect, it } from "vitest";
import { firstCast, isForToday, leadTarget, lureId, pivotTrigger, progressionLine, windowHours, windowLine, type Plan } from "./plan-view";

const plan: Plan = {
  primary: { base_lure: "blade bait", targets: ["channel swings", "creek channels", "deep offshore structure"],
    work_it: ["Channel swings: Use short lifts and controlled falls.", "Creek channels: Keep it tight to bottom edges."],
    work_it_cards: [{ name: "channel swings", how_to_fish: "Work the bends." }] },
  secondary: { base_lure: "dropshot", targets: ["brush piles"], strategy: "Slow down when bass swipe and miss. Then more." },
  day_progression: ["7:00 AM: Start with the blade bait.", "7:35 AM: Switch to the dropshot.", "8:10 AM: Finish up."],
  strategy: {
    targets: [{ target: "channel swings", evidence: "exploratory" }, { target: "brush piles", evidence: "exploratory" }],
    has_mapped_targets: false,
    window: { start: "2026-12-29T07:00:00-05:00", end: "2026-12-29T08:30:00-05:00", minutes: 90 },
    timeline: [{ at: "", label: "7:00 AM", kind: "start", lure: "blade bait", target: "channel swings" },
      { at: "", label: "7:35 AM", kind: "check", lure: "dropshot", target: "brush piles" },
      { at: "", label: "8:10 AM", kind: "finish", lure: null, target: null },
      { at: "", label: "8:30 AM", kind: "end", lure: null, target: null }],
  },
};

describe("plan result view", () => {
  it("leads with the strategy's target and its first cast", () => {
    expect(leadTarget(plan, "primary")).toBe("channel swings");
    expect(firstCast(plan.primary, "channel swings")).toBe("Use short lifts and controlled falls.");
    expect(leadTarget(plan, "secondary")).toBe("brush piles");
  });
  it("the pivot trigger is a checkpoint, not an order", () => {
    expect(pivotTrigger(plan)).toBe("If the blade bait hasn't drawn a bite by 7:35 AM, switch to the dropshot on brush piles. If fish are biting, keep going.");
    expect(pivotTrigger({ ...plan, strategy: undefined })).toBe("Slow down when bass swipe and miss.");
  });
  it("timeline lines split into time and text (and old Morning/Midday lines still work)", () => {
    expect(progressionLine("7:35 AM: Switch to the dropshot.")).toEqual({ when: "7:35 AM", text: "Switch to the dropshot." });
    expect(progressionLine("Midday: Shift to brush.")).toEqual({ when: "Midday", text: "Shift to brush." });
  });
  it("window line in lake time, and today vs later", () => {
    expect(windowLine(plan)).toBe("Dec 29 · 7:00–8:30 AM");
    expect(isForToday(plan, new Date("2026-12-28T20:00:00-05:00"))).toBe(true);    // tomorrow morning: close enough
    expect(isForToday(plan, new Date("2026-12-25T12:00:00-05:00"))).toBe(false);
    expect(isForToday(plan, new Date("2026-12-29T09:00:00-05:00"))).toBe(false);   // over
    expect(isForToday({ primary: {} })).toBe(true);
    expect(windowHours(plan)).toBe("Your 1.5 hours");
  });
  it("shows the sun event near the window, not a far one", async () => {
    const { sunNote } = await import("./plan-view");
    const c = { sunriseTime: "7:41 AM", sunsetTime: "5:33 PM" };
    expect(sunNote({ ...plan, conditions: c })).toBe("Sunrise 7:41 AM");
    const evening = { ...plan, conditions: c, strategy: { ...plan.strategy!, window: { start: "2026-12-29T15:00:00-05:00", end: "2026-12-29T17:30:00-05:00", minutes: 150 } } };
    expect(sunNote(evening)).toBe("Sunset 5:33 PM");
    const midday = { ...plan, conditions: c, strategy: { ...plan.strategy!, window: { start: "2026-12-29T11:00:00-05:00", end: "2026-12-29T13:00:00-05:00", minutes: 120 } } };
    expect(sunNote(midday)).toBeNull();
  });
  it("lure ids", () => {
    expect(lureId("flat-sided crankbait")).toBe("flat_sided_crankbait");
  });
});
