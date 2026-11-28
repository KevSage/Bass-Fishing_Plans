// src/lib/official-water.ts
//
// Official USGS (NHD) waterbody outlines via GET /lakes/usgs-waterbody.
// Public-domain data, no user data sent beyond the tapped point.
// Used by: Lake Builder "Use official outline" and map tap-to-focus.
//
// Never throws: any failure returns null and callers keep their existing
// behavior (drawn pins, catalog matching), so no functionality depends on it.

import { getApiBaseUrl } from "@/lib/platform";

export type LatLng = { lat: number; lng: number };

export type OfficialWater = {
  usgsId: string;
  name: string | null;
  acres: number | null;
  normalPoolFt: number | null;
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  anchors: LatLng[]; // shoreline, same format as drawn pins
  islands: LatLng[][];
  /** All NHD pieces (big reservoirs are split): [piece][ring][point] */
  pieces?: LatLng[][][];
};

// Small in-memory cache: a tap inside a lake we already fetched is instant.
const cache: OfficialWater[] = [];
const MAX_CACHE = 30;

function pointInRing(p: LatLng, ring: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat &&
        p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) {
      inside = !inside;
    }
  }
  return inside;
}

export async function fetchOfficialWater(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<OfficialWater | null> {
  const hit = cache.find((w) => pointInRing({ lat, lng }, w.anchors));
  if (hit) return hit;

  const base = getApiBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(
      `${base}/lakes/usgs-waterbody?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`,
      { signal },
    );
    if (!res.ok) return null;
    const d = await res.json();
    if (!d?.found || !Array.isArray(d.anchors) || d.anchors.length < 3) return null;
    const w: OfficialWater = {
      usgsId: String(d.usgs_id),
      name: d.name || null,
      acres: typeof d.area_acres === "number" ? Math.round(d.area_acres) : null,
      normalPoolFt: typeof d.normal_pool_ft === "number" ? d.normal_pool_ft : null,
      bbox: d.bbox,
      anchors: d.anchors,
      islands: Array.isArray(d.islands) ? d.islands : [],
    };
    cache.unshift(w);
    if (cache.length > MAX_CACHE) cache.pop();
    return w;
  } catch {
    return null; // offline, aborted, or USGS slow: callers keep existing behavior
  }
}

/** A lake from the water index (search result) with its full shoreline. */
export async function fetchOfficialWaterById(gnisId: string, signal?: AbortSignal): Promise<OfficialWater | null> {
  const base = getApiBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/lakes/water/${encodeURIComponent(gnisId)}`, { signal });
    if (!res.ok) return null;
    const d = await res.json();
    if (!Array.isArray(d.anchors) || d.anchors.length < 3) return null;
    const w: OfficialWater = {
      usgsId: String(d.gnis_id),
      name: d.name || null,
      acres: typeof d.acres === "number" ? Math.round(d.acres) : null,
      normalPoolFt: typeof d.normal_pool_ft === "number" ? d.normal_pool_ft : null,
      bbox: d.bbox,
      anchors: d.anchors,
      islands: [],
      pieces: Array.isArray(d.pieces) ? d.pieces : undefined,
    };
    cache.unshift(w);
    if (cache.length > MAX_CACHE) cache.pop();
    return w;
  } catch {
    return null;
  }
}

/** GeoJSON (shoreline + island holes; every piece of split reservoirs) for highlighting. */
export function officialWaterGeoJSON(
  w: OfficialWater,
): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  const ring = (pts: LatLng[]) => {
    const c = pts.map((p) => [p.lng, p.lat]);
    if (c.length && (c[0][0] !== c[c.length - 1][0] || c[0][1] !== c[c.length - 1][1])) c.push(c[0]);
    return c;
  };
  const properties = { usgs_id: w.usgsId, name: w.name };
  if (w.pieces && w.pieces.length) {
    return {
      type: "Feature",
      properties,
      // fill-rule even-odd isn't available, so put the largest ring first per piece (outer)
      geometry: {
        type: "MultiPolygon",
        coordinates: w.pieces.map((rings) =>
          [...rings].sort((a, b) => b.length - a.length).map(ring),
        ),
      },
    };
  }
  return {
    type: "Feature",
    properties,
    geometry: { type: "Polygon", coordinates: [ring(w.anchors), ...w.islands.map(ring)] },
  };
}
