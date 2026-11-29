// src/components/depth/depth-layers.ts
//
// Depth shading + contour layers on the Mapbox map, shared by planning mode
// (DepthPanel) and Finder sessions (FinderOverlay). Inserted below the first
// symbol layer so map labels stay on top. Never throws: if the style is
// reloading, the caller redraws on "style.load".

import type mapboxgl from "mapbox-gl";
import type { DepthModel } from "@/lib/depth-maps";

const SRC_IMG = "depth-shade";
const SRC_LINES = "depth-lines";

function firstSymbolLayer(map: mapboxgl.Map): string | undefined {
  return map.getStyle()?.layers?.find((l) => l.type === "symbol")?.id;
}

export function removeDepthLayers(map: mapboxgl.Map) {
  try {
    for (const id of [`${SRC_LINES}-major`, `${SRC_LINES}-minor`, SRC_IMG]) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_LINES, SRC_IMG]) if (map.getSource(id)) map.removeSource(id);
  } catch {
    /* style reloading */
  }
}

export function drawDepthLayers(map: mapboxgl.Map, model: DepthModel) {
  const url = model.renderImage();
  const coords = model.lake.corners as [[number, number], [number, number], [number, number], [number, number]];
  const lines = model.contours(model.lake.personal ? 2 : 5);   // small personal charts: 2 ft lines
  try {
    const img = map.getSource(SRC_IMG) as mapboxgl.ImageSource | undefined;
    if (img) {
      img.updateImage({ url, coordinates: coords });
      (map.getSource(SRC_LINES) as mapboxgl.GeoJSONSource).setData(lines);
      return;
    }
    const before = firstSymbolLayer(map);
    map.addSource(SRC_IMG, { type: "image", url, coordinates: coords });
    map.addLayer({ id: SRC_IMG, type: "raster", source: SRC_IMG,
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0 } }, before);
    map.addSource(SRC_LINES, { type: "geojson", data: lines });
    map.addLayer({ id: `${SRC_LINES}-minor`, type: "line", source: SRC_LINES, filter: ["!", ["get", "major"]],
      paint: { "line-color": "rgba(255,255,255,0.55)", "line-width": 0.6 } }, before);
    map.addLayer({ id: `${SRC_LINES}-major`, type: "line", source: SRC_LINES, filter: ["get", "major"],
      paint: { "line-color": "rgba(255,255,255,0.85)", "line-width": 1.5 } }, before);
  } catch {
    /* style not ready: style.load redraws */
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
