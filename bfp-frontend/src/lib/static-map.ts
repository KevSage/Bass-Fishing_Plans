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


/** A trip's route (each recorded segment, never joined) and numbered catch pins on satellite
 *  imagery. Pins only when there's no route. Null when there's nothing to place or no token. */
export function routeMapUrl(o: { segments?: { lat: number; lng: number }[][]; pins?: { lat: number; lng: number; n: number }[]; size?: string }): string | null {
  if (!TOKEN) return null;
  const segs = (o.segments || []).filter((s) => s.length >= 2);
  const pins = o.pins || [];
  if (!segs.length && !pins.length) return null;
  const build = (step: number) => {
    const parts: string[] = [];
    for (const s of segs) {
      const pts = s.filter((_, i) => i % step === 0 || i === s.length - 1).map((p) => [p.lng, p.lat]);
      parts.push(`path-4+39bfff-0.95(${encodeURIComponent(encodePolyline(pts))})`);
    }
    if (segs.length) {
      const a = segs[0][0], b = segs[segs.length - 1][segs[segs.length - 1].length - 1];
      parts.push(`pin-s+4ade80(${a.lng.toFixed(5)},${a.lat.toFixed(5)})`, `pin-s+ffffff(${b.lng.toFixed(5)},${b.lat.toFixed(5)})`);
    }
    for (const p of pins.slice(0, 40)) parts.push(`pin-s-${Math.min(99, p.n)}+39bfff(${p.lng.toFixed(5)},${p.lat.toFixed(5)})`);
    return `https://api.mapbox.com/styles/v1/${SATELLITE}/static/${parts.join(",")}/auto/${o.size || "700x420@2x"}?padding=40&attribution=false&logo=false&access_token=${TOKEN}`;
  };
  let step = 1, url = build(step);
  while (url.length > 7800 && step < 64) { step *= 2; url = build(step); }
  return url;
}
