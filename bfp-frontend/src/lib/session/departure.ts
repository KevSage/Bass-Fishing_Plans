// src/lib/session/departure.ts
/**
 * When a fishing session ends by itself (Kevin, Dec 28 2026: "a fisherman is never really
 * done fishing, but he eventually has to leave"). No checkout button required.
 *
 * Rule: the angler has been off the water continuously for AUTO_END_MS and is farther than
 * AUTO_END_M from it. The session then ends at the moment they left (the last fix on the
 * water), so the drive home isn't counted as fishing. Fixes recorded in the background
 * while the phone was locked count by their own timestamps.
 *
 * Never from: losing GPS, a poor fix, locking the phone, switching screens, or water we
 * can't judge (no outline, no depth grid: the caller then measures from the start point,
 * with a much wider margin).
 */

export const AUTO_END_MS = 20 * 60 * 1000;
export const AUTO_END_M = 800;
/** Water with no outline: only this far from where the session started counts as gone. */
export const NO_OUTLINE_AWAY_M = 5000;

export type Departure = { offSince: number | null; lastOnTs: number | null };

export const NO_DEPARTURE: Departure = { offSince: null, lastOnTs: null };

/**
 * Next departure state after one good fix. `on`: true on the water, false off it, null
 * can't tell (changes nothing). `awayM`: distance from the water (or from the start point).
 * Returns the time to end the session at, when the rule is met.
 */
export function departure(d: Departure, ts: number, on: boolean | null, awayM: number | null): { next: Departure; endAt: number | null } {
  if (on === null) return { next: d, endAt: null };
  if (on) return { next: { offSince: null, lastOnTs: ts }, endAt: null };
  const offSince = d.offSince ?? d.lastOnTs ?? ts;
  const gone = ts - offSince >= AUTO_END_MS && awayM != null && awayM >= AUTO_END_M;
  return { next: { offSince, lastOnTs: d.lastOnTs }, endAt: gone ? offSince : null };
}
