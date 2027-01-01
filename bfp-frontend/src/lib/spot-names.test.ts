import { describe, expect, it } from "vitest";
import { bankOf, sectionOf, spotNames } from "./spot-names";

const box = (w: number, h: number, n = 0) => {   // a rectangle lake, n extra points a side
  const c = [[0, 0], [w, 0], [w, h], [0, h]], out: { lat: number; lng: number }[] = [];
  c.forEach((a, i) => { const b = c[(i + 1) % 4]; for (let k = 0; k <= n; k++) out.push({ lng: -84 + a[0] + ((b[0] - a[0]) * k) / (n + 1), lat: 34 + a[1] + ((b[1] - a[1]) * k) / (n + 1) }); });
  return out;
};
const rough = box(0.02, 0.02), traced = box(0.02, 0.02, 20);
const nw = { lng: -83.998, lat: 34.018 }, mid = { lng: -83.99, lat: 34.01 }, west = { lng: -83.9998, lat: 34.01 };

describe("spot names", () => {
  it("splits the lake by direction", () => {
    expect(spotNames({ at: nw, ring: rough })).toEqual(["Northwest end"]);
    expect(spotNames({ at: mid, ring: rough, thing: "hump" })).toEqual(["Mid-lake hump"]);
  });
  it("splits a long thin lake along its length only", () => {
    expect(sectionOf({ lng: -83.9995, lat: 34.018 }, box(0.005, 0.02))).toEqual({ ns: "North", ew: "" });
  });
  it("names a bank only from a real shoreline", () => {
    expect(bankOf(west, traced)).toBe("West");
    expect(bankOf(west, rough)).toBeNull();
    expect(bankOf(mid, traced)).toBeNull();
    expect(spotNames({ at: west, ring: traced, thing: "Dock", depthFt: 9 })).toEqual(["West dock", "West bank dock", "9 ft dock"]);
  });
  it("numbers a name that's taken", () => {
    expect(spotNames({ at: nw, ring: rough, thing: "dock", taken: ["northwest dock", "Northwest dock 2"] })).toEqual(["Northwest dock 3"]);
  });
  it("says nothing without an outline", () => {
    expect(spotNames({ at: nw })).toEqual([]);
  });
});
