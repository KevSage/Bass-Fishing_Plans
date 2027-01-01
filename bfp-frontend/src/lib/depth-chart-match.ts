// src/lib/depth-chart-match.ts
//
// Which depth chart belongs to a water (pure, tested). Boxes of neighbouring lakes overlap, and a
// pond can sit inside a big lake's box, so "the boxes touch" is not enough: a wrong match would put
// one lake's depths under another lake's name.
//   1. the same official (GNIS) id; two different ids never match
//   2. your own scan: its middle is inside the water's box (a scan often covers one cove)
//   3. a survey: the two boxes are mostly the same area
//   4. no box known: the same name, with the water's point inside the chart
// Charts arrive with the angler's own first, and the first match wins.

import type { DepthLake } from "@/lib/depth-maps";
import type { Water } from "@/lib/my-waters";

type Box = [number, number, number, number];   // w, s, e, n
export const MIN_OVERLAP = 0.5;                // shared area / combined area

const gnisOf = (w: Pick<Water, "lake_key">) => (w.lake_key?.startsWith("gnis:") ? w.lake_key.slice(5) : null);
const inBox = (lng: number, lat: number, b: Box) => lng >= b[0] && lng <= b[2] && lat >= b[1] && lat <= b[3];
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);

export function overlap(a: Box, b: Box): number {
  const both = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
  const all = area(a) + area(b) - both;
  return all > 0 ? both / all : 0;
}

function waterBox(w: Water): Box | null {
  const b = w.bbox;
  if (b && b.length === 4 && b.every(Number.isFinite)) return b as Box;
  const o = w.outline;
  if (!o || o.length < 3) return null;
  const lng = o.map((p) => p[0]), lat = o.map((p) => p[1]);
  return [Math.min(...lng), Math.min(...lat), Math.max(...lng), Math.max(...lat)];
}

export function chartForWater(charts: DepthLake[], w: Water): DepthLake | null {
  const id = gnisOf(w);
  const box = waterBox(w);
  return charts.find((c) => {
    if (id && c.gnis_id) return id === c.gnis_id;
    if (box) {
      return c.personal
        ? inBox((c.bbox[0] + c.bbox[2]) / 2, (c.bbox[1] + c.bbox[3]) / 2, box)
        : overlap(c.bbox, box) >= MIN_OVERLAP;
    }
    return w.lat != null && w.lng != null && inBox(w.lng, w.lat, c.bbox) &&
      c.name.trim().toLowerCase() === w.name.trim().toLowerCase();
  }) || null;
}
