import { describe, expect, it } from "vitest";
import { catchesForWater, topLure } from "./LakeModules";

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
