// src/components/waypoints/waypoint-layers.ts
//
// Waypoints and the Cast Guide overlay on the Mapbox map:
//   - waypoint dots (colour by category) + name labels; the target is larger
//   - target line (you -> target) and the casting-range ring around you
// Drawn on top of everything else. Never throws: if the style is reloading,
// the caller redraws on "style.load".

import type mapboxgl from "mapbox-gl";
import type { Waypoint } from "@/lib/waypoints";
import { circleRing, type LatLng } from "@/lib/geo";

const SRC_WP = "waypoints";
const SRC_GUIDE = "cast-guide";
const L_DOT = "waypoints-dot";
const L_TARGET = "waypoints-target";
const L_LABEL = "waypoints-label";
const L_RING = "cast-guide-ring";
const L_LINE = "cast-guide-line";
const SRC_SIM = "sim-position";
const L_SIM = "sim-position-dot";
export const SIM_COLOR = "#a78bfa";

export const CATEGORY_COLOR: Record<string, string> = {
  dock: "#4fb3ff", laydown: "#c08457", brush: "#7bd88f", grass: "#3ecf8e", rock: "#b8c2cc", other: "#f5d76e",
};

function wpData(list: Waypoint[], targetId: string | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: list.map((w) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [w.lng, w.lat] },
      properties: { id: w.id, name: w.name, color: CATEGORY_COLOR[w.category] || CATEGORY_COLOR.other, target: w.id === targetId },
    })),
  };
}

function guideData(from: LatLng | null, target: Waypoint | null, rangeM: number): GeoJSON.FeatureCollection {
  if (!from || !target) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [
      { type: "Feature", geometry: { type: "LineString", coordinates: circleRing(from, rangeM) }, properties: { kind: "ring" } },
      { type: "Feature", geometry: { type: "LineString", coordinates: [[from.lng, from.lat], [target.lng, target.lat]] }, properties: { kind: "line" } },
    ],
  };
}

export function drawWaypoints(map: mapboxgl.Map, list: Waypoint[], targetId: string | null) {
  try {
    const src = map.getSource(SRC_WP) as mapboxgl.GeoJSONSource | undefined;
    if (src) {
      src.setData(wpData(list, targetId));
      return;
    }
    map.addSource(SRC_WP, { type: "geojson", data: wpData(list, targetId) });
    map.addLayer({ id: L_TARGET, type: "circle", source: SRC_WP, filter: ["get", "target"],
      paint: { "circle-radius": 15, "circle-color": "rgba(255,176,32,0.18)", "circle-stroke-color": "#ffb020", "circle-stroke-width": 2.5 } });
    map.addLayer({ id: L_DOT, type: "circle", source: SRC_WP,
      paint: {
        "circle-radius": ["case", ["get", "target"], 8, 6.5],
        "circle-color": ["get", "color"],
        "circle-stroke-color": "#0b0f16", "circle-stroke-width": 2,
      } });
    try {
      map.addLayer({ id: L_LABEL, type: "symbol", source: SRC_WP, minzoom: 13,
        layout: { "text-field": ["get", "name"], "text-size": 12, "text-offset": [0, 1.3], "text-anchor": "top", "text-optional": true },
        paint: { "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.85)", "text-halo-width": 1.4 } });
    } catch {
      /* style without glyphs (offline chart): dots only */
    }
  } catch {
    /* style not ready: style.load redraws */
  }
}

export function drawGuide(map: mapboxgl.Map, from: LatLng | null, target: Waypoint | null, rangeM: number) {
  try {
    const data = guideData(from, target, rangeM);
    const src = map.getSource(SRC_GUIDE) as mapboxgl.GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      return;
    }
    map.addSource(SRC_GUIDE, { type: "geojson", data });
    const below = map.getLayer(L_TARGET) ? L_TARGET : undefined;   // under the dots
    map.addLayer({ id: L_RING, type: "line", source: SRC_GUIDE, filter: ["==", ["get", "kind"], "ring"],
      paint: { "line-color": "rgba(255,255,255,0.75)", "line-width": 1.5, "line-dasharray": [2, 2] } }, below);
    map.addLayer({ id: L_LINE, type: "line", source: SRC_GUIDE, filter: ["==", ["get", "kind"], "line"],
      layout: { "line-cap": "round" },
      paint: { "line-color": "#ffb020", "line-width": 3 } }, below);
  } catch {
    /* style not ready */
  }
}

/** "Set my position" test marker (purple boat dot); null removes it. */
export function drawSim(map: mapboxgl.Map, pos: LatLng | null) {
  try {
    const data: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: pos ? [{ type: "Feature", geometry: { type: "Point", coordinates: [pos.lng, pos.lat] }, properties: {} }] : [],
    };
    const src = map.getSource(SRC_SIM) as mapboxgl.GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      return;
    }
    map.addSource(SRC_SIM, { type: "geojson", data });
    map.addLayer({ id: L_SIM, type: "circle", source: SRC_SIM,
      paint: { "circle-radius": 8, "circle-color": SIM_COLOR, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
  } catch {
    /* style not ready */
  }
}

export function removeWaypointLayers(map: mapboxgl.Map) {
  try {
    for (const id of [L_SIM, L_LABEL, L_DOT, L_TARGET, L_LINE, L_RING]) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_SIM, SRC_WP, SRC_GUIDE]) if (map.getSource(id)) map.removeSource(id);
  } catch {
    /* style reloading */
  }
}

/** Waypoint id under a tap (with a finger-sized margin), or null. */
export function waypointAt(map: mapboxgl.Map | null, point: { x: number; y: number }): string | null {
  if (!map) return null;
  try {
    if (!map.getLayer(L_DOT)) return null;
    const pad = 14;
    const hits = map.queryRenderedFeatures([[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]], { layers: [L_DOT] });
    return (hits[0]?.properties?.id as string) || null;
  } catch {
    return null;
  }
}
