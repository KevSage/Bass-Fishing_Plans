// src/hooks/useMapboxSearch.ts
import { useState, useCallback, useRef } from "react";
import { getApiBaseUrl } from "@/lib/platform";
import { getLakesSync } from "@/hooks/useLakes";
import type { LakeEntry } from "@/lib/lakes-cache";
import { getUserLakesSync } from "@/lib/user-lakes-store";

export type MapboxFeature = {
  id: string;
  place_name: string;
  text: string;
  center: [number, number];
  place_type: string[];
  properties: {
    mapbox_id?: string;
    tier?: number;
    acres?: number;
    /** Set for the user's own custom lakes */
    customLakeId?: string;
    /** Set for official USGS lakes from the water index */
    gnisId?: string;
    bbox?: [number, number, number, number];
    state?: string;
  };
};

// "lake jackson" == "Jackson Lake": compare names without generic words
const GENERIC = new Set(["lake", "lakes", "reservoir", "pond", "the", "of"]);
function coreName(s: string): string {
  const words = s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  const core = words.filter((w) => w && !GENERIC.has(w)).join(" ");
  return core || words.join(" ");
}
function nearKm(a: [number, number], b: [number, number]): number {
  const dLat = (b[1] - a[1]) * 111;
  const dLng = (b[0] - a[0]) * 111 * Math.cos((a[1] * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

/**
 * Official named lakes (USGS water index on the backend). Catalog lakes win
 * duplicates; this fills in every public lake the catalog doesn't have.
 */
async function searchWaterIndex(
  query: string,
  near?: { lat: number; lng: number } | null,
): Promise<MapboxFeature[]> {
  const base = getApiBaseUrl();
  if (!base) return [];
  try {
    const params = new URLSearchParams({ q: query, limit: "6" });
    if (near) {
      params.set("lat", near.lat.toFixed(3));
      params.set("lng", near.lng.toFixed(3));
    }
    const res = await fetch(`${base}/lakes/search?${params}`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map((r: any) => ({
      id: `usgs-${r.gnis_id}`,
      place_name: [r.name, r.county ? `${r.county} Co.` : null, r.state].filter(Boolean).join(", ") +
        (r.acres ? ` · ${Math.round(r.acres).toLocaleString()} ac` : ""),
      text: r.name,
      center: [r.lng, r.lat] as [number, number],
      place_type: ["poi"],
      properties: { gnisId: r.gnis_id, acres: r.acres, bbox: r.bbox, state: r.state },
    }));
  } catch {
    return []; // offline: catalog + your lakes still work
  }
}

type Lake = LakeEntry;

const MAPBOX_ACCESS_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const MAPBOX_API = "https://api.mapbox.com/geocoding/v5/mapbox.places";

/**
 * Exact substring match - the target must contain the exact query sequence
 */
function exactSubstringMatch(query: string, target: string): boolean {
  return target.toLowerCase().includes(query.toLowerCase());
}

/**
 * Search local lakes database
 */
function searchLakesDatabase(query: string): MapboxFeature[] {
  const results: Array<Lake & { score: number }> = [];
  const lakes = getLakesSync();

  for (const lake of lakes) {
    const searchText = `${lake.name} ${lake.city || ""} ${lake.state}`;

    if (exactSubstringMatch(query, searchText)) {
      // Calculate relevance score
      let score = 0;

      // Exact name match gets highest score
      if (lake.name.toLowerCase() === query.toLowerCase()) {
        score += 1000;
      }
      // Name starts with query
      else if (lake.name.toLowerCase().startsWith(query.toLowerCase())) {
        score += 500;
      }
      // Name contains query
      else if (lake.name.toLowerCase().includes(query.toLowerCase())) {
        score += 100;
      }

      // Tier bonus (tier 1 = major lakes)
      score += (4 - lake.tier) * 50;

      // Size bonus (larger = more important)
      if (lake.acres) {
        score += Math.min(lake.acres / 1000, 50);
      }

      results.push({ ...lake, score });
    }
  }

  // Sort by score
  results.sort((a, b) => b.score - a.score);

  // Convert to MapboxFeature format
  return results.slice(0, 6).map((lake, i) => ({
    id: `lake-${i}`,
    place_name: `${lake.name}, ${lake.city ? lake.city + ", " : ""}${
      lake.state
    }`,
    text: lake.name,
    center: [lake.longitude, lake.latitude],
    place_type: ["poi"],
    properties: {
      tier: lake.tier,
      acres: lake.acres,
    },
  }));
}

/**
 * Search the signed-in user's custom lakes ("My lakes"). Ranked above the
 * catalog: if you named it, it's almost certainly what you're looking for.
 */
function searchUserLakes(query: string): MapboxFeature[] {
  const q = query.toLowerCase();
  return getUserLakesSync()
    .filter((l) => exactSubstringMatch(query, `${l.name} ${l.city || ""} ${l.state || ""}`))
    .map((l) => {
      const name = l.name.toLowerCase();
      const score = name === q ? 3 : name.startsWith(q) ? 2 : 1;
      return { l, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ l }) => ({
      id: `user-lake-${l.id}`,
      place_name: [l.name, l.city, l.state].filter(Boolean).join(", ") + " · My lake",
      text: l.name,
      center: [l.lng, l.lat] as [number, number],
      place_type: ["poi"],
      properties: { customLakeId: l.id },
    }));
}

export function useMapboxSearch(options?: {
  lakesOnly?: boolean;
  near?: { lat: number; lng: number } | null;
}) {
  const [results, setResults] = useState<MapboxFeature[]>([]);
  const seqRef = useRef(0); // ignore results from superseded keystrokes
  const nearRef = useRef(options?.near ?? null);
  nearRef.current = options?.near ?? null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lakesOnly = options?.lakesOnly ?? false;

  const search = useCallback(async (query: string) => {
    if (!query.trim() || query.length < 2) {
      setResults([]);
      return;
    }

    setLoading(true);
    setError(null);
    const seq = ++seqRef.current;

    try {
      // The user's own lakes first, then the catalog (skip catalog duplicates by name)
      const userResults = searchUserLakes(query);
      const userNames = new Set(userResults.map((r) => r.text.toLowerCase()));
      const catalogResults = searchLakesDatabase(query)
        .filter((r) => !userNames.has(r.text.toLowerCase()))
        .slice(0, 4);

      // Official USGS lakes, minus any already listed (same core name within 5 km)
      const listed = [...userResults, ...catalogResults];
      const usgsResults = (await searchWaterIndex(query, nearRef.current)).filter(
        (u) =>
          !listed.some(
            (l) => coreName(l.text) === coreName(u.text) && nearKm(l.center, u.center) < 5,
          ),
      );
      if (seq !== seqRef.current) return;

      const lakeResults = [...listed, ...usgsResults].slice(0, 7);

      // Also search Mapbox for cities/places (for navigation) - skip if lakesOnly
      let placeResults: MapboxFeature[] = [];

      if (!lakesOnly && MAPBOX_ACCESS_TOKEN) {
        const params = new URLSearchParams({
          access_token: MAPBOX_ACCESS_TOKEN,
          types: "place",
          limit: "3",
          country: "US",
          language: "en",
        });

        const url = `${MAPBOX_API}/${encodeURIComponent(query)}.json?${params}`;
        const response = await fetch(url);
        if (seq !== seqRef.current) return;

        if (response.ok) {
          const data = await response.json();
          placeResults = data.features || [];
        }
      }

      // Combine: lakes first (up to 6), then cities (up to 2) if not lakesOnly
      const combined = lakesOnly
        ? lakeResults.slice(0, 8)
        : [...lakeResults, ...placeResults.slice(0, 2)].slice(0, 9);

      setResults(combined);
    } catch (err) {
      console.error("Search error:", err);
      setError(err instanceof Error ? err.message : "Search failed");
      setResults([]);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [lakesOnly]);

  const clear = useCallback(() => {
    setResults([]);
    setError(null);
  }, []);

  return { results, loading, error, search, clear };
}
