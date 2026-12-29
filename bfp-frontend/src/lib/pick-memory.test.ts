import { describe, expect, it } from "vitest";
import { changeReason, nextSeen, type PickConditions } from "@/lib/pick-memory";

const base: PickConditions = { phase: "winter", water_temp_f: 45, clarity: "stained", light: "bright_sun", wind: "calm", front: "stable" };
const at = (h: number, m = 0, d = 28) => new Date(2026, 11, d, h, m);

describe("why the pick changed", () => {
  it("names the most decisive change", () => {
    expect(changeReason(base, { ...base, wind: "breezy" })).toBe("rising wind");
    expect(changeReason({ ...base, wind: "windy" }, { ...base, wind: "calm" })).toBe("dropping wind");
    expect(changeReason(base, { ...base, light: "low_light" })).toBe("clouds moving in");
    expect(changeReason(base, { ...base, front: "pre_front", wind: "breezy" })).toBe("falling pressure");
    expect(changeReason(base, { ...base, water_temp_f: 41 })).toBe("cooling water");
    expect(changeReason(base, { ...base, water_temp_f: 46 })).toBeNull();      // under 3°F isn't a change
    expect(changeReason(base, { ...base, clarity: "muddy" })).toBe("muddier water");
    expect(changeReason(base, base)).toBeNull();
  });
});

describe("the update note", () => {
  it("a steady day keeps the same pick and no note", () => {
    const s1 = nextSeen(null, "ned_rig", base, at(8));
    const s2 = nextSeen(s1, "ned_rig", { ...base, light: "mixed" }, at(12));
    expect([s1.note, s2.note]).toEqual([null, null]);
  });
  it("a change during the day says when and why, and stays for the day", () => {
    const s1 = nextSeen(null, "ned_rig", base, at(8));
    const s2 = nextSeen(s1, "lipless_crankbait", { ...base, wind: "breezy" }, at(14, 10));
    expect(s2.note).toMatch(/^Updated 2:10\s?PM for rising wind$/);
    const s3 = nextSeen(s2, "lipless_crankbait", { ...base, wind: "breezy" }, at(16));
    expect(s3.note).toBe(s2.note);
  });
  it("a new day brings a new pick without a note", () => {
    const s1 = nextSeen(null, "ned_rig", base, at(18));
    expect(nextSeen(s1, "jerkbait", { ...base, wind: "windy" }, at(7, 0, 29)).note).toBeNull();
  });
  it("a change with no conditions difference still explains itself plainly", () => {
    const s1 = nextSeen(null, "ned_rig", base, at(8));
    expect(nextSeen(s1, "jerkbait", base, at(9)).note).toMatch(/for today's conditions$/);
  });
});
