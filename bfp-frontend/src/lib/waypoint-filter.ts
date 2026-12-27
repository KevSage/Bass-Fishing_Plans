// src/lib/waypoint-filter.ts
//
// Which waypoint types are shown (list + map dots). Stored as the HIDDEN
// types, so a new type added later shows by default. Remembered on the phone.
// The Cast Guide target is always drawn, even if its type is hidden.

import { useSyncExternalStore } from "react";
import type { Category } from "./waypoints";

const LS = "bc_wp_hidden_types";

function load(): Category[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || "[]");
    return Array.isArray(v) ? (v.filter((x) => typeof x === "string") as Category[]) : [];
  } catch {
    return [];
  }
}

let hidden: Category[] = load();
const listeners = new Set<() => void>();

function save(next: Category[]) {
  hidden = next;
  try {
    localStorage.setItem(LS, JSON.stringify(hidden));
  } catch {
    /* optional */
  }
  listeners.forEach((l) => l());
}

export function getHiddenTypes(): Category[] {
  return hidden;
}

export function toggleType(c: Category) {
  save(hidden.includes(c) ? hidden.filter((x) => x !== c) : [...hidden, c]);
}

export function showAllTypes() {
  if (hidden.length) save([]);
}

/** Show only this type (long-press / "Only" shortcut). */
export function onlyType(c: Category, all: readonly Category[]) {
  save(all.filter((x) => x !== c));
}

export function isShown<T extends { category: Category }>(w: T, hiddenTypes: Category[] = hidden): boolean {
  return !hiddenTypes.includes(w.category);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useHiddenTypes(): Category[] {
  return useSyncExternalStore(subscribe, getHiddenTypes, getHiddenTypes);
}
