// src/lib/cast-guide.ts
//
// Cast Guide numbers: distance, true bearing and casting range to the selected
// target. North-up only for now: no clock direction until heading is tested on
// the boat (motor/phone-mount compass interference). Straight-line distance,
// not a route; never navigation.

import { bearingDeg, compassPoint, distanceM, metersToYards, yardsToMeters, type LatLng } from "./geo";

export const RANGE_PRESETS_YD = [20, 30, 40] as const;
export const RANGE_LIMITS_YD = { min: 5, max: 120 };
export const GPS_WEAK_M = 10;       // show distance, with ± accuracy
export const GPS_UNUSABLE_M = 30;   // hide distance: worse than a cast length
export const FIX_STALE_MS = 15_000;
/** Past this, it isn't a cast: the guide says how far away you are instead of a distance to cast
 *  (Kevin, Dec 31: at home, Cast Guide showed a 28-mile "cast" to a lake waypoint). */
export const FAR_M = 1609;          // 1 mile

export type Guidance =
  | { state: "no_fix" }
  | { state: "unusable"; accM: number }
  | { state: "far"; distanceM: number; miles: number; compass: string }
  | {
      state: "ok" | "weak" | "stale";
      distanceM: number;
      yards: number;
      bearing: number;          // true, 0–360
      compass: string;          // "NE"
      inRange: boolean;
      beyondYd: number;         // 0 when in range
      accYd: number | null;
      ageS: number;
    };

export function guidance(fix: (LatLng & { acc: number | null }) | null, ageMs: number | null, target: LatLng, rangeYd: number): Guidance {
  if (!fix) return { state: "no_fix" };
  if (fix.acc != null && fix.acc > GPS_UNUSABLE_M) return { state: "unusable", accM: fix.acc };
  const d = distanceM(fix, target);
  const yards = metersToYards(d);
  const b = bearingDeg(fix, target);
  if (d > FAR_M) return { state: "far", distanceM: d, miles: d / 1609.344, compass: compassPoint(b) };
  const ageS = Math.round((ageMs ?? 0) / 1000);
  return {
    state: (ageMs ?? 0) > FIX_STALE_MS ? "stale" : fix.acc != null && fix.acc > GPS_WEAK_M ? "weak" : "ok",
    distanceM: d,
    yards,
    bearing: b,
    compass: compassPoint(b),
    inRange: d <= yardsToMeters(rangeYd),
    beyondYd: Math.max(0, Math.round(yards - rangeYd)),
    accYd: fix.acc != null ? Math.round(metersToYards(fix.acc)) : null,
    ageS,
  };
}

const LS_RANGE = "bc_cast_range_yd";

export function loadRangeYd(): number {
  try {
    const v = Number(localStorage.getItem(LS_RANGE));
    if (Number.isFinite(v) && v >= RANGE_LIMITS_YD.min && v <= RANGE_LIMITS_YD.max) return v;
  } catch {
    /* default */
  }
  return 30;
}

export function saveRangeYd(yd: number): number {
  const v = Math.max(RANGE_LIMITS_YD.min, Math.min(RANGE_LIMITS_YD.max, Math.round(yd)));
  try {
    localStorage.setItem(LS_RANGE, String(v));
  } catch {
    /* optional */
  }
  return v;
}

/**
 * Clock direction of the target relative to the boat: 12 = straight ahead
 * (heading), 3 = right, 6 = behind, 9 = left. Also the relative angle for an
 * arrow (0–360, clockwise from ahead).
 */
export function clockFor(bearing: number, heading: number): { clock: number; relDeg: number } {
  const relDeg = (((bearing - heading) % 360) + 360) % 360;
  const h = Math.round(relDeg / 30) % 12;
  return { clock: h === 0 ? 12 : h, relDeg };
}
