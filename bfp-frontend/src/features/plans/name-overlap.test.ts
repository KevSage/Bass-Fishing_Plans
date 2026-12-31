import { describe, expect, it } from "vitest";
import { nameOverlap } from "./PlanResult";

describe("lure name overlap on the plan hero", () => {
  it("rides up onto the fade only as far as the lure ends", () => {
    expect(nameOverlap({ y: 0.32125, h: 0.3575 })).toBeCloseTo(0.227, 3);   // jerkbait: low profile, deep overlap
    expect(nameOverlap({ y: 0.20125, h: 0.5975 })).toBeCloseTo(0.058, 3);   // drop shot: weight sits low
  });
  it("never covers more than a quarter of the hero, never goes negative", () => {
    expect(nameOverlap({ y: 0.4, h: 0.1 })).toBe(0.26);
    expect(nameOverlap({ y: 0.1, h: 0.85 })).toBe(0);
  });
  it("uses a small default for photos without an outline", () => {
    expect(nameOverlap(null)).toBe(0.12);
  });
});
