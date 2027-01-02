// src/lib/map-lit.ts
//
// The Clarity map style is lit for night, and Mapbox dims every layer drawn on it to match: our
// depth map, band, spots and guide line came out dark on the water (found Jan 1 2027). A layer
// added here glows at its own colours instead. Styles without lights ignore it.

import type mapboxgl from "mapbox-gl";

export function addLit(map: mapboxgl.Map, layer: mapboxgl.LayerSpecification, before?: string) {
  const glow = layer.type === "symbol" ? { "icon-emissive-strength": 1, "text-emissive-strength": 1 } : { [`${layer.type}-emissive-strength`]: 1 };
  map.addLayer({ ...layer, paint: { ...(layer as { paint?: object }).paint, ...glow } } as mapboxgl.LayerSpecification, before);
}
