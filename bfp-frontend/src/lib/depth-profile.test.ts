import { describe, expect, it } from "vitest";
import { profileAlong } from "./depth-profile";
import { destination, yardsToMeters } from "./geo";

const boat = { lat: 33.97, lng: -84.38 };

describe("depth profile", () => {
  it("samples the bottom from the boat to the target", () => {
    const target = destination(boat, 90, yardsToMeters(30));
    // Fake chart: deeper toward the boat (east -> shallower), dry past the target.
    const model = {
      depthAt: (lng: number) => {
        const yd = ((lng - boat.lng) / (target.lng - boat.lng)) * 30;
        return yd > 30.5 ? null : { depthFt: 15 - yd / 3, lowFt: 0, highFt: 0, radiusM: 1, dropOff: false };
      },
    };
    const p = profileAlong(model as any, boat, target, 10);
    expect(p).toHaveLength(11);
    expect(p[0].yd).toBe(0);
    expect(Math.round(p[10].yd)).toBe(30);
    expect(p[0].depthFt).toBeCloseTo(15, 1);
    expect(p[10].depthFt).toBeCloseTo(5, 1);
  });

  it("marks gaps where the chart has no depth", () => {
    const target = destination(boat, 0, yardsToMeters(20));
    const p = profileAlong({ depthAt: () => null } as any, boat, target, 4);
    expect(p.every((x) => x.depthFt === null)).toBe(true);
  });
});
