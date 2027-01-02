// src/features/fish/fish-ui.ts
//
// What Fish mode's one drawer is showing (Jan 1 2027, ChatGPT Fish and Waters boards 01–13):
//   tab      the dock's root: Now · Spots · Catches · Tools (Camera is an action)
//   sheet    a detail opened over the root: plan, trip, end, band, check, map style, bag rules
//   frames   everything rendered into the drawer (FishSheetFrame). The last detail shows, else the
//            root; there is never a second sheet on top of the first.
// Opening anything here never touches the session, GPS, the Cast Guide target, the depth band or
// the map framing.

import { useSyncExternalStore } from "react";
import type { Detent } from "@/lib/sheet-snap";

export type FishTab = "now" | "spots" | "catches" | "tools";
export type FishSheet = null | "plan" | "trip" | "end" | "band" | "check" | "style" | "bag";

export type Frame = {
  id: number;
  close: () => void;
  root: boolean;          // a dock tab's own content
  stop: Detent;           // where it opens
  sticky: boolean;        // needs an answer: a pull down doesn't dismiss it
  tab: FishTab | null;    // the dock tab it belongs to, when that isn't the current one
};

type Ui = {
  tab: FishTab;
  sheet: FishSheet;
  rest: Record<FishTab, Detent>;             // each root's stop, remembered for the session
  frames: Frame[];
  frameHost: HTMLElement | null;             // where FishSheetFrame renders while the drawer is up
  guideHost: HTMLElement | null;             // the Cast Guide's place at the top of the drawer
  mapBottom: number | null;                  // y where the drawer starts in Now: the map's visible bottom
  closedNonce: number;                       // bump = the dock closed every detail
};

let ui: Ui = {
  tab: "now", sheet: null, rest: { now: "middle", spots: "middle", catches: "middle", tools: "expanded" },
  frames: [], frameHost: null, guideHost: null, mapBottom: null, closedNonce: 0,
};
const listeners = new Set<() => void>();
const set = (p: Partial<Ui>) => {
  if ((Object.keys(p) as (keyof Ui)[]).every((k) => ui[k] === p[k])) return;
  ui = { ...ui, ...p };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export const getFishUi = () => ui;
export const useFishUi = () => useSyncExternalStore(subscribe, getFishUi, getFishUi);

export const setFishSheet = (sheet: FishSheet) => set({ sheet });
export const getFishSheet = () => ui.sheet;
export const useFishSheet = (): FishSheet => useSyncExternalStore(subscribe, getFishSheet, getFishSheet);
export const useFrameHost = () => useSyncExternalStore(subscribe, () => ui.frameHost, () => null);

/** The frame on screen: the newest detail, else the tab's own content. Null = Now. */
export function topFrame(frames: Frame[] = ui.frames): Frame | null {
  const details = frames.filter((f) => !f.root);
  return details[details.length - 1] ?? frames[frames.length - 1] ?? null;
}

export function setRest(tab: FishTab, d: Detent) {
  if (ui.rest[tab] !== d) set({ rest: { ...ui.rest, [tab]: d } });
}

/** Go to a dock tab: closes any open detail. On Now already, it lowers or raises the drawer. */
export function setFishTab(tab: FishTab) {
  const detail = ui.frames.some((f) => !f.root);
  if (tab === ui.tab && !detail) {
    if (tab === "now") setRest("now", ui.rest.now === "collapsed" ? "middle" : "collapsed");
    return;
  }
  for (const f of ui.frames.filter((x) => !x.root && !x.sticky)) f.close();
  set({ tab, sheet: null, closedNonce: ui.closedNonce + 1 });
}

let nextId = 1;
export const newFrameId = () => nextId++;
export function putFrame(f: Frame) {
  const at = ui.frames.findIndex((x) => x.id === f.id);
  set({ frames: at < 0 ? [...ui.frames, f] : ui.frames.map((x) => (x.id === f.id ? f : x)) });
}
export const dropFrame = (id: number) => { if (ui.frames.some((f) => f.id === id)) set({ frames: ui.frames.filter((f) => f.id !== id) }); };
export const setHosts = (h: Partial<Pick<Ui, "frameHost" | "guideHost">>) => set(h);
export const setMapBottom = (mapBottom: number | null) => set({ mapBottom });
/** A new trip or preview starts on Now, at the middle. */
export const resetFishUi = () => set({ tab: "now", sheet: null, rest: { now: "middle", spots: "middle", catches: "middle", tools: "expanded" } });
