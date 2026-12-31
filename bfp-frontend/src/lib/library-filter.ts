// src/lib/library-filter.ts
//
// The Library's lure filters (Dec 30 2026 redesign, ChatGPT screen 02). Within a group any
// selected value matches (OR); across groups every group must match (AND); then the search
// text. Approach: Finesse or Power, both or neither = either.

import type { LureData } from "@/data/lures";

export type LureFilters = {
  season: string[];
  clarity: string[];
  approach: ("Finesse" | "Power")[];
  conditions: string[];
  cover: string[];
};

export const NO_FILTERS: LureFilters = { season: [], clarity: [], approach: [], conditions: [], cover: [] };

export type FilterGroup = keyof LureFilters;

export const filterCount = (f: LureFilters) =>
  f.season.length + f.clarity.length + f.approach.length + f.conditions.length + f.cover.length;

/** Selected values in display order, for the removable chips under the search bar. */
export const activeChips = (f: LureFilters): { group: FilterGroup; value: string }[] =>
  (["season", "clarity", "approach", "conditions", "cover"] as const).flatMap((g) => (f[g] as string[]).map((value) => ({ group: g, value })));

export const toggle = (f: LureFilters, group: FilterGroup, value: string): LureFilters => {
  const cur = f[group] as string[];
  return { ...f, [group]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] };
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function matchesSearch(l: LureData, q: string): boolean {
  const query = norm(q);
  if (!query) return true;
  const hay = norm([l.display_name, l.primary_category, l.tagline, ...l.canonical_presentation].join(" "));
  return query.split(" ").every((w) => hay.includes(w));
}

export function matchesFilters(l: LureData, f: LureFilters): boolean {
  const any = (sel: string[], has: string[]) => sel.length === 0 || sel.some((v) => has.includes(v));
  if (!any(f.season, l.season_affinity)) return false;
  if (!any(f.clarity, l.water_clarity)) return false;
  if (!any(f.conditions, l.conditions)) return false;
  if (!any(f.cover, l.cover_type)) return false;
  if (f.approach.length === 1 && (f.approach[0] === "Finesse") !== l.finesse) return false;
  return true;
}

export const filterLures = (lures: LureData[], f: LureFilters, q: string) =>
  lures.filter((l) => matchesFilters(l, f) && matchesSearch(l, q));

/** How the Library names a lure's family on its card ("Soft Plastic" → "Soft plastic"). */
export const categoryLabel = (c: string) => (c === "Hardbait" ? "Hard bait" : c.charAt(0).toUpperCase() + c.slice(1).toLowerCase());
