// src/lib/explore-selection.ts
/**
 * What a tap on the Explore map means (Clarity 2.0 map-first Explore).
 *
 * Order, strongest evidence first:
 *   1. one of the angler's saved waters whose outline holds the point
 *   2. a catalog lake whose traced outline holds the point
 *   3. the official USGS water under the point (async, see officialToWater)
 *   4. nothing recognized: the caller offers Lake Builder
 * Names alone never decide (the old map matched "includes" on the tile's label).
 *
 * Every selection carries a token; an answer for an older tap is dropped.
 */

import type { Water } from "@/lib/my-waters";
import type { OfficialWater } from "@/lib/official-water";

export type Pt = { lat: number; lng: number };

export type CatalogLake = {
  name: string; state?: string; city?: string; latitude: number; longitude: number;
  acres?: number; bbox?: [number, number, number, number];
  anchors?: Pt[]; catalog_id?: string;
};

export function pointInRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat &&
        p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat + Number.EPSILON) + a.lng) {
      inside = !inside;
    }
  }
  return inside;
}

/** My Waters outlines are [[lng, lat], ...]. */
export const outlineRing = (outline: number[][] | null | undefined): Pt[] =>
  (outline || []).filter((c) => c.length >= 2).map(([lng, lat]) => ({ lat, lng }));

function inBox(p: Pt, b?: number[] | null, pad = 0): boolean {
  if (!b || b.length !== 4) return true;          // no box: let the ring decide
  return p.lng >= b[0] - pad && p.lng <= b[2] + pad && p.lat >= b[1] - pad && p.lat <= b[3] + pad;
}

const catalogKey = (l: CatalogLake) => (l.catalog_id ? `cat:${l.catalog_id}` : null);

/** The saved water that is this catalog lake, if any. */
function savedFor(saved: Water[], key: string | null, name: string): Water | undefined {
  return saved.find((w) => (key && w.lake_key === key) || (w.lake_type === "known" && w.lake_id === name));
}

export function catalogToWater(l: CatalogLake, saved: Water[]): Water {
  const key = catalogKey(l);
  return savedFor(saved, key, l.name) || {
    lake_type: "known", lake_id: l.name, lake_key: key, name: l.name,
    city: l.city ?? null, state: l.state ?? null, lat: l.latitude, lng: l.longitude,
    bbox: l.bbox ?? null, acres: l.acres ?? null, has_outline: !!(l.anchors && l.anchors.length >= 3),
    outline: l.anchors && l.anchors.length >= 3 ? l.anchors.map((a) => [a.lng, a.lat]) : null,
  };
}

/** Steps 1–2: answered on the device, no network. */
export function resolveTapLocal(p: Pt, saved: Water[], catalog: CatalogLake[]): Water | null {
  for (const w of saved) {
    const ring = outlineRing(w.outline);
    if (ring.length >= 3 && inBox(p, w.bbox, 0.002) && pointInRing(p, ring)) return w;
  }
  let best: CatalogLake | null = null;
  for (const l of catalog) {
    if (!l.anchors || l.anchors.length < 3 || !inBox(p, l.bbox, 0.002)) continue;
    if (pointInRing(p, l.anchors) && (!best || (l.acres ?? Infinity) < (best.acres ?? Infinity))) best = l;  // innermost
  }
  return best ? catalogToWater(best, saved) : null;
}

/** Step 3: the official water, as a saved water when the angler saved it. */
export function officialToWater(o: OfficialWater, saved: Water[], place?: { city?: string | null; state?: string | null }): Water {
  const hit = saved.find((w) => w.lake_type === "usgs" && w.lake_id === o.usgsId);
  if (hit) return hit;
  const [a, b, c, d] = o.bbox;
  const step = Math.max(1, Math.ceil(o.anchors.length / 400));
  return {
    lake_type: "usgs", lake_id: o.usgsId, lake_key: `nhd:${o.usgsId}`,
    name: o.name || "Unnamed water", city: place?.city ?? null, state: place?.state ?? null,
    lat: (b + d) / 2, lng: (a + c) / 2, bbox: o.bbox, acres: o.acres, has_outline: true,
    outline: o.anchors.filter((_, i) => i % step === 0).map((q) => [q.lng, q.lat]),
  };
}

/** Selection tokens: only the newest tap may write the sheet. */
export function tokens() {
  let n = 0;
  return {
    next: () => ++n,
    current: (t: number) => t === n,
  };
}
