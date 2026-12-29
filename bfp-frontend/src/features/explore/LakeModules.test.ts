import { describe, expect, it } from "vitest";
import { catchesForWater, historyLine, pickLine, skyWord } from "./LakeModules";

const c = (id: string, lure: string, extra: any = {}): any => ({ id, lure, lakeName: "Hard Labor Creek Reservoir",
  lakeKey: "cat:hl", caughtAt: "2026-06-20T12:00:00Z", source: "manual", ...extra });

describe("history on a water", () => {
  it("matches by stable lake key, or by name only for catches without one; never demo catches", () => {
    const all = [c("a", "jig"), c("b", "jig", { lakeKey: "cat:other" }), c("c", "jig", { lakeKey: undefined }),
      c("d", "jig", { source: "demo" }), c("e", "jig", { lakeKey: undefined, lakeName: "Fox Lake" })];
    expect(catchesForWater(all, "cat:hl", "Hard Labor Creek Reservoir").map((x) => x.id)).toEqual(["a", "c"]);
  });

  it("history line: Pro only, and only with five recent catches here that have a lure", () => {
    const at = (d: number) => ({ caughtAt: `2026-06-${String(d).padStart(2, "0")}T12:00:00Z` });
    const list = [c("a", "Jig", at(1)), c("b", "jig", at(2)), c("c", "jig", at(3)), c("d", "spinnerbait", at(4)),
      c("e", "", at(5)), c("f", "jig", at(6)), c("g", "ned rig", at(7))];
    expect(historyLine([], true)).toBeNull();
    expect(historyLine(list, false)).toBeNull();                    // analysis is Pro
    // newest five WITH a lure (e has none): g ned rig, f jig, d spinnerbait, c jig, b jig
    expect(historyLine(list, true)).toBe("3 of your last 5 catches here came on a jig.");
    expect(historyLine(list.slice(0, 4), true)).toBeNull();          // four isn't enough evidence
    expect(historyLine([c("v", "jig", at(1)), c("w", "ned rig", at(2)), c("x", "frog", at(3)), c("y", "spinnerbait", at(4)),
      c("z", "jerkbait", at(5))], true)).toBe("Your last 5 catches here came on 5 different lures.");
  });
});

describe("pickLine (Tie This On meta line)", () => {
  const base = { lure: "lipless crankbait", lure_id: "lipless_crankbait", family: "horizontal_reaction", kind: "moving bait",
    why: "", reasons: [], score: 1 };
  it("joins colour and depth (the retrieve gets its own line)", () => {
    expect(pickLine({ ...base, colors: ["chartreuse/black", "citrus shad"], depth_ft: [1, 12], retrieve: "Slow yo-yo retrieve" }))
      .toBe("Chartreuse/black · 1–12 ft");
  });
  it("skips what's missing", () => {
    expect(pickLine({ ...base, colors: [], depth_ft: null })).toBe("");
    expect(pickLine({ ...base, colors: ["green pumpkin"] })).toBe("Green pumpkin");
  });
});

describe("skyWord", () => {
  it("names the sky in a word", () => {
    expect(skyWord("Clouds", 100)).toBe("Overcast");
    expect(skyWord("Clouds", 55)).toBe("Cloudy");
    expect(skyWord("Clouds", 20)).toBe("Few clouds");
    expect(skyWord("Clear", 0)).toBe("Clear");
    expect(skyWord("Thunderstorm")).toBe("Storms");
    expect(skyWord(undefined)).toBe("Air");
  });
});
