import { describe, expect, it } from "vitest";
import { clockFor, guidance } from "./cast-guide";
import { smoothAngle } from "./heading";
import { destination, yardsToMeters } from "./geo";

const boat = { lat: 33.97, lng: -84.38 };
const at = (yd: number, bearing: number) => destination(boat, bearing, yardsToMeters(yd));

describe("cast guide", () => {
  it("no fix / unusable GPS hide the distance", () => {
    expect(guidance(null, null, at(30, 0), 30).state).toBe("no_fix");
    const g = guidance({ ...boat, acc: 45 }, 1000, at(30, 0), 30);
    expect(g).toEqual({ state: "unusable", accM: 45 });
  });

  it("in range vs beyond, with true bearing", () => {
    const g = guidance({ ...boat, acc: 4 }, 1000, at(28, 47), 30);
    if (g.state !== "ok") throw new Error(g.state);
    expect(Math.round(g.yards)).toBe(28);
    expect(g.inRange).toBe(true);
    expect(g.beyondYd).toBe(0);
    expect(Math.round(g.bearing)).toBe(47);
    expect(g.compass).toBe("NE");

    const far = guidance({ ...boat, acc: 4 }, 1000, at(42, 200), 30);
    if (far.state !== "ok") throw new Error(far.state);
    expect(far.inRange).toBe(false);
    expect(far.beyondYd).toBe(12);
    expect(far.compass).toBe("SSW");
  });

  it("weak and stale fixes are flagged, not hidden", () => {
    expect(guidance({ ...boat, acc: 18 }, 1000, at(30, 0), 30).state).toBe("weak");
    const s = guidance({ ...boat, acc: 4 }, 22_000, at(30, 0), 30);
    expect(s.state).toBe("stale");
    if (s.state === "stale") expect(s.ageS).toBe(22);
  });

  it("more than a mile away is not a cast", () => {
    const g = guidance({ ...boat, acc: 4 }, 1000, at(28 * 1760, 90), 30);
    if (g.state !== "far") throw new Error(g.state);
    expect(g.miles).toBeCloseTo(28, 0);
    expect(g.compass).toBe("E");
    expect(guidance({ ...boat, acc: 4 }, 1000, at(1700, 90), 30).state).toBe("ok");   // just under a mile
  });

  it("unknown accuracy is treated as ok but reports no ±", () => {
    const g = guidance({ ...boat, acc: null }, 0, at(10, 90), 20);
    expect(g.state).toBe("ok");
    if (g.state === "ok") expect(g.accYd).toBeNull();
  });
});

describe("clock direction", () => {
  it("is relative to the heading", () => {
    expect(clockFor(0, 0).clock).toBe(12);
    expect(clockFor(90, 0).clock).toBe(3);
    expect(clockFor(300, 0).clock).toBe(10);
    expect(clockFor(10, 350).clock).toBe(1);        // 20° right of the bow
    expect(clockFor(180, 90).clock).toBe(3);
    expect(clockFor(344, 0).clock).toBe(11);
    expect(clockFor(346, 0).clock).toBe(12);
    expect(Math.round(clockFor(10, 350).relDeg)).toBe(20);
  });

  it("smooths across north without spinning the long way", () => {
    expect(Math.round(smoothAngle(350, 10, 0.5))).toBe(0);
    expect(Math.round(smoothAngle(10, 350, 0.5))).toBe(0);
    expect(Math.round(smoothAngle(90, 100, 0.5))).toBe(95);
  });
});
