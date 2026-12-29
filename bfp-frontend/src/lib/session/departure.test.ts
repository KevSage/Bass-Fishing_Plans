import { describe, expect, it } from "vitest";
import { AUTO_END_M, AUTO_END_MS, departure, NO_DEPARTURE, type Departure } from "./departure";

const MIN = 60 * 1000;

function run(fixes: [number, boolean | null, number | null][]) {
  let d: Departure = NO_DEPARTURE;
  let endAt: number | null = null;
  for (const [t, on, away] of fixes) {
    const r = departure(d, t * MIN, on, away);
    d = r.next;
    if (r.endAt != null && endAt == null) endAt = r.endAt;
  }
  return endAt;
}

describe("session ends when the angler leaves the lake", () => {
  it("off the water 20+ minutes and far away: ends at the moment they left", () => {
    expect(run([[0, true, 0], [30, true, 0], [31, false, 200], [45, false, 3000], [52, false, 9000]])).toBe(30 * MIN);
  });
  it("a trip to the ramp or the bank and back doesn't end it", () => {
    expect(run([[0, true, 0], [10, false, 150], [40, false, 300], [41, true, 0]])).toBeNull();   // never far enough
    expect(run([[0, true, 0], [10, false, 5000], [25, true, 0], [60, true, 0]])).toBeNull();     // back within 20 min
  });
  it("needs the full 20 minutes since the last fix on the water", () => {
    expect(run([[0, true, 0], [1, false, 5000], [19, false, 9000]])).toBeNull();
    expect(run([[0, true, 0], [1, false, 5000], [20, false, 9000]])).toBe(0);
    expect(AUTO_END_MS).toBe(20 * MIN);
    expect(AUTO_END_M).toBe(800);
  });
  it("can't-tell fixes (no outline, poor data) change nothing", () => {
    expect(run([[0, true, 0], [5, null, null], [60, null, null]])).toBeNull();
    expect(run([[0, true, 0], [5, false, 2000], [10, null, null], [30, false, 4000]])).toBe(0);
  });
  it("background fixes that arrive later still use their own times", () => {
    expect(run([[0, true, 0], [100, true, 0], [101, false, 1500], [130, false, 20000]])).toBe(100 * MIN);
  });
});
