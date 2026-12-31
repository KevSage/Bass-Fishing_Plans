// src/lib/insights/trips.ts
//
// Trips for Journal and recaps (Dec 31 2026, ChatGPT recap boards 01–06, 18). The server builds them:
// a Fish mode session is a trip (route, recorded time, distance); catches logged outside Fish are
// grouped by water with a gap of more than six hours starting a new trip (no route, no hours).

import { useEffect, useState } from "react";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";

export type TripCatch = {
  id: string; date: string; time?: string | null; lure?: string | null; color?: string | null; weight?: number | null;
  length?: number | null; species?: string | null; photo_url?: string | null; lat?: number | null; lng?: number | null;
  lake_name?: string | null;
};
export type TripSummary = {
  id: string; kind: "session" | "inferred"; session_id: string | null; lake_key: string | null; lake_name: string | null;
  date: string; start_local: string | null; first_catch_local: string | null; last_catch_local: string | null;
  recorded_s: number | null; elapsed_s: number | null; distance_m: number | null;
  catch_count: number; weighed_count: number; total_weight_lb: number | null;
  biggest: { catch_id: string; weight: number } | null; longest: { catch_id: string; length: number } | null;
  lures: { lure: string; catches: number }[]; species: Record<string, number>; cover_photo_url: string | null; catch_ids: string[];
};
export type PlanOpen = { plan_id: string; at_local: string | null; token: string | null; primary: string | null; pivot: string | null };
export type PlanClass = "primary" | "pivot" | "other" | "unknown" | "before" | "no_plan_snapshot";
export type TripDetail = TripSummary & {
  catches: TripCatch[]; segments: { lat: number; lng: number }[][]; pauses: number;
  conditions: Record<string, any>[]; plan_opens: PlanOpen[];
  plan_use: (Record<PlanClass, number> & { by_catch: Record<string, PlanClass> }) | null;
};

const q = (extra: Record<string, string> = {}) => {
  const email = getAccount();
  return new URLSearchParams({ ...(email && !email.startsWith("id:") ? { email } : {}), ...extra }).toString();
};

/** Every trip, newest first (pages through the server list). null while loading. */
export function useTrips(): { trips: TripSummary[] | null; error: boolean } {
  const [state, setState] = useState<{ trips: TripSummary[] | null; error: boolean }>({ trips: null, error: false });
  useEffect(() => {
    let live = true;
    (async () => {
      const all: TripSummary[] = [];
      let offset = 0;
      for (let page = 0; page < 20; page++) {
        const r = await fetch(`${getApiBaseUrl()}/mobile-auth/trips?${q({ limit: "200", offset: String(offset) })}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        all.push(...(d.trips || []));
        if (!d.has_more || d.next_offset == null) break;
        offset = d.next_offset;
      }
      if (live) setState({ trips: all, error: false });
    })().catch(() => { if (live) setState({ trips: [], error: true }); });
    return () => { live = false; };
  }, []);
  return state;
}

export async function fetchTrip(id: string): Promise<TripDetail | null> {
  const r = await fetch(`${getApiBaseUrl()}/mobile-auth/trips/${encodeURIComponent(id)}?${q()}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export type PlanComparisons = Record<PlanClass, number> & {
  trips: { id: string; date: string; lake_name: string | null; catch_count: number; counts: Record<PlanClass, number>; by_catch: Record<string, PlanClass> }[];
  trips_with_plan: number; zero_fish_trips: number;
};
export async function fetchPlanComparisons(lakeKey?: string | null): Promise<PlanComparisons> {
  const r = await fetch(`${getApiBaseUrl()}/mobile-auth/plan-comparisons?${q(lakeKey ? { lake_key: lakeKey } : {})}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** catch id -> trip id, for the one-day check and "View trip". */
export function tripOfCatch(trips: TripSummary[] | null): Map<string, TripSummary> {
  const m = new Map<string, TripSummary>();
  for (const t of trips || []) for (const id of t.catch_ids) m.set(id, t);
  return m;
}

export const clockText = (iso: string | null | undefined) => {
  const m = /T(\d{2}):(\d{2})/.exec(iso || "");
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}${m[2] === "00" ? "" : `:${m[2]}`} ${h < 12 ? "AM" : "PM"}`;
};
export const catchClock = (c: TripCatch) => {
  const m = /^(\d{2}):(\d{2})/.exec(c.time || "");
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
};
export const hm = (s: number | null | undefined) => {
  if (s == null) return null;
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} m` : `${m} m`;
};
