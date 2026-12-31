import { describe, expect, it } from "vitest";
import { LURES_ARRAY, LURE_CATALOG } from "@/data/lures";
import { NO_FILTERS, activeChips, categoryLabel, filterCount, filterLures, matchesFilters, matchesSearch, toggle } from "./library-filter";

describe("Library lure filters", () => {
  it("shows every lure with no filters and no search", () => {
    expect(filterLures(LURES_ARRAY, NO_FILTERS, "")).toHaveLength(LURES_ARRAY.length);
  });

  it("ORs within a group and ANDs across groups", () => {
    const winter = filterLures(LURES_ARRAY, toggle(NO_FILTERS, "season", "Winter"), "");
    const winterOrSummer = filterLures(LURES_ARRAY, toggle(toggle(NO_FILTERS, "season", "Winter"), "season", "Summer"), "");
    expect(winterOrSummer.length).toBeGreaterThanOrEqual(winter.length);
    const winterClear = filterLures(LURES_ARRAY, toggle(toggle(NO_FILTERS, "season", "Winter"), "clarity", "Clear"), "");
    expect(winterClear.every((l) => l.season_affinity.includes("Winter") && l.water_clarity.includes("Clear"))).toBe(true);
    expect(winterClear.length).toBeLessThanOrEqual(winter.length);
  });

  it("treats Finesse and Power together as either", () => {
    const fin = toggle(NO_FILTERS, "approach", "Finesse");
    expect(matchesFilters(LURE_CATALOG.ned_rig, fin)).toBe(true);
    expect(matchesFilters(LURE_CATALOG.spinnerbait, fin)).toBe(false);
    const both = toggle(fin, "approach", "Power");
    expect(matchesFilters(LURE_CATALOG.spinnerbait, both)).toBe(true);
  });

  it("searches names, families and presentations, every word", () => {
    expect(matchesSearch(LURE_CATALOG.jerkbait, "jerk")).toBe(true);
    expect(matchesSearch(LURE_CATALOG.jerkbait, "frog")).toBe(false);
    expect(filterLures(LURES_ARRAY, NO_FILTERS, "crankbait").length).toBeGreaterThanOrEqual(4);
  });

  it("counts and lists active selections, and toggles them off again", () => {
    const f = toggle(toggle(NO_FILTERS, "clarity", "Muddy"), "approach", "Finesse");
    expect(filterCount(f)).toBe(2);
    expect(activeChips(f).map((c) => c.value)).toEqual(["Muddy", "Finesse"]);
    expect(filterCount(toggle(f, "clarity", "Muddy"))).toBe(1);
  });

  it("names families the way the cards show them", () => {
    expect(categoryLabel("Hardbait")).toBe("Hard bait");
    expect(categoryLabel("Soft Plastic")).toBe("Soft plastic");
  });
});
