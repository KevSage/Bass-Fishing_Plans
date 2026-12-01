// src/lib/depth-band.ts
//
// The depth band: a BOTTOM-depth range the angler wants to follow (e.g. 8–12 ft
// for a jerkbait along a bank). Calculated from the depth chart at the current
// lake level. It is not lure depth and not where fish are.
//
// One band shared by planning mode (DepthPanel) and Finder sessions, remembered
// on the phone.

import { useSyncExternalStore } from "react";

export type DepthBand = { on: boolean; minFt: number; maxFt: number };

export const BAND_PRESETS: [number, number][] = [[2, 5], [5, 8], [8, 12], [12, 16], [15, 25]];
export const BAND_LIMITS = { min: 0, max: 60, minWidth: 1 };

const LS = "bc_depth_band";
const DEFAULT: DepthBand = { on: false, minFt: 8, maxFt: 12 };

function load(): DepthBand {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || "null");
    if (v && Number.isFinite(v.minFt) && Number.isFinite(v.maxFt) && v.maxFt - v.minFt >= BAND_LIMITS.minWidth) {
      return { on: !!v.on, minFt: v.minFt, maxFt: v.maxFt };
    }
  } catch {
    /* private mode / bad value */
  }
  return DEFAULT;
}

let state: DepthBand = load();
const listeners = new Set<() => void>();

export function getDepthBand(): DepthBand {
  return state;
}

/** Update the band; keeps min < max (at least 1 ft wide) and within 0–60 ft. */
export function setDepthBand(patch: Partial<DepthBand>) {
  let { on, minFt, maxFt } = { ...state, ...patch };
  minFt = Math.max(BAND_LIMITS.min, Math.min(BAND_LIMITS.max - BAND_LIMITS.minWidth, Math.round(minFt)));
  maxFt = Math.max(minFt + BAND_LIMITS.minWidth, Math.min(BAND_LIMITS.max, Math.round(maxFt)));
  if (on === state.on && minFt === state.minFt && maxFt === state.maxFt) return;
  state = { on, minFt, maxFt };
  try {
    localStorage.setItem(LS, JSON.stringify(state));
  } catch {
    /* optional */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDepthBand(): DepthBand {
  return useSyncExternalStore(subscribe, getDepthBand, getDepthBand);
}

/** Where a bottom depth sits relative to the band. */
export function bandStatus(depthFt: number | null | undefined, band: DepthBand): "in" | "shallower" | "deeper" | null {
  if (!band.on || depthFt == null || !Number.isFinite(depthFt) || depthFt <= 0) return null;
  if (depthFt < band.minFt) return "shallower";
  if (depthFt > band.maxFt) return "deeper";
  return "in";
}

export function bandLabel(band: DepthBand): string {
  return `${band.minFt}–${band.maxFt} ft`;
}
