// src/lib/sonar-api.ts
/**
 * Fishfinder uploads and Discovery (server: apps/api/app/routes/sonar.py).
 * Stage -> review -> add -> poll; then the per-second survey, review passes,
 * and the angler's decisions. All owner-scoped by the session token the fetch
 * interceptor adds (lib/session-auth.ts).
 */

import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";

export type ScanSummary = {
  readings: number;
  raw_pings: number;
  gps_fixes: number;
  depth_ft: { min: number; max: number };
  started_at: string | null;
  duration_min: number;
  lake_check: "match" | "partial" | "elsewhere" | "no_outline";
  inside_share: number | null;
  center: { lat: number; lng: number };
  path?: [number, number][];
  already_added?: boolean;
  zone?: string | null;
  survey?: { counts: Record<string, number>; flags: string[]; duration_s: number };
};

export type Scan = {
  id: string;
  lake_key: string;
  lake_name: string | null;
  format: string;
  label: string | null;
  status: "staged" | "processing" | "added" | "failed";
  summary: ScanSummary;
  result: null | {
    chart_id: string | null;
    chart_version: number | null;
    newly_charted_acres: { measured: number; near: number; far: number; total: number };
    charted_acres: { measured: number; near: number; far: number; total: number };
    readings_added: number;
    depth_ft?: { min: number; max: number };
    area_measurable?: boolean;
  };
  error: string | null;
  created_at: number;
};

export type Formats = {
  formats: { id: string; label: string; extensions: string[]; help: string; status: "supported" }[];
  not_supported_yet: { id: string; label: string; status: string }[];
};

/** [sec, depth_m, temp_c, lat, lng] — null where that second has no value. */
export type SurveyRow = [number, number | null, number | null, number | null, number | null];

export type Survey = {
  scan_id: string;
  lake_key: string;
  lake_name: string | null;
  label: string | null;
  t0_utc: string | null;
  zone: string | null;
  duration_s: number;
  counts: Record<string, number>;
  flags: string[];
  rows: SurveyRow[];
};

export type Mark = {
  candidate_id: string;
  scan_id: string;
  lake_key: string | null;
  shortlisted: boolean;
  verified: boolean;
  dismissed: boolean;
  snapshot: Partial<Candidate>;
};

export type Candidate = {
  id: string;
  scan_id: string;
  lake_key: string;
  detector_version: string;
  type: "depression" | "rise" | "flat" | "break";
  label: string;
  rank_in_type: number;
  start_s: number;
  focus_s: number;
  end_s: number;
  start_utc: string;
  focus_utc: string;
  end_utc: string;
  focus_fix: { lat: number; lng: number } | null;
  depth_m: { first: number; focus: number; last: number; low: number; high: number; smoothed: boolean };
  net_displacement_m: number;
  fixes: number;
  quality_flags: string[];
  reason: string;
  mark?: Mark | null;
};

export type Discovery = {
  detector_version: string;
  t0_utc: string | null;
  duration_s: number;
  counts: Record<string, number>;
  flags: string[];
  segments: number;
  candidates: Candidate[];
  earlier_marks: Mark[];
};

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const email = () => {
  const a = getAccount();
  return a && !a.startsWith("id:") ? a : undefined;
};
const q = (params: Record<string, string | number | undefined>) => {
  const e = email();
  const all = { ...params, ...(e ? { email: e } : {}) };
  const s = Object.entries(all).filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
  return s ? `?${s}` : "";
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!res.ok) {
    let detail: any = null;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* ignore */
    }
    const msg = typeof detail === "string" ? detail : detail?.message || `HTTP ${res.status}`;
    throw new ApiError(msg, res.status, typeof detail === "object" ? detail?.code : undefined);
  }
  return res.json() as Promise<T>;
}

/** Gzip + base64 where the WebView supports it (iOS 16.4+); plain text otherwise. */
async function encodeFile(text: string): Promise<{ text?: string; gzip_b64?: string }> {
  const CS = (globalThis as any).CompressionStream;
  if (!CS) return { text };
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CS("gzip"));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { gzip_b64: btoa(bin) };
  } catch {
    return { text };
  }
}

export const getFormats = () => call<Formats>("/mobile-auth/depth/formats");

export async function stageScan(file: File, lakeKey: string, lakeName?: string): Promise<Scan> {
  const body = await encodeFile(await file.text());
  return call<Scan>("/mobile-auth/depth/scans", {
    method: "POST",
    body: JSON.stringify({ email: email(), lake_key: lakeKey, lake_name: lakeName, filename: file.name, ...body }),
  });
}

export const addScan = (id: string, confirmOutside = false) =>
  call<Scan>(`/mobile-auth/depth/scans/${id}/add`, { method: "POST",
    body: JSON.stringify({ email: email(), confirm_outside: confirmOutside }) });

export const getScan = (id: string) => call<Scan>(`/mobile-auth/depth/scans/${id}${q({})}`);
export const listScans = (lakeKey?: string) => call<{ scans: Scan[] }>(`/mobile-auth/depth/scans${q({ lake_key: lakeKey })}`);
export const removeScan = (id: string) => call<{ removed: boolean }>(`/mobile-auth/depth/scans/${id}${q({})}`, { method: "DELETE" });

/** Poll until the build finishes (added / failed). */
export async function waitForScan(id: string, onTick?: (s: Scan) => void, timeoutMs = 10 * 60 * 1000): Promise<Scan> {
  const start = Date.now();
  let delay = 800;
  for (;;) {
    const s = await getScan(id);
    onTick?.(s);
    if (s.status === "added" || s.status === "failed") return s;
    if (Date.now() - start > timeoutMs) return { ...s, status: "failed", error: "This is taking longer than usual. Check back later." };
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(4000, delay * 1.5);
  }
}

export const getSurvey = (id: string) => call<Survey>(`/mobile-auth/depth/scans/${id}/series${q({})}`);
export const getDiscovery = (id: string) => call<Discovery>(`/mobile-auth/depth/scans/${id}/discovery${q({})}`);
export const setMark = (scanId: string, candidateId: string, flags: Partial<Pick<Mark, "shortlisted" | "verified" | "dismissed">>) =>
  call<Mark>("/mobile-auth/depth/discovery/marks", { method: "PUT",
    body: JSON.stringify({ email: email(), scan_id: scanId, candidate_id: candidateId, ...flags }) });
export const getShortlist = (lakeKey?: string) =>
  call<{ passes: Mark[] }>(`/mobile-auth/depth/discovery/shortlist${q({ lake_key: lakeKey })}`);
