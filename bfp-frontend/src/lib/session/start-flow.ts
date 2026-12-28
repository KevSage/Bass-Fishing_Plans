// src/lib/session/start-flow.ts
/**
 * "Where are you fishing?" (Clarity 2.0 Fish tab): find the water at the phone's
 * position the same way the lake panel does: official shoreline under you → a
 * depth-mapped lake whose survey says you're on it → nothing (the angler decides).
 * A suggestion is only a suggestion: nothing starts until the angler confirms.
 */

import { Geolocation } from "@capacitor/geolocation";
import { DepthModel, fetchDepthLakes, fetchLakeLevel, lakeInView, loadBottom, loadConfidence, surfaceFt } from "@/lib/depth-maps";
import { fetchOfficialWater } from "@/lib/official-water";
import { isOnLake, startSession, type LatLng, type SessionIdentity } from "@/lib/session/session-service";

export type Here =
  | { kind: "water"; at: LatLng; identity: SessionIdentity }
  | { kind: "off-water"; at: LatLng }
  | { kind: "no-location"; reason: "denied" | "unavailable" };

const km = (a: LatLng, b: LatLng) => {
  const R = 6371, t = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * t) / 2) ** 2 +
    Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(((b.lng - a.lng) * t) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** The water at the phone, if any. `chosen` = a lake the angler picked (its name wins within 3 km). */
export async function whereAmI(chosen?: { name: string; lat: number; lng: number } | null): Promise<Here> {
  let at: LatLng;
  try {
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000 });
    at = { lat: p.coords.latitude, lng: p.coords.longitude };
  } catch (e: any) {
    return { kind: "no-location", reason: /denied|permission/i.test(String(e?.message)) ? "denied" : "unavailable" };
  }
  const w = await fetchOfficialWater(at.lat, at.lng);
  if (w) {
    const name = chosen && km(at, chosen) < 3 ? chosen.name : w.name || "Unnamed lake";
    return { kind: "water", at, identity: { lakeType: "usgs", lakeId: w.usgsId, lakeName: name, source: "detected",
      outline: [w.anchors, ...(w.islands || [])] } };
  }
  const lakes = await fetchDepthLakes();
  const dl = lakeInView(lakes, { w: at.lng - 0.002, s: at.lat - 0.002, e: at.lng + 0.002, n: at.lat + 0.002 });
  if (dl) {
    const bed = await loadBottom(dl);
    if (bed) {
      const m = new DepthModel(dl, bed, surfaceFt(await fetchLakeLevel(dl)), await loadConfidence(dl));
      if (isOnLake(at, null, m)) return { kind: "water", at, identity: { lakeType: "usgs", lakeId: dl.gnis_id, lakeName: dl.name, source: "detected" } };
    }
  }
  return { kind: "off-water", at };
}

/** Off recognized water: the chosen lake when it's within 1 km, else no lake (assign later). */
export function offWaterIdentity(at: LatLng, chosen?: { name: string; lat: number; lng: number } | null): SessionIdentity {
  return chosen && km(at, chosen) <= 1
    ? { lakeType: "known", lakeId: null, lakeName: chosen.name, source: "selected" }
    : unassigned();
}

export const unassigned = (): SessionIdentity => ({ lakeType: "unidentified", lakeId: null, lakeName: "Unidentified water", source: "unidentified" });

export async function begin(identity: SessionIdentity, at: LatLng): Promise<string | null> {
  const r = await startSession(identity, at);
  if (r.ok) return null;
  return r.reason === "denied" ? "Location is off for Clarity. Turn it on in Settings to start a session."
    : r.reason === "busy" ? "A session is already running." : "Couldn't start location. Try again.";
}

// ---------------------------------------------------------------- the sheet's trigger
/** A lake the angler chose (Explore's selection or its drawer's Start fishing). */
export type Chosen = { name: string; lat: number; lng: number };

const fishListeners = new Set<(c: Chosen | null) => void>();
export function openFishSheet(chosen: Chosen | null = null): void {
  fishListeners.forEach((l) => l(chosen));
}
export function onFishSheet(fn: (c: Chosen | null) => void): () => void {
  fishListeners.add(fn);
  return () => { fishListeners.delete(fn); };
}

/** The lake selected on the Explore map right now (null when none or off Explore). */
let exploreChosen: Chosen | null = null;
export function setExploreChosen(c: Chosen | null): void { exploreChosen = c; }
export function getExploreChosen(): Chosen | null { return exploreChosen; }
