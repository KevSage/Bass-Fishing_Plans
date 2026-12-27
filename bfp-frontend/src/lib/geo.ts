// src/lib/geo.ts
//
// Distance and direction between two points for Cast Guide. Pure functions,
// no network. Straight-line distance over the earth (not a safe route).

export type LatLng = { lat: number; lng: number };

const R = 6371008.8;               // mean earth radius, m
const M_PER_YD = 0.9144;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function metersToYards(m: number): number {
  return m / M_PER_YD;
}

export function yardsToMeters(yd: number): number {
  return yd * M_PER_YD;
}

/** Initial true bearing from a to b, 0–360 (0 = true north, clockwise). */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

const POINTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

/** 16-point compass name for a bearing ("NE"). */
export function compassPoint(bearing: number): string {
  return POINTS[Math.round((((bearing % 360) + 360) % 360) / 22.5) % 16];
}

/** Point `meters` away from `from` on true bearing `bearing` (for range rings). */
export function destination(from: LatLng, bearing: number, meters: number): LatLng {
  const d = meters / R;
  const t = rad(bearing);
  const la1 = rad(from.lat);
  const lo1 = rad(from.lng);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(t));
  const lo2 = lo1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: deg(la2), lng: ((deg(lo2) + 540) % 360) - 180 };
}

/** Closed ring of points approximating a circle (GeoJSON order: [lng, lat]). */
export function circleRing(center: LatLng, meters: number, steps = 64): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const p = destination(center, (i * 360) / steps, meters);
    ring.push([p.lng, p.lat]);
  }
  return ring;
}

/** "42 yd" / "0.3 mi" — yards up to 880 yd (half a mile), miles beyond. */
export function formatDistance(m: number): string {
  const yd = metersToYards(m);
  if (yd < 880) return `${Math.round(yd)} yd`;
  const mi = m / 1609.344;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}
