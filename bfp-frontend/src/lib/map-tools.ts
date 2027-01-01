// src/lib/map-tools.ts
//
// Shared state behind the Map tools menu (components/MapToolsMenu): which map
// tools are on, plus "open this" requests for panels that own their own sheets.
// DepthPanel and WaypointsPanel read it; the menu writes it.

import { useSyncExternalStore } from "react";

export type MapToolsState = {
  depthOn: boolean;        // depth map shading + tap for depth (planning mode)
  bandOpen: boolean;       // depth band editor
  depthAvailable: boolean; // a depth chart is in view (DepthPanel reports)
  waypointsNonce: number;  // bump = open the waypoint list
  focus: boolean;          // Cast Guide full screen
  follow: boolean;         // Fish Mode: the map follows your position (off after you pan or Fit lake)
  holdSpot: { lat: number; lng: number; n: number } | null;   // Fish Mode: press-and-hold on a trip = save a spot here
  guideTo: { id: string; n: number } | null;   // Fish Mode: start the Cast Guide to this spot (a nearby spot's Guide me)
  nearbyId: string | null;                     // Fish Mode: the saved spot being pointed out (its pin stands out)
};

let state: MapToolsState = { depthOn: false, bandOpen: false, depthAvailable: false, waypointsNonce: 0, focus: false, follow: true, holdSpot: null, guideTo: null, nearbyId: null };
const listeners = new Set<() => void>();

export function getMapTools(): MapToolsState {
  return state;
}

export function setMapTools(patch: Partial<MapToolsState>) {
  const next = { ...state, ...patch };
  if ((Object.keys(next) as (keyof MapToolsState)[]).every((k) => next[k] === state[k])) return;
  state = next;
  listeners.forEach((l) => l());
}

export function openWaypointList() {
  setMapTools({ waypointsNonce: state.waypointsNonce + 1 });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useMapTools(): MapToolsState {
  return useSyncExternalStore(subscribe, getMapTools, getMapTools);
}
