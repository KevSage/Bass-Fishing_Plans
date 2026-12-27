// src/lib/sim-position.ts
//
// "Pretend I'm here": a test position picked on the map that replaces GPS for
// waypoints and Cast Guide, so you can try casting to a spot from home.
// Memory only, on purpose: closing the app always returns to real GPS, so a
// forgotten test position can never follow you onto the water.

import { useSyncExternalStore } from "react";
import type { LatLng } from "./geo";

let pos: LatLng | null = null;
const listeners = new Set<() => void>();

export function getSimPosition(): LatLng | null {
  return pos;
}

export function setSimPosition(p: LatLng | null) {
  pos = p ? { lat: p.lat, lng: p.lng } : null;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSimPosition(): LatLng | null {
  return useSyncExternalStore(subscribe, getSimPosition, getSimPosition);
}
