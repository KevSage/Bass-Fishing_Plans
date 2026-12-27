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
const SRC_HL = "wp-highlight";
const L_HL_PULSE = "wp-highlight-pulse";
const L_HL_LINE = "wp-highlight-line";
const L_HL_LABEL = "wp-highlight-label";
const L_HL_ME = "wp-highlight-me";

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

// ---- highlight: "you are here, it is there" after picking a waypoint in the list
let pulseFrame = 0;

function stopPulse() {
  if (pulseFrame) cancelAnimationFrame(pulseFrame);
  pulseFrame = 0;
}

/**
 * Highlight one waypoint: pulsing ring, dashed line from `from` (if known) and
 * a label at the middle of the line ("85 yd · NE"). null clears it.
 * The pulse runs ~3 cycles, then settles to a steady ring.
 */
export function drawHighlight(map: mapboxgl.Map, from: LatLng | null, w: Waypoint | null, label: string | null) {
  stopPulse();
  try {
    const features: GeoJSON.Feature[] = [];
    if (w) {
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: [w.lng, w.lat] }, properties: { kind: "pulse", color: CATEGORY_COLOR[w.category] || CATEGORY_COLOR.other } });
      if (from) {
        features.push({ type: "Feature", geometry: { type: "LineString", coordinates: [[from.lng, from.lat], [w.lng, w.lat]] }, properties: { kind: "line" } });
        features.push({ type: "Feature", geometry: { type: "Point", coordinates: [from.lng, from.lat] }, properties: { kind: "me" } });
        if (label) {
          features.push({ type: "Feature", geometry: { type: "Point", coordinates: [(from.lng + w.lng) / 2, (from.lat + w.lat) / 2] }, properties: { kind: "label", text: label } });
        }
      }
    }
    const data: GeoJSON.FeatureCollection = { type: "FeatureCollection", features };
    const src = map.getSource(SRC_HL) as mapboxgl.GeoJSONSource | undefined;
    if (src) src.setData(data);
    else {
      map.addSource(SRC_HL, { type: "geojson", data });
      const below = map.getLayer(L_TARGET) ? L_TARGET : undefined;
      map.addLayer({ id: L_HL_LINE, type: "line", source: SRC_HL, filter: ["==", ["get", "kind"], "line"],
        layout: { "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": 2.5, "line-dasharray": [1.5, 1.5], "line-opacity": 0.9 } }, below);
      map.addLayer({ id: L_HL_ME, type: "circle", source: SRC_HL, filter: ["==", ["get", "kind"], "me"],
        paint: { "circle-radius": 6, "circle-color": "#4f8dff", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } }, below);
      map.addLayer({ id: L_HL_PULSE, type: "circle", source: SRC_HL, filter: ["==", ["get", "kind"], "pulse"],
        paint: { "circle-radius": 14, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": ["get", "color"], "circle-stroke-width": 3, "circle-stroke-opacity": 0.9 } }, below);
      try {
        map.addLayer({ id: L_HL_LABEL, type: "symbol", source: SRC_HL, filter: ["==", ["get", "kind"], "label"],
          layout: { "text-field": ["get", "text"], "text-size": 13, "text-allow-overlap": true, "text-ignore-placement": true },
          paint: { "text-color": "#ffffff", "text-halo-color": "rgba(10,14,21,0.95)", "text-halo-width": 2.2 } });
      } catch {
        /* no glyphs offline: line + pulse only */
      }
    }
    if (!w || typeof requestAnimationFrame === "undefined") return;
    const t0 = performance.now();
    const CYCLE = 1300, CYCLES = 3;
    const step = (t: number) => {
      const e = t - t0;
      if (!map.getLayer(L_HL_PULSE)) return;
      if (e > CYCLE * CYCLES) {
        map.setPaintProperty(L_HL_PULSE, "circle-radius", 16);
        map.setPaintProperty(L_HL_PULSE, "circle-stroke-opacity", 0.9);
        pulseFrame = 0;
        return;
      }
      const k = (e % CYCLE) / CYCLE;                 // 0..1 per cycle
      map.setPaintProperty(L_HL_PULSE, "circle-radius", 12 + 30 * k);
      map.setPaintProperty(L_HL_PULSE, "circle-stroke-opacity", 0.95 * (1 - k));
      pulseFrame = requestAnimationFrame(step);
    };
    pulseFrame = requestAnimationFrame(step);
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
    stopPulse();
    for (const id of [L_HL_LABEL, L_HL_ME, L_HL_PULSE, L_HL_LINE, L_SIM, L_LABEL, L_DOT, L_TARGET, L_LINE, L_RING]) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_HL, SRC_SIM, SRC_WP, SRC_GUIDE]) if (map.getSource(id)) map.removeSource(id);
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
