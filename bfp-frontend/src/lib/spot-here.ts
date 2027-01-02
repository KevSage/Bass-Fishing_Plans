// src/lib/spot-here.ts
//
// Which saved spots belong to the water you're on, and whether a Cast Guide target carries into a
// trip. Fish mode only ever shows this lake's spots (Kevin, Jan 1 2027: a Parkers Lake spot followed
// every trip to every lake).

import { pointInRing, type Pt } from "@/lib/explore-selection";
import { distanceM } from "@/lib/geo";
import type { Waypoint } from "@/lib/waypoints";

export type Trip = {
  /** One visit: every preview has its own, though they share a session id. */
  key: string | null;
  sessionId: string | null;
  lakeName: string | null;       // null: the water has no name yet
  ring: Pt[] | null;
  at: Pt | null;                 // where the angler is
};

const NEAR_M = 3000;
type TripState = { id: string | null; preview: boolean; startedAt: number | null; identity: { lakeType: string; lakeName: string; outline?: Pt[][] } | null; lastFix: Pt | null };

export function tripOf(s: TripState): Trip {
  const ring = s.identity?.outline?.[0];
  return {
    key: s.preview ? `preview:${s.startedAt}` : s.id,
    sessionId: s.preview ? null : s.id,
    lakeName: s.identity && s.identity.lakeType !== "unidentified" ? s.identity.lakeName || null : null,
    ring: ring && ring.length >= 3 ? ring : null,
    at: s.lastFix ? { lat: s.lastFix.lat, lng: s.lastFix.lng } : null,
  };
}

/** By name once the server has placed the spot, else by where it is (one saved offline has no lake yet).
 *  null: can't tell until there's a position. */
export function spotOnWater(w: Waypoint, t: Trip): boolean | null {
  if (t.lakeName && w.lake_name?.toLowerCase() === t.lakeName.toLowerCase()) return true;
  if (t.sessionId && w.session_id === t.sessionId) return true;
  if (t.ring && pointInRing(w, t.ring)) return true;
  if (t.lakeName && w.lake_name) return false;       // both named, and not the same water
  return t.at ? distanceM(t.at, w) < NEAR_M : null;
}

/** keep: it was started on this trip. adopt: picked before it, on this water. clear: another trip's or
 *  another lake's. wait: no position yet to decide with. */
export function guideOnTrip(target: Waypoint, targetTrip: string | null, t: Trip): "keep" | "adopt" | "clear" | "wait" {
  if (targetTrip && targetTrip === t.key) return "keep";
  if (targetTrip) return "clear";
  const here = spotOnWater(target, t);
  return here === null ? "wait" : here ? "adopt" : "clear";
}
