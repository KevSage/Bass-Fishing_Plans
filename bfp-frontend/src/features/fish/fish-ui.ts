// src/features/fish/fish-ui.ts
//
// Which Fish mode sheet is open (Dec 31 2026, ChatGPT Fish boards). The dock, the top bar, the
// panel and Map tools open each other's sheets, so the choice lives in one tiny store. Opening a
// sheet never touches the session, GPS, the Cast Guide target, the depth band or the map framing.

import { useSyncExternalStore } from "react";

export type FishSheet = null | "plan" | "tools" | "trip" | "end" | "band" | "check" | "goto";

let sheet: FishSheet = null;
const listeners = new Set<() => void>();

export function setFishSheet(s: FishSheet) {
  if (s === sheet) return;
  sheet = s;
  listeners.forEach((l) => l());
}
export const getFishSheet = () => sheet;
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export function useFishSheet(): FishSheet {
  return useSyncExternalStore(subscribe, getFishSheet, getFishSheet);
}
