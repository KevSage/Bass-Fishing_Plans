// src/lib/fish-layers.ts
//
// Which overlays show on the Fish Mode map (Tools): the depth chart, waypoints
// and catches. Visibility only: hiding never changes stored waypoints or catches, and
// the Cast Guide target stays drawn. Remembered on the phone.

import { useSyncExternalStore } from "react";

export type FishLayers = { depth: boolean; waypoints: boolean; catches: boolean;
  /** Not a layer: point out a saved spot when you come near it. */
  nearby: boolean };

const LS = "bc_fish_layers";
const DEFAULTS: FishLayers = { depth: true, waypoints: true, catches: true, nearby: true };

function load(): FishLayers {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || "null");
    if (v && typeof v === "object") {
      return {
        depth: v.depth !== false,
        waypoints: v.waypoints !== false,
        catches: v.catches !== false,
        nearby: v.nearby !== false,
      };
    }
  } catch {
    /* optional */
  }
  return { ...DEFAULTS };
}

let state: FishLayers = load();
const listeners = new Set<() => void>();

export function getFishLayers(): FishLayers {
  return state;
}

export function setFishLayer(k: keyof FishLayers, on: boolean) {
  if (state[k] === on) return;
  state = { ...state, [k]: on };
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

export function useFishLayers(): FishLayers {
  return useSyncExternalStore(subscribe, getFishLayers, getFishLayers);
}
