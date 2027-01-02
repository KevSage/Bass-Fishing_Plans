// src/lib/spot-draft.ts
//
// A spot the phone couldn't keep (board 24e): what you typed stays here until Retry works or you
// discard it, whatever screen you go to. One at a time, and never written twice.

import { useSyncExternalStore } from "react";
import { onAccountChange } from "@/lib/account-scope";
import { raiseAlert, resolveAlert } from "@/lib/alerts";
import { createWaypoint, updateWaypoint, type NewWaypoint, type Waypoint } from "@/lib/waypoints";

/** id: the spot being changed; null: a new one. */
export type SpotDraft = { id: string | null; w: Partial<NewWaypoint> };
type S = { draft: SpotDraft | null; openN: number };
let s: S = { draft: null, openN: 0 };
let busy = false;
const listeners = new Set<() => void>();
const set = (n: S) => { s = n; listeners.forEach((l) => l()); };
export const useSpotDraft = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => s, () => s);

const ALERT = "spot";
/** The saved spot, or null: it failed (the draft and the alert are up) or another save is still going. */
export async function keepSpot(d: SpotDraft): Promise<Waypoint | { id: string } | null> {
  if (busy) return null;
  // One is still waiting: that one first, so neither is lost
  if (s.draft && d !== s.draft) { set({ ...s, openN: s.openN + 1 }); return null; }
  busy = true;
  try {
    const made = d.id ? (await updateWaypoint(d.id, d.w), { id: d.id }) : await createWaypoint(d.w as NewWaypoint);
    if (s.draft) set({ ...s, draft: null });
    resolveAlert(ALERT);
    return made;
  } catch {
    set({ draft: d, openN: s.openN + 1 });
    raiseAlert({ id: ALERT, kind: "failed", title: "Couldn't save spot", retry: () => void retrySpot(), open: () => set({ ...s, openN: s.openN + 1 }) });
    return null;
  } finally { busy = false; }
}
export async function retrySpot() {
  if (s.draft && (await keepSpot(s.draft))) raiseAlert({ id: "spot-saved", kind: "note", title: "Spot saved" });
}
/** Typing in the draft's sheet: Retry saves what's there now. */
export function editSpotDraft(w: Partial<NewWaypoint>) { if (s.draft) s.draft.w = { ...s.draft.w, ...w }; }
export function discardSpot() { set({ ...s, draft: null }); resolveAlert(ALERT); }
onAccountChange(() => discardSpot());
