// src/features/fish/fish-map.ts
//
// Locate and Fit lake in Fish mode, shared by the header, Tools and Spots. Both frame the map that
// shows between the header and the drawer, not the whole screen behind them.

import type mapboxgl from "mapbox-gl";
import { getCurrentPosition } from "@/lib/platform";
import { setMapTools } from "@/lib/map-tools";
import { getSessionState } from "@/lib/session/session-service";
import { fitBounds } from "./fish-view";
import { getFishUi } from "./fish-ui";

/** Lake framing elsewhere leaves padding on the camera; Fish mode frames with offsets instead. */
export const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };

const headerBottom = () => document.querySelector(".c2-fish-top")?.getBoundingClientRect().bottom ?? 110;

/** Visible map, in px from the map's own edges. */
export function mapInsets(map: mapboxgl.Map): { top: number; bottom: number } {
  const r = map.getContainer().getBoundingClientRect();
  const bottomY = getFishUi().mapBottom ?? r.bottom - 300;
  return { top: Math.max(0, headerBottom() - r.top), bottom: Math.max(0, r.bottom - bottomY) };
}

/** Camera offset that puts a point in the middle of the visible map. */
export function centreOffset(map: mapboxgl.Map): [number, number] {
  const i = mapInsets(map);
  return [0, Math.round((i.top - i.bottom) / 2)];
}

/** Null when it worked, else what to tell the angler. */
export async function locateMe(map: mapboxgl.Map | null): Promise<string | null> {
  if (!map) return null;
  const s = getSessionState();
  const go = (lat: number, lng: number) =>
    map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15.5), padding: NO_PADDING, offset: centreOffset(map), duration: 600 });
  if (s.lastFix) {
    if (!s.preview) setMapTools({ follow: true });
    go(s.lastFix.lat, s.lastFix.lng);
    return null;
  }
  try {
    const pos = await getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    setMapTools({ follow: true });
    go(pos.latitude, pos.longitude);
    return null;
  } catch {
    return "Location is off for Clarity.";
  }
}

export function fitLake(map: mapboxgl.Map | null): string | null {
  if (!map) return null;
  const s = getSessionState();
  const b = fitBounds({
    outline: s.identity?.outline, chartBbox: s.depthLake?.bbox ?? null,
    trail: s.trail.map((p) => ({ lat: p.lat, lng: p.lng })), fix: s.lastFix,
  });
  if (!b) return "No shoreline for this water yet.";
  setMapTools({ follow: false });   // otherwise the next fix pulls the map back to you
  const i = mapInsets(map);
  map.fitBounds(b, { padding: { top: i.top + 24, bottom: i.bottom + 24, left: 28, right: 28 }, maxZoom: 16.5, duration: 700 });
  return null;
}
