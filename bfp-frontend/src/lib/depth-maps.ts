// src/lib/depth-maps.ts
//
// Depth maps for lakes with a real bathymetric survey (server: app/routes/depth.py).
//
// The server sends a grid of lake-BOTTOM elevations plus the lake's current
// level from its USGS gauge. Depth = level - bottom, so depths follow the
// water instead of being frozen at survey day.
//
// Offline: the lake list, each grid (IndexedDB) and the last lake level
// (localStorage) are cached, so the depth glance keeps working with no
// reception once a lake has been opened. Nothing here throws to callers.

import { contours as d3contours } from "d3-contour";
import { between } from "@/lib/band-shape";
import { getApiBaseUrl } from "@/lib/platform";

export type DepthLake = {
  id: string;
  gnis_id: string;
  name: string;
  grid_version: number;
  width: number;
  height: number;
  cell_m: number;
  elev_offset_m: number;
  elev_scale: number;
  corners: [number, number][]; // [lng, lat]: NW, NE, SE, SW
  bbox: [number, number, number, number];
  gauge_site: string;
  survey_level_ft: number;
  level_basis?: "full_pool";  // no gauge on this lake: depths are at full pool (survey_level_ft)
  survey: string;
  citation: string;
  accuracy_ft?: number;
  // Personal charts (private, from the user's own sonar; see personal_charts.py)
  personal?: boolean;
  level_mode?: "gauge" | "scan_day";
  has_confidence?: boolean;
  scan_date?: string;
  coverage?: { measured: number; near: number; far: number; lake: number } | null;
  model_version?: string;
};

/** Per-cell confidence for personal charts. */
export const CONF = { NONE: 0, ESTIMATED: 1, NEAR: 2, MEASURED: 3 } as const;
export function confidenceLabel(c: number | undefined): string | null {
  if (c === CONF.MEASURED) return "Measured on your scan";
  if (c === CONF.NEAR) return "Within 8 m of your scan (typically ±1 ft)";
  if (c === CONF.ESTIMATED) return "Estimated 8–20 m from your scan (±3–4 ft)";
  return null;
}

export type LakeLevel = {
  level_ft: number;          // gauge reading
  surface_ft?: number;       // water surface in the depth grid's datum (gauge + datum offset)
  observed_at: string | null;
  source: "usgs_gauge" | "survey" | "scan_day";
  stale: boolean;
};

/** The level's wording when it isn't a gauge reading or a scan. */
export const noGaugeText = (lake: DepthLake) =>
  lake.level_basis === "full_pool" ? "Depths at full pool · no level gauge here" : "Lake level unknown · using survey-day level";

/** Water-surface elevation to subtract the bottom from (datum-adjusted when the server provides it). */
export function surfaceFt(lv: LakeLevel): number {
  return typeof lv.surface_ft === "number" ? lv.surface_ft : lv.level_ft;
}

export type DepthReading = {
  depthFt: number;   // at the point
  lowFt: number;     // shallowest within the radius
  highFt: number;    // deepest within the radius
  radiusM: number;
  dropOff: boolean;  // range is wide: a single number would mislead
  confidence?: number; // personal charts: CONF class of the cell (undefined for surveys)
};

const M_TO_FT = 3.28084;
const LS_LAKES = "bc_depth_lakes";
const LS_LEVEL = (id: string) => `bc_depth_level_${id}`;

function lsGet<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function lsSet(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode / full: cache is optional */
  }
}

let lakesPromise: Promise<DepthLake[]> | null = null;

/** Lakes with a depth map (cached; falls back to the last list when offline). */
export function fetchDepthLakes(): Promise<DepthLake[]> {
  if (lakesPromise) return lakesPromise;
  lakesPromise = (async () => {
    const base = getApiBaseUrl();
    try {
      const res = await fetch(`${base}/depth/lakes`);
      if (!res.ok) throw new Error(String(res.status));
      const lakes = ((await res.json())?.lakes || []) as DepthLake[];
      const all = [...(await fetchPersonalCharts()), ...lakes];   // the user's own chart first
      lsSet(LS_LAKES, all);
      return all;
    } catch {
      lakesPromise = null; // retry next time
      return lsGet<DepthLake[]>(LS_LAKES) || [];
    }
  })();
  return lakesPromise;
}

