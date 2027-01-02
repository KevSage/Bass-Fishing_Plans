// src/components/depth/depth-layers.ts
//
// Depth shading + contour layers on the Mapbox map, shared by planning mode
// (DepthPanel) and Finder sessions (FinderOverlay). Inserted below the first
// symbol layer so map labels stay on top. Never throws: if the style is
// reloading, the caller redraws on "style.load".
//
// With the depth band on, the shading steps back, the band is filled as a shape
// and two lines mark its shallow and deep edges (DepthModel.bandFill, bandLines).

import type mapboxgl from "mapbox-gl";
import { addLit } from "@/lib/map-lit";
import { BAND_COLOR, type DepthModel } from "@/lib/depth-maps";
import type { DepthBand } from "@/lib/depth-band";

const SRC_IMG = "depth-shade";
const SRC_LINES = "depth-lines";
const SRC_BAND = "depth-band";
const SRC_FILL = "depth-band-fill";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function firstSymbolLayer(map: mapboxgl.Map): string | undefined {
  return map.getStyle()?.layers?.find((l) => l.type === "symbol")?.id;
}

export function removeDepthLayers(map: mapboxgl.Map) {
  try {
    for (const id of [`${SRC_BAND}-line`, `${SRC_BAND}-casing`, `${SRC_LINES}-major`, `${SRC_LINES}-minor`, SRC_FILL, SRC_IMG]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    for (const id of [SRC_BAND, SRC_LINES, SRC_FILL, SRC_IMG]) if (map.getSource(id)) map.removeSource(id);
  } catch {
    /* style reloading */
  }
}

/** bandOnly: just the depth band, without the shading and contours (Fish mode's separate switches). */
export function drawDepthLayers(map: mapboxgl.Map, model: DepthModel, band?: DepthBand | null, bandOnly = false) {
  const b = band?.on ? band : null;
  const url = model.renderImage(b, bandOnly);
  const coords = model.lake.corners as [[number, number], [number, number], [number, number], [number, number]];
  const lines = bandOnly ? EMPTY : model.contours(model.lake.personal ? 2 : 5);   // small personal charts: 2 ft lines
  const edges = b ? model.bandLines(b.minFt, b.maxFt) : EMPTY;
  const fill = b ? model.bandFill(b.minFt, b.maxFt) : EMPTY;
  try {
    const img = map.getSource(SRC_IMG) as mapboxgl.ImageSource | undefined;
    if (img) {
      img.updateImage({ url, coordinates: coords });
      (map.getSource(SRC_LINES) as mapboxgl.GeoJSONSource).setData(lines);
      (map.getSource(SRC_FILL) as mapboxgl.GeoJSONSource | undefined)?.setData(fill);
      (map.getSource(SRC_BAND) as mapboxgl.GeoJSONSource | undefined)?.setData(edges);
      setContourDim(map, !!b);
      return;
    }
    const before = firstSymbolLayer(map);
    map.addSource(SRC_IMG, { type: "image", url, coordinates: coords });
    addLit(map, { id: SRC_IMG, type: "raster", source: SRC_IMG,
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0 } }, before);
    map.addSource(SRC_FILL, { type: "geojson", data: fill });
    addLit(map, { id: SRC_FILL, type: "fill", source: SRC_FILL,
      paint: { "fill-color": `rgb(${BAND_COLOR.join(",")})`, "fill-opacity": 0.85, "fill-antialias": false } }, before);
    map.addSource(SRC_LINES, { type: "geojson", data: lines });
    addLit(map, { id: `${SRC_LINES}-minor`, type: "line", source: SRC_LINES, filter: ["!", ["get", "major"]],
      paint: { "line-color": "rgba(255,255,255,0.55)", "line-width": 0.6 } }, before);
    addLit(map, { id: `${SRC_LINES}-major`, type: "line", source: SRC_LINES, filter: ["get", "major"],
      paint: { "line-color": "rgba(255,255,255,0.85)", "line-width": 1.5 } }, before);
    map.addSource(SRC_BAND, { type: "geojson", data: edges });
    addLit(map, { id: `${SRC_BAND}-casing`, type: "line", source: SRC_BAND,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "rgba(10,14,21,0.75)", "line-width": ["interpolate", ["linear"], ["zoom"], 13, 2.2, 16, 3.2, 18, 6] } }, before);
    addLit(map, { id: `${SRC_BAND}-line`, type: "line", source: SRC_BAND,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["match", ["get", "edge"], "deep", "#ff7a1a", "#ffd166"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.2, 16, 1.8, 18, 3.5],
      } }, before);
    setContourDim(map, !!b);
  } catch {
    /* style not ready: style.load redraws */
  }
}

/** Lines fade out as the whole lake comes into view, where 5 ft lines would merge into white; the
 *  shading carries it there. With the band on they step back so the band edges read first. */
function setContourDim(map: mapboxgl.Map, dim: boolean) {
  try {
    map.setPaintProperty(`${SRC_LINES}-minor`, "line-opacity", ["interpolate", ["linear"], ["zoom"], 12.5, 0, 14, dim ? 0.35 : 1]);
    map.setPaintProperty(`${SRC_LINES}-major`, "line-opacity", ["interpolate", ["linear"], ["zoom"], 11.5, 0.12, 14, dim ? 0.5 : 1]);
  } catch {
    /* style reloading */
  }
}

/** True when depth layers are currently on the map (someone else drew them). */
export function hasDepthLayers(map: mapboxgl.Map): boolean {
  try {
    return !!map.getSource(SRC_IMG);
  } catch {
    return false;
  }
}
