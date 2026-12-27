import { describe, expect, it } from "vitest";
import { guidance } from "./cast-guide";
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

  it("unknown accuracy is treated as ok but reports no ±", () => {
    const g = guidance({ ...boat, acc: null }, 0, at(10, 90), 20);
    expect(g.state).toBe("ok");
    if (g.state === "ok") expect(g.accYd).toBeNull();
  });
});
