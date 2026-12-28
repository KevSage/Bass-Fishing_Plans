import { describe, expect, it } from "vitest";
import { catchesForWater, pickLine, topLure } from "./LakeModules";

const c = (id: string, lure: string, extra: any = {}): any => ({ id, lure, lakeName: "Hard Labor Creek Reservoir",
  lakeKey: "cat:hl", caughtAt: "2026-06-20T12:00:00Z", source: "manual", ...extra });

describe("history on a water", () => {
  it("matches by stable lake key, or by name only for catches without one; never demo catches", () => {
    const all = [c("a", "jig"), c("b", "jig", { lakeKey: "cat:other" }), c("c", "jig", { lakeKey: undefined }),
      c("d", "jig", { source: "demo" }), c("e", "jig", { lakeKey: undefined, lakeName: "Fox Lake" })];
    expect(catchesForWater(all, "cat:hl", "Hard Labor Creek Reservoir").map((x) => x.id)).toEqual(["a", "c"]);
  });

  it("top lure share uses catches with a lure as the denominator", () => {
    const list = [...Array(33)].map((_, i) => c(`p${i}`, "Paddle Tail")).concat(
      [...Array(25)].map((_, i) => c(`o${i}`, "jig")), [...Array(4)].map((_, i) => c(`u${i}`, "")));
    expect(topLure(list)).toEqual({ lure: "paddle tail", count: 33, known: 58, total: 62 });
    expect(topLure([c("x", "")])).toBeNull();
  });
});

describe("pickLine (Tie This On meta line)", () => {
  const base = { lure: "lipless crankbait", lure_id: "lipless_crankbait", family: "horizontal_reaction", kind: "moving bait",
    why: "", reasons: [], score: 1 };
  it("joins colour, depth and retrieve", () => {
    expect(pickLine({ ...base, colors: ["chartreuse/black", "citrus shad"], depth_ft: [1, 12], retrieve: "Slow yo-yo retrieve" }))
      .toBe("Chartreuse/black · 1–12 ft · Slow yo-yo retrieve");
  });
  it("skips what's missing (older cached responses have no retrieve)", () => {
    expect(pickLine({ ...base, colors: [], depth_ft: null })).toBe("");
    expect(pickLine({ ...base, colors: ["green pumpkin"] })).toBe("Green pumpkin");
  });
});
