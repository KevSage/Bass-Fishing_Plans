// src/lib/lake-home-api.ts
/**
 * Lake Home data (GET /mobile-auth/lake-home): conditions, activity outlook and
 * Quick Picks for one water. Cached per account + water + access for 10 minutes
 * (the server's weather cache window), so swiping back and forth doesn't refetch.
 * Answers are keyed: a late answer for one lake can never land on another.
 */

import { useEffect, useState } from "react";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";

export type Activity = {
  version: string;
  score: number;
  label: "Defensive" | "Selective" | "Opportunistic" | "Active" | "Aggressive";
  summary: string;
  meaning: string;
  basis: string;
  factors?: { factor: string; effect: "up" | "down" | "cap" }[];
  factors_locked?: boolean;
};

export type QuickPick = {
  lure: string; lure_id: string; family: string; kind: string; why: string; reasons: string[];
  colors: string[]; depth_ft?: [number, number] | null; score: number;
  /** One plain sentence from today's conditions (no targets: the Lake Home has no structure data). */
  summary?: string;
  /** Short retrieve cue for today's water temperature. */
  retrieve?: string | null;
};

export type LakeHomeData = {
  lake_key: string | null;
  access: "boat" | "bank";
  as_of: string;
  weather: Record<string, any>;
  activity: Activity;
  picks: QuickPick[];
  conditions: Record<string, any>;
  /** Next 48 hours (Pro). Free accounts get hourly_locked instead; the server omits the data.
   *  rain_mm/snow_mm are amounts over the hour; pop is only a chance. */
  hourly?: { time: string; temp: number; description: string; wind: number; pop: number; t?: number; feels?: number;
    gust?: number | null; deg?: number | null; rain_mm?: number | null; snow_mm?: number | null; pressure_mb?: number | null;
    clouds?: number | null; icon?: string }[];
  /** 7-day outlook (Pro). Day 0 has no activity: today's comes from the live outlook. */
  daily?: { date: string; low: number; high: number; pop: number; description: string; icon: string; wind: number;
    sunrise?: string | null; sunset?: string | null;
    activity?: { label: string; score: number; summary: string; basis: string } }[];
  /** Recent readings from the measured gauge, oldest first (Pro, measured water only). */
  water_trend?: { at: string; water_temp_f: number }[];
  hourly_locked?: boolean;
};

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; data: LakeHomeData }>();
const inflight = new Map<string, Promise<LakeHomeData>>();

export const lakeHomeKey = (lakeKey: string, access: string, account = getAccount()) => `${account}|${lakeKey}|${access}`;

export function cached(key: string, now = Date.now()): LakeHomeData | null {
  const hit = cache.get(key);
  return hit && now - hit.at < TTL_MS ? hit.data : null;
}

export async function fetchLakeHome(lakeKey: string, name: string, lat: number, lng: number, access = "boat"): Promise<LakeHomeData> {
  const key = lakeHomeKey(lakeKey, access);
  const hit = cached(key);
  if (hit) return hit;
  const running = inflight.get(key);
  if (running) return running;
  const a = getAccount();
  const email = a && !a.startsWith("id:") ? `&email=${encodeURIComponent(a)}` : "";
  const p = fetch(`${getApiBaseUrl()}/mobile-auth/lake-home?lat=${lat}&lon=${lng}&access=${access}` +
    `&lake_key=${encodeURIComponent(lakeKey)}&lake_name=${encodeURIComponent(name)}${email}`)
    .then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = (await r.json()) as LakeHomeData;
      cache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Lake Home data for one water; `data` always belongs to `lakeKey` (never a previous lake). */
export function useLakeHome(lakeKey: string | null, name: string, lat?: number | null, lng?: number | null, enabled = true) {
  const [state, setState] = useState<{ key: string | null; data: LakeHomeData | null; error: boolean }>(
    { key: null, data: null, error: false });
  useEffect(() => {
    if (!enabled || !lakeKey || lat == null || lng == null) return;
    let live = true;
    const hit = cached(lakeHomeKey(lakeKey, "boat"));
    if (hit) { setState({ key: lakeKey, data: hit, error: false }); return; }
    fetchLakeHome(lakeKey, name, lat, lng)
      .then((d) => { if (live) setState({ key: lakeKey, data: d, error: false }); })
      .catch(() => { if (live) setState({ key: lakeKey, data: null, error: true }); });
    return () => { live = false; };
  }, [lakeKey, name, lat, lng, enabled]);
  const mine = state.key === lakeKey;
  // A water with no coordinates can't be looked up: report it as unavailable, never "loading" forever.
  const located = !!lakeKey && lat != null && lng != null;
  return { data: mine ? state.data : null, error: (mine && state.error) || (!!lakeKey && !located), loading: located && !mine };
}

export function __clearLakeHomeCache() {
  cache.clear();
  inflight.clear();
}
