// src/lib/alerts.ts
//
// The one line that tells you what just happened (Jan 1 2027, ChatGPT boards 24a–j; Kevin: the pill in
// the corner "doesn't fit the theme"). It sits under the drawer's handle and never moves the drawer.
//   - one message at a time, the most important first; the same thing twice is one message
//   - a failure stays until it's retried or discarded; anything it covered waits 6 seconds, then is dropped
//   - everything else leaves by itself after 4 seconds, but not while you're touching it
// Questions that need an answer are drawer screens, never alerts.

import { useSyncExternalStore } from "react";

export type AlertKind = "failed" | "blocked" | "local" | "record" | "saved" | "note";
export type AppAlert = {
  /** What it's about: a later message with the same id takes its place. */
  id: string;
  kind: AlertKind;
  title: string;
  sub?: string;
  photo?: string | null;
  lure?: { id: string; color?: string | null } | null;
  /** The catch the row opens (its client id, which survives syncing). */
  catchRef?: string;
  /** Failures: try the same thing again, and look at what wasn't saved. */
  retry?: () => void;
  open?: () => void;
};
export type Raised = AppAlert & { n: number; at: number };
export type AlertState = { failed: Raised[]; now: Raised | null; next: Raised | null };
export const QUIET: AlertState = { failed: [], now: null, next: null };

export const HOLD_MS = 4000;
export const WAIT_MS = 6000;
const RANK: Record<AlertKind, number> = { failed: 0, blocked: 1, local: 2, record: 3, saved: 4, note: 5 };

/** What's on screen. A failure outranks everything. */
export const shownAlert = (s: AlertState): Raised | null => s.failed[s.failed.length - 1] ?? s.now;

export function raised(s: AlertState, a: Raised): AlertState {
  if (a.kind === "failed") return { ...s, failed: [...s.failed.filter((f) => f.id !== a.id), a] };
  const now = s.now && a.at - s.now.at <= WAIT_MS + HOLD_MS ? s.now : null;      // one nobody saw doesn't hold up the next
  if (!now || now.id === a.id || RANK[a.kind] <= RANK[now.kind]) return { ...s, now: a, next: s.next?.id === a.id ? null : s.next };
  return { ...s, next: a };                                                       // the latest one waits its turn
}
/** It worked, or was let go: the failure goes, and what it covered shows if it's still news. */
export function resolved(s: AlertState, id: string, t: number): AlertState {
  return fresh({ ...s, failed: s.failed.filter((f) => f.id !== id) }, t);
}
/** The message on screen has had its time. */
export function finished(s: AlertState, n: number, t: number): AlertState {
  if (s.now?.n !== n) return s;
  return fresh({ ...s, now: s.next ? (t - s.next.at <= WAIT_MS ? { ...s.next, at: t } : null) : null, next: null }, t);
}
/** Drops what has waited too long (behind a failure, or with no screen to show it). */
export function fresh(s: AlertState, t: number): AlertState {
  const ok = (r: Raised | null) => (r && t - r.at <= WAIT_MS ? r : null);
  return { ...s, now: ok(s.now), next: ok(s.next) };
}

// ---------------------------------------------------------------- the store
let state = QUIET;
let count = 0;
let hosts: { id: number; floor: boolean }[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (s: AlertState) => { if (s !== state) { state = s; emit(); } };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const raiseAlert = (a: AppAlert) => set(raised(state, { ...a, n: ++count, at: Date.now() }));
export const resolveAlert = (id: string) => { if (state.failed.some((f) => f.id === id)) set(resolved(state, id, Date.now())); };
export const finishAlert = (n: number) => set(finished(state, n, Date.now()));
export const clearAlerts = () => set(QUIET);
export const useAlert = () => useSyncExternalStore(subscribe, () => shownAlert(state), () => null);

/** Each place that can show alerts registers; only the topmost one does, so nothing shows twice.
 *  A floor host is the fallback for screens with no drawer. */
export function addAlertHost(floor = false): { id: number; remove: () => void } {
  const id = ++count;
  if (!hosts.length) state = fresh(state, Date.now());
  hosts = [...hosts, { id, floor }];
  emit();
  return { id, remove: () => { hosts = hosts.filter((h) => h.id !== id); emit(); } };
}
export const hasAlertHost = () => hosts.length > 0;
const topHost = () => { const h = hosts.filter((x) => !x.floor); return (h[h.length - 1] ?? hosts[hosts.length - 1])?.id ?? 0; };
export const useTopAlertHost = () => useSyncExternalStore(subscribe, topHost, () => 0);
