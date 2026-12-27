import { describe, expect, it } from "vitest";
import { getHiddenTypes, isShown, onlyType, showAllTypes, toggleType } from "./waypoint-filter";

const ALL = ["dock", "laydown", "brush", "grass", "rock", "other"] as const;

describe("waypoint type filter", () => {
  it("hides and shows types", () => {
    showAllTypes();
    toggleType("dock");
    expect(isShown({ category: "dock" })).toBe(false);
    expect(isShown({ category: "brush" })).toBe(true);
    toggleType("dock");
    expect(getHiddenTypes()).toEqual([]);
  });

  it("only one type", () => {
    onlyType("laydown", ALL);
    expect(ALL.filter((c) => isShown({ category: c }))).toEqual(["laydown"]);
    showAllTypes();
    expect(ALL.every((c) => isShown({ category: c }))).toBe(true);
  });
});
