import { describe, expect, it } from "vitest";
import { nextNearby as step, NOBODY, spotReason, type NearbyState } from "./nearby-spot";

/** Each look is a minute after the last unless a time is given. */
let clock = 0;
const nextNearby = (p: NearbyState, spots: Parameters<typeof step>[1], quiet: Parameters<typeof step>[2], now = (clock += 60_000)) => step(p, spots, quiet, now);
const at = (id: string, yd: number, fresh = false) => ({ id, yd, fresh });

describe("nextNearby", () => {
  it("shows a spot once inside 60 yd, and announces it once", () => {
    let s: NearbyState & { announce?: boolean } = nextNearby(NOBODY, [at("a", 61)], null);
    expect(s.id).toBeNull();
    s = nextNearby(s, [at("a", 58)], null);
    expect(s).toMatchObject({ id: "a", announce: true });
    s = nextNearby(s, [at("a", 30)], null);
    expect(s).toMatchObject({ id: "a", announce: false });
  });
  it("holds on past 60 yd, goes past 75, and shows again only after that", () => {
    let s: NearbyState & { announce?: boolean } = nextNearby(NOBODY, [at("a", 50)], null);
    s = nextNearby(s, [at("a", 70)], null);
    expect(s.id).toBe("a");
    s = nextNearby(s, [at("a", 95)], null);
    expect(s.id).toBeNull();
    s = nextNearby(s, [at("a", 95)], null);
    s = nextNearby(s, [at("a", 55)], null);
    expect(s).toMatchObject({ id: "a", announce: true });
  });
  it("shows the nearest, and moves to a nearer one you haven't been shown", () => {
    let s: NearbyState & { announce?: boolean } = nextNearby(NOBODY, [at("a", 40), at("b", 55)], null);
    expect(s.id).toBe("a");
    s = nextNearby(s, [at("a", 50), at("b", 20)], null);
    expect(s).toMatchObject({ id: "b", announce: true });
    s = nextNearby(s, [at("a", 10), at("b", 40)], null);   // a was already shown on this approach
    expect(s).toMatchObject({ id: "b", announce: false });
  });
  it("one stray GPS point, or a few seconds away, doesn't point it out again", () => {
    let s: NearbyState & { announce?: boolean } = step(NOBODY, [at("a", 40)], null, 0);
    s = step(s, [at("a", 120)], null, 2_000);
    expect(s.id).toBeNull();
    s = step(s, [at("a", 40)], null, 4_000);
    expect(s).toMatchObject({ id: null, announce: false });
    s = step(s, [at("a", 120)], null, 6_000);        // the clock starts over
    s = step(s, [at("a", 40)], null, 18_000);
    expect(s.announce).toBe(false);
    s = step(s, [at("a", 120)], null, 20_000);
    s = step(s, [at("a", 120)], null, 35_000);
    s = step(s, [at("a", 50)], null, 40_000);
    expect(s).toMatchObject({ id: "a", announce: true });
  });
  it("time with weak GPS doesn't count as having left", () => {
    let s: NearbyState & { announce?: boolean } = step(NOBODY, [at("a", 40)], null, 0);
    s = step(s, [at("a", 120)], null, 2_000);
    s = step(s, [], "off", 10_000);
    s = step(s, [at("a", 120)], null, 30_000);
    s = step(s, [at("a", 40)], null, 32_000);
    expect(s.announce).toBe(false);
  });
  it("is silent while guiding, and doesn't point out where you were just guided", () => {
    let s: NearbyState & { announce?: boolean } = nextNearby(NOBODY, [at("a", 20)], "guiding");
    expect(s).toMatchObject({ id: null, announce: false });
    s = nextNearby(s, [at("a", 15)], null);
    expect(s).toMatchObject({ id: null, announce: false });
  });
  it("weak GPS or a pause hides it without using it up", () => {
    let s: NearbyState & { announce?: boolean } = nextNearby(NOBODY, [at("a", 20)], "off");
    expect(s.id).toBeNull();
    s = nextNearby(s, [at("a", 20)], null);
    expect(s).toMatchObject({ id: "a", announce: true });
  });
  it("doesn't point out a spot you just saved until you come back to it", () => {
    let s: NearbyState & { announce?: boolean } = nextNearby(NOBODY, [at("a", 0, true)], null);
    expect(s.id).toBeNull();
    s = nextNearby(s, [at("a", 10)], null);
    expect(s.id).toBeNull();
    s = nextNearby(s, [at("a", 120)], null);
    s = nextNearby(s, [at("a", 120)], null);
    s = nextNearby(s, [at("a", 45)], null);      // back to it later on the same trip
    expect(s).toMatchObject({ id: "a", announce: true });
  });
});

describe("spotReason", () => {
  it("uses the note, then fish, then the type", () => {
    expect(spotReason("Brush pile, 9 ft\nsecond line", 3, "Brush")).toBe("Brush pile, 9 ft");
    expect(spotReason(" ", 2, "Brush")).toBe("2 fish here");
    expect(spotReason(null, 0, "Brush")).toBe("Brush");
  });
});
