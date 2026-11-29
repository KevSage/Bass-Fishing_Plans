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
  survey: string;
  citation: string;
  accuracy_ft: number;
};

export type LakeLevel = {
  level_ft: number;          // gauge reading
  surface_ft?: number;       // water surface in the depth grid's datum (gauge + datum offset)
  observed_at: string | null;
  source: "usgs_gauge" | "survey";
  stale: boolean;
};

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
      lsSet(LS_LAKES, lakes);
      return lakes;
    } catch {
      lakesPromise = null; // retry next time
      return lsGet<DepthLake[]>(LS_LAKES) || [];
    }
  })();
  return lakesPromise;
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
      const res = await fetch(`${getApiBaseUrl()}/depth/lakes/${lake.id}/grid`);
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

/** Current lake level. Offline: the last reading we saw (stale), else survey level. */
export async function fetchLakeLevel(lake: DepthLake): Promise<LakeLevel> {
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

  constructor(readonly lake: DepthLake, readonly bed: Float32Array, public levelFt: number) {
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
    return { depthFt: d, lowFt: lo, highFt: hi, radiusM, dropOff: hi - lo > 6 };
  }

  /** Depth shading as a PNG data URL (transparent where dry / no data). */
  renderImage(): string {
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
      const c = depthColor(d);
      px[i * 4] = c[0];
      px[i * 4 + 1] = c[1];
      px[i * 4 + 2] = c[2];
      px[i * 4 + 3] = 205;
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL("image/png");
  }

  /** Contour lines every `stepFt` (computed on a 2x coarser grid for speed). */
  contours(stepFt = 5): GeoJSON.FeatureCollection {
    const s = 2, w = Math.floor(this.W / s), h = Math.floor(this.H / s);
    const vals = new Array<number>(w * h);
    let maxD = 0;
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const d = this.levelFt - this.bed[r * s * this.W + c * s];
        vals[r * w + c] = Number.isFinite(d) ? d : -5;
        if (d > maxD) maxD = d;
      }
    }
    const th: number[] = [];
    for (let d = stepFt; d < maxD; d += stepFt) th.push(d);
    const features = d3contours().size([w, h]).thresholds(th)(vals).map((g) => ({
      type: "Feature" as const,
      properties: { depth: g.value, major: g.value % 10 === 0 },
      geometry: {
        type: "MultiPolygon" as const,
        coordinates: g.coordinates.map((poly) =>
          poly.map((ring) => ring.map(([x, y]) => this.toLngLat(x / w, y / h))),
        ),
      },
    }));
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
