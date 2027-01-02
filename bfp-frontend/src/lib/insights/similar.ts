// src/lib/insights/similar.ts
//
// Similar days and the one-day check (Dec 31 2026, ChatGPT recap boards 07–16, 20).
//
// Similar days matches individual catches by lake, the app's season at catch time, and the sky
// recorded for the catch (historical weather, or what the angler entered), plus optional air and
// wind bands. A catch missing a value is excluded only for an active field, and counted. Outings
// are the server's trips when known (a catch's trip id), else the lake and calendar day.
//
// The one-day check names the outing that contributed the most to a highlighted group. Excluding
// it removes that outing's catches from the view by its id (never by calendar date); everything
// is then recomputed, including the pattern thresholds.

import type { CatchEntry } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";
import { skyOf } from "./engine";
import { seasonOf } from "./journey";

const lakeOf = (e: CatchEntry) => (e.lakeKey || e.lakeName || "").trim().toLowerCase();
export const dayOuting = (e: CatchEntry) => `day:${lakeOf(e)}:${localDateKey(e.caughtAt)}`;

export type OutingOf = (e: CatchEntry) => string;

export type SimilarInput = {
  lake: string | null; lakeName: string; season: string; sky: string[] | "any" | null;
  air?: [number, number] | null; wind?: [number, number] | null;
};

export type SimilarResult = {
  lakeCatches: CatchEntry[];          // every catch on this lake
  inSeason: CatchEntry[];
  matches: CatchEntry[];
  skyCounts: Record<string, number>;  // within season
  missingSky: number;                 // within season, when a sky is required
  missingAir: number; missingWind: number;
  manual: number; historical: number; // among matches: sky entered by the angler vs historical weather
  outings: number;
};

export function onLake(e: CatchEntry, lake: string | null, lakeName: string): boolean {
  const k = lakeOf(e);
  if (lake && k === lake.trim().toLowerCase()) return true;
  return !!lakeName && (e.lakeName || "").trim().toLowerCase() === lakeName.trim().toLowerCase();
}

export function similarDays(entries: CatchEntry[], q: SimilarInput, outingOf: OutingOf = dayOuting): SimilarResult {
  const lakeCatches = entries.filter((e) => onLake(e, q.lake, q.lakeName));
  const inSeason = lakeCatches.filter((e) => seasonOf(localDateKey(e.caughtAt)).name === q.season);
  const skyCounts: Record<string, number> = {};
  let missingSky = 0, missingAir = 0, missingWind = 0;
  for (const e of inSeason) { const s = skyOf(e.skyCondition); if (s) skyCounts[s] = (skyCounts[s] || 0) + 1; }
  const needSky = Array.isArray(q.sky) && q.sky.length > 0;
  const matches = inSeason.filter((e) => {
    if (needSky) {
      const s = skyOf(e.skyCondition);
      if (!s) { missingSky++; return false; }
      if (!(q.sky as string[]).includes(s)) return false;
    }
    if (q.air) {
      if (e.temp == null || !Number.isFinite(Number(e.temp))) { missingAir++; return false; }
      if (Number(e.temp) < q.air[0] || Number(e.temp) > q.air[1]) return false;
    }
    if (q.wind) {
      if (e.windSpeed == null || !Number.isFinite(Number(e.windSpeed))) { missingWind++; return false; }
      if (Number(e.windSpeed) < q.wind[0] || Number(e.windSpeed) > q.wind[1]) return false;
    }
    return true;
  });
  const manual = matches.filter((e) => e.weatherSource === "manual").length;
  return {
    lakeCatches, inSeason, matches, skyCounts, missingSky, missingAir, missingWind,
    manual, historical: matches.length - manual, outings: new Set(matches.map(outingOf)).size,
  };
}

/** Same season and sky on other lakes, grouped by lake (offered only when the angler asks). */
export function otherLakes(entries: CatchEntry[], q: SimilarInput, outingOf: OutingOf = dayOuting) {
  const m = new Map<string, { name: string; key: string; catches: CatchEntry[] }>();
  for (const e of entries) {
    if (onLake(e, q.lake, q.lakeName)) continue;
    const k = lakeOf(e);
    if (!k) continue;
    const g = m.get(k) || { name: e.lakeName || "Unknown water", key: k, catches: [] };
    g.catches.push(e);
    m.set(k, g);
  }
  return [...m.values()]
    .map((g) => ({ ...g, result: similarDays(g.catches, { ...q, lake: g.key, lakeName: g.name }, outingOf) }))
    .filter((g) => g.result.matches.length > 0)
    .sort((a, b) => b.result.matches.length - a.result.matches.length);
}

export type Busiest = { key: string; count: number; of: number; catches: CatchEntry[]; tie: boolean; /** Other outings with the same count. */ ties: number };

/** The outing that contributed the most catches to a group (null for a group from a single catch). */
export function busiestOuting(group: CatchEntry[], outingOf: OutingOf = dayOuting): Busiest | null {
  if (group.length < 2) return null;
  const m = new Map<string, CatchEntry[]>();
  for (const e of group) { const k = outingOf(e); m.set(k, [...(m.get(k) || []), e]); }
  const sorted = [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const [key, catches] = sorted[0];
  if (catches.length < 2) return null;
  const ties = sorted.filter((x) => x[1].length === catches.length).length - 1;
  return { key, count: catches.length, of: group.length, catches, tie: ties > 0, ties };
}

/** Drop the excluded outings from a view. */
export function withoutOutings(entries: CatchEntry[], excluded: Set<string>, outingOf: OutingOf = dayOuting): CatchEntry[] {
  return excluded.size ? entries.filter((e) => !excluded.has(outingOf(e))) : entries;
}
