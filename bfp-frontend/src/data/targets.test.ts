import { describe, expect, it } from "vitest";
import { existsSync } from "fs";
import { resolve } from "path";
import { LURE_CATALOG } from "./lures";
import { TARGETS, conditionNotes, photoFor, targetFor } from "./targets";

// The 18 names plans use (apps/api/app/canon/target_definitions.py)
const PLAN_NAMES = ["grass edges", "wind-blown banks", "offshore points", "flats", "channel swings", "current breaks",
  "laydowns", "standing timber", "docks", "riprap", "isolated cover", "depth breaks", "hard-bottom transitions",
  "transitions", "deep offshore structure", "creek channels", "shaded banks", "brush piles"];

describe("targets library", () => {
  it("has every target a plan can name, and each one's photo is in the app", () => {
    expect(TARGETS).toHaveLength(18);
    for (const n of PLAN_NAMES) {
      const t = targetFor(n);
      expect(t, n).not.toBeNull();
      expect(existsSync(resolve(__dirname, "../../public", t!.photo.src.slice(1))), t!.photo.src).toBe(true);
    }
    expect(existsSync(resolve(__dirname, "../../public/images/targets/secondary_points.webp"))).toBe(true);
  });

  it("resolves older names and plan capitalisation", () => {
    expect(targetFor("Channel Swings")?.id).toBe("channel_swings");
    expect(targetFor("first depth break")?.id).toBe("depth_breaks");
    expect(targetFor("Main-lake points")?.id).toBe("offshore_points");
    expect(targetFor("laydown")?.id).toBe("laydowns");
    expect(targetFor("a spot we don't know")).toBeNull();
    expect(photoFor("secondary points")?.src).toContain("secondary_points");
    expect(photoFor("offshore points")?.src).toContain("offshore_points");
  });

  it("uses researched facts: seasons, depth and lures that exist", () => {
    for (const t of TARGETS) {
      expect(Object.values(t.seasons).every((r) => r !== "unknown"), t.id).toBe(true);
      expect(t.depthFt, t.id).not.toBeNull();
      for (const l of t.lures) expect(LURE_CATALOG[l], `${t.id} → ${l}`).toBeTruthy();
    }
    expect(conditionNotes(targetFor("wind-blown banks")!)).toContain("Needs wind");
    expect(conditionNotes(targetFor("docks")!)).toContain("Best in bright sun");
  });
});
