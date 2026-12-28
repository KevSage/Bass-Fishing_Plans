// src/lib/map-selection.ts
/**
 * What water a map selection is, as a My Waters record (Clarity 2.0 Explore map).
 * Order: one of the angler's saved waters → a catalog lake → the official USGS
 * water under the tap → nothing (an unnamed spot can't be saved; Lake Builder
 * names it). Never guesses a different lake by name alone when far away.
 */

import type { Water } from "@/lib/my-waters";

export type Selection = {
  name: string | null;
  lat: number;
  lng: number;
  city?: string | null;
  state?: string | null;
  favoriteId?: string | null;         // the map's saved-lake id when a saved lake is open
};

export type CatalogLake = {
  name: string; state?: string; city?: string; latitude: number; longitude: number;
  acres?: number; bbox?: [number, number, number, number]; catalog_id?: string;
};

export type Official = { usgsId: string; name: string | null; acres: number | null; bbox: [number, number, number, number] };

const NEAR_DEG = 0.05;   // ~5 km: a catalog name match must also be nearby

export function selectionToWater(sel: Selection, saved: Water[], catalog: CatalogLake[], official: Official | null): Water | null {
  if (sel.favoriteId) {
    const s = saved.find((w) => w.lake_id === sel.favoriteId);
    if (s) return s;
  }
  const name = (sel.name || "").trim().toLowerCase();
  if (name) {
    const c = catalog.find((l) => l.name.trim().toLowerCase() === name &&
      Math.abs(l.latitude - sel.lat) < NEAR_DEG && Math.abs(l.longitude - sel.lng) < NEAR_DEG);
    if (c) {
      const hit = saved.find((w) => w.lake_type === "known" && w.lake_id === c.name);
      return hit || {
        lake_type: "known", lake_id: c.name, lake_key: c.catalog_id ? `cat:${c.catalog_id}` : null, name: c.name,
        city: c.city ?? null, state: c.state ?? null, lat: c.latitude, lng: c.longitude, bbox: c.bbox ?? null,
        acres: c.acres ?? null, has_outline: !!c.bbox,
      };
    }
  }
  if (official) {
    const hit = saved.find((w) => w.lake_type === "usgs" && w.lake_id === official.usgsId);
    const [a, b, c, d] = official.bbox;
    return hit || {
      lake_type: "usgs", lake_id: official.usgsId, lake_key: `nhd:${official.usgsId}`,
      name: official.name || sel.name || "Unnamed water", city: sel.city ?? null, state: sel.state ?? null,
      lat: (b + d) / 2, lng: (a + c) / 2, bbox: official.bbox, acres: official.acres, has_outline: true,
    };
  }
  return null;
}