/** The signed-in user's private charts ([] if signed out / offline). */
async function fetchPersonalCharts(): Promise<DepthLake[]> {
  try {
    let email = "";
    try {
      const { getAuth } = await import("@/lib/nativeAuthStorage");
      email = (await getAuth()).userEmail || "";
    } catch {
      /* web: Clerk token is attached by the interceptor */
    }
    const q = email ? `?email=${encodeURIComponent(email)}` : "";
    const res = await fetch(`${getApiBaseUrl()}/mobile-auth/depth/charts${q}`);
    if (!res.ok) return [];
    return (((await res.json())?.charts || []) as DepthLake[]).map((c) => ({ ...c, personal: true }));
  } catch {
    return [];
  }
}

function blobUrl(lake: DepthLake, kind: "grid" | "confidence"): string {
  return lake.personal
    ? `${getApiBaseUrl()}/mobile-auth/depth/charts/${lake.id}/${kind}`
    : `${getApiBaseUrl()}/depth/lakes/${lake.id}/grid`;
}

export function lakeInView(lakes: DepthLake[], b: { w: number; s: number; e: number; n: number }): DepthLake | null {
  return lakes.find((l) => l.bbox[0] < b.e && l.bbox[2] > b.w && l.bbox[1] < b.n && l.bbox[3] > b.s) || null;
}

