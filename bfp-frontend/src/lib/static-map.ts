// src/lib/static-map.ts
/**
 * Mapbox Static Images for Lake Home heroes: real satellite imagery framed on
 * the water, optionally with its verified shoreline drawn on top (encoded
 * polyline overlay). No invented outline: if there's no geometry, none is drawn.
 */

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
export const SATELLITE = "mapbox/satellite-v9";

/** Google encoded polyline (precision 5) for [lng, lat] points. */
export function encodePolyline(points: [number, number][] | number[][]): string {
  let out = "", plat = 0, plng = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    let s = "";
    while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
    return s + String.fromCharCode(n + 63);
  };
  for (const p of points) {
    const lat = Math.round(p[1] * 1e5), lng = Math.round(p[0] * 1e5);
    out += enc(lat - plat) + enc(lng - plng);
    plat = lat; plng = lng;
  }
  return out;
}

export type HeroOpts = {
  bbox?: number[] | null;
  lat?: number | null;
  lng?: number | null;
  outline?: number[][] | null;     // [[lng, lat], ...]
  style?: string;
  size?: string;                   // e.g. "640x400@2x"
  padding?: string;                // Mapbox padding: "all" or "top,right,bottom,left"
};

export function heroImageUrl(o: HeroOpts): string | null {
  if (!TOKEN) return null;
  const style = o.style || SATELLITE;
  const size = o.size || "640x400@2x";
  let overlay = "";
  if (o.outline && o.outline.length >= 3) {
    const line = encodeURIComponent(encodePolyline([...o.outline, o.outline[0]]));
    // soft glow underneath, crisp line on top
    overlay = `path-10+38bdf8-0.22(${line}),path-2.5+7dd3fc-1(${line})/`;
  }
  let where: string;
  if (overlay) where = "auto";
  else if (o.bbox && o.bbox.length === 4) where = `[${o.bbox.map((n) => Number(n).toFixed(5)).join(",")}]`;
  else if (o.lat != null && o.lng != null) where = `${o.lng},${o.lat},13,0`;
  else return null;
  const padding = o.padding || "28";
  return `https://api.mapbox.com/styles/v1/${style}/static/${overlay}${where}/${size}?padding=${padding}&attribution=false&logo=false&access_token=${TOKEN}`;
}
