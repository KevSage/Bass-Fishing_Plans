// src/features/fish/fish-view.ts
/**
 * Fish Mode (Clarity 2.0), the pure parts: the session's water as a My Waters entry (for
 * the plan builder), this lake's plans in the order the Plan sheet offers them, the
 * bounds "Fit lake" frames, and the timer text. Tested.
 */

import type { Water } from "@/lib/my-waters";
import type { LatLng, SessionIdentity } from "@/lib/session/session-service";
import { ownDate, type PlanRow } from "@/features/plans/plan-list";

/** The water the session is on, as the plan builder needs it. Null for water with no name. */
export function sessionWater(identity: SessionIdentity | null, at: LatLng | null): Water | null {
  if (!identity || identity.lakeType === "unidentified" || !identity.lakeName) return null;
  return {
    lake_type: identity.lakeType,
    lake_id: identity.lakeId || identity.lakeName,
    lake_key: null,
    name: identity.lakeName,
    lat: at?.lat ?? null,
    lng: at?.lng ?? null,
  };
}

const norm = (s: string | null | undefined) => (s || "").trim().toLowerCase();

const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** This lake's plans: today's first (earliest window first; a morning plan stays "today"
 *  after its window ends), then upcoming (soonest first), then previous (newest first).
 *  Other lakes' plans are left out. */
export function sessionPlans(rows: PlanRow[], lakeName: string | null | undefined, now = new Date()): PlanRow[] {
  if (!norm(lakeName)) return [];
  const today = localDay(now);
  const dayOf = (r: PlanRow) => (r.planned_start ? ownDate(r.planned_start) : localDay(new Date(r.generation_date)));
  const at = (r: PlanRow) => new Date(r.planned_start || r.generation_date).getTime();
  const mine = rows.filter((r) => norm(r.lake_name) === norm(lakeName));
  const t = mine.filter((r) => dayOf(r) === today).sort((a, b) => at(a) - at(b));
  const up = mine.filter((r) => dayOf(r) > today).sort((a, b) => at(a) - at(b));
  const prev = mine.filter((r) => dayOf(r) < today).sort((a, b) => at(b) - at(a));
  return [...t, ...up, ...prev];
}

/** The plan the sheet opens on: the one opened earlier in this session if it's still
 *  there, else the first of this lake's plans. */
export function defaultPlan(rows: PlanRow[], rememberedId: string | null): PlanRow | null {
  return rows.find((r) => r.id === rememberedId) || rows[0] || null;
}

export type Bounds = [[number, number], [number, number]];

function boundsOf(points: { lat: number; lng: number }[]): Bounds | null {
  const ok = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!ok.length) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of ok) {
    w = Math.min(w, p.lng); e = Math.max(e, p.lng);
    s = Math.min(s, p.lat); n = Math.max(n, p.lat);
  }
  return [[w, s], [e, n]];
}

/** What Fit lake frames: the lake's shoreline, else its depth chart, else where you've
 *  been this session (with you in it). Null when there's nothing real to frame. */
export function fitBounds(x: {
  outline?: LatLng[][] | null; chartBbox?: number[] | null; trail?: LatLng[]; fix?: LatLng | null;
}): Bounds | null {
  const ring = (x.outline || []).flat();
  if (ring.length >= 3) return boundsOf(ring);
  const b = x.chartBbox;
  if (b && b.length === 4 && b.every(Number.isFinite)) return [[b[0], b[1]], [b[2], b[3]]];
  const pts = [...(x.trail || []), ...(x.fix ? [x.fix] : [])];
  if (pts.length >= 2) {
    const t = boundsOf(pts)!;
    // Too small to frame (sat in one spot): leave it to Locate
    if (Math.abs(t[1][0] - t[0][0]) < 0.0005 && Math.abs(t[1][1] - t[0][1]) < 0.0005) return null;
    return t;
  }
  return null;
}

/** "1h 41m" / "12m" / "45s" fishing time. */
export function fishingTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${s}s`;
}