// ---- grid cache (IndexedDB) ------------------------------------------------
const DB = "bc-depth";
function idb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("grids");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
async function idbGet(key: string): Promise<ArrayBuffer | null> {
  const db = await idb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction("grids").objectStore("grids").get(key);
      req.onsuccess = () => resolve((req.result as ArrayBuffer) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
async function idbPut(key: string, buf: ArrayBuffer) {
  const db = await idb();
  if (!db) return;
  try {
    db.transaction("grids", "readwrite").objectStore("grids").put(buf, key);
  } catch {
    /* optional */
  }
}

const bedCache = new Map<string, Float32Array>();

/** Bottom elevations in feet, row 0 = north. NaN = no survey data. */
export async function loadBottom(lake: DepthLake): Promise<Float32Array | null> {
  const key = `${lake.id}:v${lake.grid_version}`;
  const hit = bedCache.get(key);
  if (hit) return hit;
  let buf = await idbGet(key);
  if (!buf) {
    try {
      const res = await fetch(blobUrl(lake, "grid"));
      if (!res.ok) return null;
      buf = await res.arrayBuffer();
      if (buf.byteLength !== lake.width * lake.height * 2) return null;
      void idbPut(key, buf);
    } catch {
      return null;
    }
  }
  const raw = new Uint16Array(buf);
  const bed = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bed[i] = raw[i] === 65535 ? NaN : (raw[i] / lake.elev_scale + lake.elev_offset_m) * M_TO_FT;
  }
  bedCache.set(key, bed);
  return bed;
}

const confCache = new Map<string, Uint8Array>();

/** Per-cell confidence (personal charts only; null otherwise). Cached offline like the grid. */
export async function loadConfidence(lake: DepthLake): Promise<Uint8Array | null> {
  if (!lake.has_confidence) return null;
  const key = `${lake.id}:v${lake.grid_version}:conf`;
  const hit = confCache.get(key);
  if (hit) return hit;
  let buf = await idbGet(key);
  if (!buf) {
    try {
      const res = await fetch(blobUrl(lake, "confidence"));
      if (!res.ok) return null;
      buf = await res.arrayBuffer();
      if (buf.byteLength !== lake.width * lake.height) return null;
      void idbPut(key, buf);
    } catch {
      return null;
    }
  }
  const c = new Uint8Array(buf);
  confCache.set(key, c);
  return c;
}

/** Current lake level. Offline: the last reading we saw (stale), else survey level. */
export async function fetchLakeLevel(lake: DepthLake): Promise<LakeLevel> {
  // Personal charts have no gauge: depths are as of the scan (bottom is stored
  // relative to the scan-day surface, so the level is 0 by construction).
  if (lake.level_mode === "scan_day") {
    return { level_ft: 0, surface_ft: 0, observed_at: lake.scan_date || null, source: "scan_day", stale: false };
  }
  try {
    const res = await fetch(`${getApiBaseUrl()}/depth/lakes/${lake.id}/level`);
    if (res.ok) {
      const lv = (await res.json()) as LakeLevel;
      if (typeof lv?.level_ft === "number") {
        lsSet(LS_LEVEL(lake.id), lv);
        return lv;
      }
    }
  } catch {
    /* offline */
  }
  const last = lsGet<LakeLevel>(LS_LEVEL(lake.id));
  if (last) return { ...last, stale: true };
  return { level_ft: lake.survey_level_ft, observed_at: null, source: "survey", stale: true };
}

// ---- the model ---------------------------------------------------------------
const STOPS: [number, [number, number, number]][] = [
  [0, [198, 240, 255]], [5, [140, 215, 250]], [10, [90, 180, 240]], [20, [45, 130, 215]],
  [30, [25, 85, 175]], [40, [15, 50, 130]], [55, [8, 25, 80]],
];
/** Depth band fill (amber: stands out against the blue depth scale and water). */
export const BAND_COLOR: [number, number, number] = [255, 176, 32];

export function depthColor(d: number): [number, number, number] {
  for (let k = 1; k < STOPS.length; k++) {
    if (d <= STOPS[k][0]) {
      const [a, ca] = STOPS[k - 1];
      const [b, cb] = STOPS[k];
      const t = (d - a) / (b - a);
      return [0, 1, 2].map((j) => Math.round(ca[j] + (cb[j] - ca[j]) * t)) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

export class DepthModel {
  readonly W: number;
  readonly H: number;
  private ex: [number, number];
  private ey: [number, number];
  private det: number;

  conf: Uint8Array | null = null;   // personal charts: per-cell confidence

  constructor(readonly lake: DepthLake, readonly bed: Float32Array, public levelFt: number, conf: Uint8Array | null = null) {
    this.conf = conf;
    this.W = lake.width;
    this.H = lake.height;
    const [NW, NE, , SW] = lake.corners;
    this.ex = [NE[0] - NW[0], NE[1] - NW[1]];
    this.ey = [SW[0] - NW[0], SW[1] - NW[1]];
    this.det = this.ex[0] * this.ey[1] - this.ex[1] * this.ey[0];
  }

  /** Grid (u,v in 0..1, v down) -> [lng, lat]; bilinear over the 4 corners. */
  toLngLat(u: number, v: number): [number, number] {
    const [NW, NE, SE, SW] = this.lake.corners;
    const tx = NW[0] + (NE[0] - NW[0]) * u, ty = NW[1] + (NE[1] - NW[1]) * u;
    const bx = SW[0] + (SE[0] - SW[0]) * u, by = SW[1] + (SE[1] - SW[1]) * u;
    return [tx + (bx - tx) * v, ty + (by - ty) * v];
  }

  private cell(lng: number, lat: number): [number, number] {
    const NW = this.lake.corners[0];
    const dx = lng - NW[0], dy = lat - NW[1];
    const u = (dx * this.ey[1] - dy * this.ey[0]) / this.det;
    const v = (this.ex[0] * dy - this.ex[1] * dx) / this.det;
    return [Math.floor(u * this.W), Math.floor(v * this.H)];
  }

  private depthAtCell(c: number, r: number): number {
    if (c < 0 || r < 0 || c >= this.W || r >= this.H) return NaN;
    return this.levelFt - this.bed[r * this.W + c];
  }

  /**
   * Depth at a point, with the range of depths within `radiusM` (GPS error).
   * null = no survey data; depthFt <= 0 = dry at this lake level.
   */
  depthAt(lng: number, lat: number, radiusM = 5): DepthReading | null {
    const [c, r] = this.cell(lng, lat);
    const d = this.depthAtCell(c, r);
    if (!Number.isFinite(d)) return null;
    const R = Math.max(1, Math.round(radiusM / this.lake.cell_m));
    let lo = Infinity, hi = -Infinity;
    for (let dr = -R; dr <= R; dr++) {
      for (let dc = -R; dc <= R; dc++) {
        if (dr * dr + dc * dc > R * R) continue;
        const v = this.depthAtCell(c + dc, r + dr);
        if (Number.isFinite(v)) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    }
    lo = Math.max(0, lo);
    const confidence = this.conf ? this.conf[r * this.W + c] : undefined;
    return { depthFt: d, lowFt: lo, highFt: hi, radiusM, dropOff: hi - lo > 6, confidence };
  }

  /**
   * Depth shading as a PNG data URL (transparent where dry / no data).
   * With a band everything is dimmed and the band itself is drawn on top as a
   * shape (bandFill). Only estimated cells inside it (personal charts, 8–20 m
   * from a sounding) are painted here, striped, so they never read as measured.
   */
  renderImage(band?: { minFt: number; maxFt: number } | null, bandOnly = false): string {
    const canvas = document.createElement("canvas");
    canvas.width = this.W;
    canvas.height = this.H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    const img = ctx.createImageData(this.W, this.H);
    const px = img.data;
    for (let i = 0; i < this.W * this.H; i++) {
      const d = this.levelFt - this.bed[i];
      if (!(d > 0)) continue;
      const k = this.conf ? this.conf[i] : 3;
      // Personal charts: estimates are drawn faint so they never look measured.
      let alpha = k >= 3 ? 215 : k === 2 ? 180 : 90;
      let c = depthColor(d);
      if (band) {
        if (k < 2 && d >= band.minFt && d <= band.maxFt) {
          c = BAND_COLOR;
          alpha = ((i % this.W) + Math.floor(i / this.W)) % 4 < 2 ? 200 : 50;   // stripes
        } else {
          alpha = bandOnly ? 0 : Math.round(alpha * 0.4);   // the band on its own, without the depth map
        }
      }
      px[i * 4] = c[0];
      px[i * 4 + 1] = c[1];
      px[i * 4 + 2] = c[2];
      px[i * 4 + 3] = alpha;
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL("image/png");
  }

  /** Depth on a 2x coarser grid for contouring; untrusted cells = -5 (see `trusted`). */
  private contourField(): { w: number; h: number; s: number; vals: number[]; maxD: number } {
    const s = 2, w = Math.floor(this.W / s), h = Math.floor(this.H / s);
    const vals = new Array<number>(w * h);
    let maxD = 0;
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const i = r * s * this.W + c * s;
        const d = this.levelFt - this.bed[i];
        // No contour lines through estimated-only water on personal charts.
        const ok = Number.isFinite(d) && (!this.conf || this.conf[i] >= 2);
        vals[r * w + c] = ok ? d : -5;
        if (ok && d > maxD) maxD = d;
      }
    }
    return { w, h, s, vals, maxD };
  }

  /**
   * The band's two edges as lines: where the bottom crosses the shallow and the
   * deep depth. Drawn only through trusted chart (survey, or measured/within 8 m
   * on personal charts), and never along the chart's edge or the shoreline:
   * a line is cut wherever it touches untrusted or missing cells.
   */
  bandLines(minFt: number, maxFt: number): GeoJSON.FeatureCollection {
    const f = this.contourField();
    const features: GeoJSON.Feature[] = [];
    const thresholds = minFt > 0 ? [minFt, maxFt] : [maxFt];
    for (const g of d3contours().size([f.w, f.h]).thresholds(thresholds)(f.vals)) {
      const lines = this.trustedLines(g.coordinates, f);
      if (lines.length) {
        features.push({ type: "Feature", properties: { edge: g.value === maxFt ? "deep" : "shallow", depth: g.value },
          geometry: { type: "MultiLineString", coordinates: lines } });
      }
    }
    return { type: "FeatureCollection", features };
  }

  /** The band itself, filled: exactly the water between bandLines' two edges, however narrow.
   *  Trusted chart only, like the lines. */
  bandFill(minFt: number, maxFt: number): GeoJSON.FeatureCollection {
    const { w, h, vals } = this.contourField();
    // Missing cells and the grid's own edge drop away like a cliff, so no sliver of band forms there
    const f = vals.map((v, i) => (v === -5 || i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1 ? -1e6 : v));
    const at = d3contours().size([w, h]);
    const polys = between(at.contour(f, Math.max(minFt, 0.01)).coordinates, at.contour(f, maxFt).coordinates);
    const coordinates = polys.map((p) => p.map((r) => r.map(([x, y]) => this.toLngLat(x / w, y / h))));
    return { type: "FeatureCollection", features: coordinates.length
      ? [{ type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates } }] : [] };
  }

  /** The nearest water at least `minFt` deep: where a preview starts when the lake's own point is off the chart. */
  nearestWater(lng: number, lat: number, minFt = 5): { lng: number; lat: number } | null {
    const [c0, r0] = this.cell(lng, lat);
    let best: [number, number] | null = null, bestD = Infinity;
    for (let r = 0; r < this.H; r++) {
      const dr = (r - r0) * (r - r0);
      if (dr >= bestD) continue;
      for (let c = 0; c < this.W; c++) {
        const d = dr + (c - c0) * (c - c0);
        if (d < bestD && this.levelFt - this.bed[r * this.W + c] >= minFt) { bestD = d; best = [c, r]; }
      }
    }
    if (!best) return null;
    const [x, y] = this.toLngLat((best[0] + 0.5) / this.W, (best[1] + 0.5) / this.H);
    return { lng: x, lat: y };
  }

  /**
   * Contour polygons -> lines, cut wherever they touch untrusted or missing
   * cells (so no line traces the chart's edge or the shoreline), dropping
   * pieces shorter than ~15 m.
   */
  private trustedLines(polys: number[][][][], f: { w: number; h: number; s: number; vals: number[] }): [number, number][][] {
    const { w, h, vals } = f;
    const bad = (x: number, y: number) => {
      // A vertex lies on the segment between two samples (sample i at i + 0.5):
      // check just those cells.
      const xa = Math.floor(x - 0.5), xb = Math.ceil(x - 0.5), ya = Math.floor(y - 0.5), yb = Math.ceil(y - 0.5);
      for (const [cx, cy] of [[xa, ya], [xb, ya], [xa, yb], [xb, yb]]) {
        if (cx < 0 || cy < 0 || cx >= w || cy >= h || vals[cy * w + cx] < 0) return true;
      }
      return false;
    };
    const minLen = 15 / (this.lake.cell_m * f.s);   // in coarse cells
    const out: [number, number][][] = [];
    const flush = (pts: number[][]) => {
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (pts.length > 1 && len >= minLen) out.push(pts.map(([x, y]) => this.toLngLat(x / w, y / h)));
    };
    for (const poly of polys) {
      for (const ring of poly) {
        let cur: number[][] = [];
        for (const pt of ring) {
          if (bad(pt[0], pt[1])) {
            flush(cur);
            cur = [];
          } else cur.push(pt);
        }
        flush(cur);
      }
    }
    return out;
  }

  /** Contour lines every `stepFt` (computed on a 2x coarser grid for speed). */
  contours(stepFt = 5): GeoJSON.FeatureCollection {
    const { w, h, vals, maxD } = this.contourField();
    const th: number[] = [];
    for (let d = stepFt; d < maxD; d += stepFt) th.push(d);
    const f = { w, h, s: 2, vals };
    const features = d3contours().size([w, h]).thresholds(th)(vals).map((g) => ({
      type: "Feature" as const,
      properties: { depth: g.value, major: g.value % 10 === 0 },
      geometry: { type: "MultiLineString" as const, coordinates: this.trustedLines(g.coordinates, f) },
    })).filter((ft) => ft.geometry.coordinates.length);
    return { type: "FeatureCollection", features };
  }
}

// ---- field checks --------------------------------------------------------------
export type DepthCheck = {
  lake_id: string;
  lat: number;
  lng: number;
  gps_accuracy_m: number | null;
  estimate_ft: number | null;
  range_low_ft: number | null;
  range_high_ft: number | null;
  level_ft: number;
  observed_ft: number;
  note?: string;
  client_time: string;
  email?: string;
};

const LS_QUEUE = "bc_depth_check_queue";

/** Save a check; queued locally (and retried) when offline. Returns true if sent now. */
export async function saveDepthCheck(check: DepthCheck): Promise<boolean> {
  const queue = [...(lsGet<DepthCheck[]>(LS_QUEUE) || []), check];
  const left: DepthCheck[] = [];
  let sentThis = false;
  for (const c of queue) {
    try {
      const res = await fetch(`${getApiBaseUrl()}/mobile-auth/depth-checks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(c),
      });
      if (res.ok) {
        if (c === check) sentThis = true;
        continue;
      }
      if (res.status >= 400 && res.status < 500 && res.status !== 401) continue; // bad row: drop
      left.push(c);
    } catch {
      left.push(c);
    }
  }
  lsSet(LS_QUEUE, left);
  return sentThis;
}

export function pendingDepthChecks(): number {
  return (lsGet<DepthCheck[]>(LS_QUEUE) || []).length;
}
