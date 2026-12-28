// src/lib/discovery-view.ts
/**
 * Pure helpers for Discovery / Replay screens: time labels, units, depth
 * colours, track segments (never joined across gaps or GPS jumps), and the
 * fixed playback clock (recorded seconds, independent of frame rate).
 */

import type { SurveyRow } from "@/lib/sonar-api";

export const M_TO_FT = 3.28084;
export const SEG_GAP_S = 3;
export const SEG_JUMP_M = 6;

export const ft = (m: number | null | undefined) => (m == null ? null : m * M_TO_FT);
export const fmtFt = (m: number | null | undefined, digits = 1) =>
  m == null ? "—" : `${(m * M_TO_FT).toFixed(digits)} ft`;
export const fmtTemp = (c: number | null | undefined) => (c == null ? "—" : `${(c * 9 / 5 + 32).toFixed(1)}°F`);

export function elapsed(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Lake-local clock for a second of the scan, e.g. "11:57:17 AM". */
export function lakeTime(t0Utc: string | null, sec: number, zone: string | null, withZone = false): string {
  if (!t0Utc) return elapsed(sec);
  const d = new Date(new Date(t0Utc).getTime() + sec * 1000);
  try {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit",
      timeZone: zone || undefined, ...(withZone ? { timeZoneName: "short" } : {}) });
  } catch {
    return d.toLocaleTimeString("en-US");
  }
}

export function lakeDate(t0Utc: string | null, zone: string | null): string {
  if (!t0Utc) return "";
  try {
    return new Date(t0Utc).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric",
      timeZone: zone || undefined });
  } catch {
    return "";
  }
}

/** Shallow teal → blue → violet, like the prototype legend. */
export function depthColor(m: number, maxM: number): string {
  const t = Math.max(0, Math.min(1, maxM > 0 ? m / maxM : 0));
  const stops: [number, [number, number, number]][] = [[0, [94, 234, 212]], [0.5, [59, 130, 246]], [1, [167, 139, 250]]];
  const i = t <= 0.5 ? 0 : 1;
  const [a, ca] = stops[i];
  const [b, cb] = stops[i + 1];
  const u = (t - a) / (b - a);
  const c = ca.map((v, k) => Math.round(v + (cb[k] - v) * u));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const R = 6371000;
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * R;
}

export type TrackPoint = { sec: number; lat: number; lng: number; depth: number };

/** Seconds with depth and a fix, split where the boat jumped or the data has a hole. */
export function trackSegments(rows: SurveyRow[], every = 1): TrackPoint[][] {
  const segs: TrackPoint[][] = [];
  let prev: TrackPoint | null = null;
  for (const r of rows) {
    if (r[1] == null || r[3] == null || r[4] == null) continue;
    const p = { sec: r[0], depth: r[1], lat: r[3], lng: r[4] };
    if (!prev || p.sec - prev.sec > SEG_GAP_S || metres(prev, p) > SEG_JUMP_M) segs.push([p]);
    else segs[segs.length - 1].push(p);
    prev = p;
  }
  if (every <= 1) return segs;
  return segs.map((s) => s.filter((_, i) => i % every === 0 || i === s.length - 1)).filter((s) => s.length > 1);
}

/** The recorded row for a second (exact), or null when that second has no data. */
export function rowAt(rows: SurveyRow[], sec: number): SurveyRow | null {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid][0] === sec) return rows[mid];
    if (rows[mid][0] < sec) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

/** The nearest second (within maxOffset) that has a GPS fix — for "jump to nearest valid fix". */
export function nearestFix(rows: SurveyRow[], sec: number, maxOffset = 30): SurveyRow | null {
  for (let d = 0; d <= maxOffset; d++) {
    for (const s of d ? [sec - d, sec + d] : [sec]) {
      const r = rowAt(rows, s);
      if (r && r[3] != null && r[4] != null) return r;
    }
  }
  return null;
}

export function windowRows(rows: SurveyRow[], from: number, to: number): SurveyRow[] {
  return rows.filter((r) => r[0] >= from && r[0] <= to);
}

/** Fixed playback clock: advances recorded seconds by wall time × rate, stops at `end`. */
export function advance(sec: number, wallMs: number, rate: number, end: number): number {
  return Math.min(end, sec + (wallMs / 1000) * rate);
}

export const RATES = [1, 4, 8, 16, 60];
export const nextRate = (r: number) => RATES[(RATES.indexOf(r) + 1) % RATES.length];
