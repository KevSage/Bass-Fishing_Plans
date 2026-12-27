import { describe, expect, it } from "vitest";
import { bearingDeg, circleRing, compassPoint, destination, distanceM, formatDistance, metersToYards } from "./geo";

const dock = { lat: 33.97, lng: -84.38 };

describe("geo", () => {
  it("measures short distances like a rangefinder", () => {
    // 0.0003° of latitude ≈ 33.36 m ≈ 36.5 yd
    const d = distanceM(dock, { lat: 33.9703, lng: -84.38 });
    expect(d).toBeGreaterThan(33.2);
    expect(d).toBeLessThan(33.6);
    expect(Math.round(metersToYards(d))).toBe(36);
    expect(distanceM(dock, dock)).toBe(0);
  });

  it("gives true bearings clockwise from north", () => {
    expect(bearingDeg(dock, { lat: 33.971, lng: -84.38 })).toBeCloseTo(0, 3);
    expect(bearingDeg(dock, { lat: 33.97, lng: -84.379 })).toBeCloseTo(90, 1);
    expect(bearingDeg(dock, { lat: 33.969, lng: -84.38 })).toBeCloseTo(180, 3);
    expect(bearingDeg(dock, { lat: 33.97, lng: -84.381 })).toBeCloseTo(270, 1);
    expect(compassPoint(44)).toBe("NE");
    expect(compassPoint(359)).toBe("N");
    expect(compassPoint(-90)).toBe("W");
  });

  it("destination is the inverse of distance + bearing", () => {
    for (const b of [0, 37, 90, 181, 300]) {
      const p = destination(dock, b, 27.4);         // 30 yd
      expect(distanceM(dock, p)).toBeCloseTo(27.4, 2);
      expect(bearingDeg(dock, p)).toBeCloseTo(b % 360, 1);
    }
  });

  it("range ring is closed and the right size", () => {
    const ring = circleRing(dock, 36.576, 32);       // 40 yd
    expect(ring.length).toBe(33);
    expect(ring[0]).toEqual(ring[32]);
    for (const [lng, lat] of ring) expect(distanceM(dock, { lat, lng })).toBeCloseTo(36.576, 2);
  });

  it("formats yards near, miles far", () => {
    expect(formatDistance(27.432)).toBe("30 yd");
    expect(formatDistance(1609.344 * 2.04)).toBe("2.0 mi");
  });
});
