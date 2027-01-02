// src/lib/session/session-service.ts
//
// The Finder fishing session: one per device at a time, owned by this module,
// not by any screen. Members (map), the plan page and the catch log all read the
// same state, so opening a plan or logging a catch never interrupts recording.
// Spec: Clarity_Finder_Spec_v2 §4.
//
// Lifecycle: idle -> active <-> paused -> ended -> (synced)
//   - Offline-first: the session id and every event id are created here, state is
//     saved on the device after every change, and sync is a retrying idempotent
//     upsert (server: app/routes/sessions.py). Resending is always safe.
//   - Recovery: if the app is killed mid-session, the next launch offers Resume
//     (last activity < 2 h) or ends the session at its last fix.
//   - Time: elapsed = start->end; paused = manual pauses; unrecorded = time the
//     foreground fallback couldn't record (app in background). recorded = the
//     rest. Effort analytics use recorded only.
//
// Depth readings follow the spec's quality rules (§3.2/3.3): suppressed above
// 30 m GPS accuracy, flagged "GPS weak" from 10-30 m, explicit states for dry /
// no data / unmapped, and the trace breaks at gaps instead of bridging them.

import { getAccount } from "@/lib/account-scope";
import { setAwakeReason } from "@/lib/keep-awake";
import {
  DepthModel, fetchDepthLakes, fetchLakeLevel, lakeInView, loadBottom, loadConfidence, surfaceFt,
  type DepthLake, type LakeLevel,
} from "@/lib/depth-maps";
import { getApiBaseUrl } from "@/lib/platform";
import { getAuth } from "@/lib/nativeAuthStorage";
import { getLiveWeather, currentWind } from "@/lib/live-weather";
import { createLocationSource, type Fix, type LocationSource, type Still } from "./location-source";
import { departure, NO_DEPARTURE, NO_OUTLINE_AWAY_M, type Departure } from "./departure";

// ---------------------------------------------------------------- types
export type LakeType = "known" | "custom" | "usgs" | "unidentified";
export type LatLng = { lat: number; lng: number };

export type SessionIdentity = {
  lakeType: LakeType;
  lakeId: string | null;
  lakeName: string;
  source: "detected" | "selected" | "unidentified" | "named";
  /** Shoreline rings ([ring][point]) for "left the lake" detection; optional. */
  outline?: LatLng[][];
};

export type DepthState =
  | "valid" | "gps_weak" | "gps_suppressed" | "dry" | "no_data" | "unmapped" | "loading";

export type Reading = {
  state: DepthState;
  depthFt: number | null;
  lowFt: number | null;
  highFt: number | null;
  radiusM: number | null;
  transition: boolean;   // nearby range > 6 ft (not a structure claim)
  confidence?: number;   // personal charts: 3 measured, 2 within 8 m, 1 estimated
};

export type TracePoint = { ts: number; depth: number | null };   // null = gap / no valid depth
export type TrackPoint = {
  ts: number; lat: number; lng: number; acc: number | null; speed: number | null;
  depth_ft: number | null; depth_state: DepthState;
};

export type SessionStatus = "idle" | "active" | "paused" | "ended";

export type SessionState = {
  status: SessionStatus;
  id: string | null;
  /** Account that started the session (lib/account-scope). Its data only uploads as that account. */
  account?: string | null;
  preview: boolean;
  identity: SessionIdentity | null;
  startedAt: number | null;
  endedAt: number | null;
  pausedAt: number | null;
  pausedMs: number;
  unrecordedMs: number;
  hiddenSince: number | null;     // foreground source only
  lastFix: Fix | null;
  reading: Reading;
  speedMph: number | null;
  distanceM: number;
  trail: TrackPoint[];
  trace: TracePoint[];
  depthLake: DepthLake | null;
  level: LakeLevel | null;
  weather: { data: any; fetchedAt: number; stale: boolean } | null;
  locationSource: "native_bg" | "foreground" | null;
  precise: boolean;
  offLakeCount: number;
  leftLake: boolean;              // UI: "You've left the lake" prompt
  departure: Departure;           // when the angler went off the water (auto end, lib/session/departure)
  endedReason: "left_lake" | null;
  nameDismissed: boolean;
  recoverable: boolean;           // UI: "Resume session?" prompt after relaunch
  error: string | null;
  pendingSync: number;
};

// ---------------------------------------------------------------- constants
const LS_STATE = "bc_session_state_v1";
const LS_QUEUE = "bc_session_queue_v1";
const SCHEMA_VERSION = 1;
const TRACE_WINDOW_MS = 2 * 60 * 1000;
const TRACE_GAP_MS = 10 * 1000;
const TRAIL_MIN_MS = 5000;
const TRAIL_MIN_M = 10;
const GPS_SUPPRESS_M = 30;
const GPS_WEAK_M = 10;
const ON_LAKE_TOLERANCE_M = 30;
const OFF_LAKE_FIXES = 3;
const RESUME_WINDOW_MS = 2 * 3600 * 1000;
const WEATHER_EVERY_MS = 10 * 60 * 1000;
const LEVEL_EVERY_MS = 15 * 60 * 1000;
const SYNC_EVERY_MS = 60 * 1000;
const TRACK_UPLOAD_EVERY_MS = 5 * 60 * 1000;
const APP_VERSION = "1.1.0";

const EMPTY_READING: Reading = { state: "loading", depthFt: null, lowFt: null, highFt: null, radiusM: null, transition: false };

function initial(): SessionState {
  return {
    status: "idle", id: null, preview: false, identity: null, startedAt: null, endedAt: null,
    pausedAt: null, pausedMs: 0, unrecordedMs: 0, hiddenSince: null, lastFix: null,
    reading: EMPTY_READING, speedMph: null, distanceM: 0, trail: [], trace: [], depthLake: null,
    level: null, weather: null, locationSource: null, precise: true, offLakeCount: 0, leftLake: false,
    departure: NO_DEPARTURE, endedReason: null,
    nameDismissed: false, recoverable: false, error: null, pendingSync: 0,
  };
}

// ---------------------------------------------------------------- module state
let state: SessionState = initial();
let model: DepthModel | null = null;
let autoEndAt: number | null = null;     // set by onFix when the angler has left the lake
let source: LocationSource | null = null;
const listeners = new Set<(s: SessionState) => void>();
let timers: number[] = [];
let lastTrackUpload = 0;
let syncing = false;
let depthPending = false;   // true until we know whether this lake has a depth map

// `account`: who the session belongs to. Items only upload while that account is
// signed in, so a second person signing in on this phone never receives them.
// Items queued before Dec 2026 have none and upload as whoever is signed in.
type QueueItem =
  | { kind: "event"; sessionId: string; account?: string; event: { id: string; type: string; ts: string; schema_version: number; payload: any } }
  | { kind: "header"; sessionId: string; account?: string; withTrack: boolean; body: any }   // body: snapshot at queue time
  | { kind: "delete"; sessionId: string; account?: string };

/** The account this session's queued data belongs to. */
const owner = (): string | undefined => state.account || getAccount() || undefined;

// ---------------------------------------------------------------- helpers
const uuid = (): string =>
  (globalThis.crypto && "randomUUID" in globalThis.crypto)
    ? globalThis.crypto.randomUUID()
    : "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

function metersBetween(a: LatLng, b: LatLng): number {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function pointInRing(p: LatLng, ring: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
}

/** Distance (m) from p to the nearest ring segment (equirectangular; fine at lake scale). */
function distToRings(p: LatLng, rings: LatLng[][]): number {
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180), ky = 110540;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = (ring[i].lng - p.lng) * kx, ay = (ring[i].lat - p.lat) * ky;
      const bx = (ring[i + 1].lng - p.lng) * kx, by = (ring[i + 1].lat - p.lat) * ky;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** On the water (or within tolerance of it), by depth map first, else shoreline. null = can't tell. */
export function isOnLake(p: LatLng, identity: SessionIdentity | null, m: DepthModel | null = model): boolean | null {
  const rings = identity?.outline;
  if (m) {
    const r = m.depthAt(p.lng, p.lat, ON_LAKE_TOLERANCE_M);
    if (r) return r.highFt > 0;
    // A survey grid covers the whole lake up to flood pool: off-grid is land,
    // unless the shoreline (if we have it) puts the angler at the bank.
    // A personal chart only covers what was scanned: off-grid says nothing.
    if (!rings || !rings.length) return m.lake.personal ? null : false;
  }
  if (!rings || !rings.length) return null;
  // Outer ring = largest; inner rings are islands.
  const sorted = [...rings].sort((a, b) => b.length - a.length);
  const inOuter = pointInRing(p, sorted[0]);
  const inIsland = sorted.slice(1).some((r) => pointInRing(p, r));
  if (inOuter && !inIsland) return true;
  return distToRings(p, rings) <= ON_LAKE_TOLERANCE_M;
}

function readingAt(fix: Fix): Reading {
  if (depthPending) return EMPTY_READING;
  if (!state.depthLake) return { ...EMPTY_READING, state: "unmapped" };
  if (!model) return EMPTY_READING;
  const acc = fix.acc ?? 0;
  if (acc > GPS_SUPPRESS_M) return { ...EMPTY_READING, state: "gps_suppressed" };
  const radius = Math.max(5, acc);
  const r = model.depthAt(fix.lng, fix.lat, radius);
  if (!r) return { ...EMPTY_READING, state: "no_data" };
  if (r.depthFt <= 0) return { state: "dry", depthFt: r.depthFt, lowFt: null, highFt: null, radiusM: radius, transition: false };
  return {
    state: acc > GPS_WEAK_M ? "gps_weak" : "valid",
    depthFt: r.depthFt, lowFt: r.lowFt, highFt: r.highFt, radiusM: radius,
    transition: r.highFt - r.lowFt > 6,
    confidence: r.confidence,
  };
}

const showsNumber = (s: DepthState) => s === "valid" || s === "gps_weak";

// ---------------------------------------------------------------- persistence
function save() {
  if (state.preview) return;
  try {
    if (state.status === "idle") localStorage.removeItem(LS_STATE);
    else {
      const { weather, ...rest } = state;
      localStorage.setItem(LS_STATE, JSON.stringify({ ...rest, weather: weather ? { ...weather, data: slimWeather(weather.data) } : null }));
    }
  } catch {
    /* storage full: state still in memory */
  }
}

function readQueue(): QueueItem[] {
  try {
    return JSON.parse(localStorage.getItem(LS_QUEUE) || "[]");
  } catch {
    return [];
  }
}
function writeQueue(q: QueueItem[]) {
  try {
    localStorage.setItem(LS_QUEUE, JSON.stringify(q));
  } catch {
    /* keep in memory only */
  }
  state.pendingSync = q.length;
}

let lastSave = 0;
const SAVE_THROTTLE_MS = 10 * 1000;

/** `fromFix`: high-frequency GPS updates save at most every 10 s; everything else saves now. */
function emit(fromFix = false) {
  if (!fromFix || Date.now() - lastSave > SAVE_THROTTLE_MS) {
    save();
    lastSave = Date.now();
  }
  const snap = state;
  listeners.forEach((fn) => {
    try {
      fn(snap);
    } catch {
      /* listener bug must not break recording */
    }
  });
}

function set(patch: Partial<SessionState>) {
  state = { ...state, ...patch };
  emit();
}

// ---------------------------------------------------------------- events + sync
function slimWeather(d: any) {
  if (!d) return null;
  const w = currentWind(d);
  return {
    temp_f: d.temp_f ?? null, sky_condition: d.sky_condition ?? null,
    wind_now_mph: w.mph, wind_now_gust_mph: w.gust, wind_now_direction: w.dir, wind_now_degrees: w.deg,
    pressure_mb: d.pressure_mb ?? null, pressure_trend: d.pressure_trend ?? null,
    water_temp_f: d.water_temp_f ?? d.estimated_water_temp_f ?? null,
    water_temp_source: d.water_temp_source ?? null,
    estimated_water_temp_f: d.estimated_water_temp_f ?? null,
  };
}

function addEvent(type: string, payload: any = {}, ts = Date.now()) {
  if (!state.id || state.preview) return;
  const q = readQueue();
  q.push({ kind: "event", sessionId: state.id, account: owner(), event: { id: uuid(), type, ts: new Date(ts).toISOString(), schema_version: SCHEMA_VERSION, payload } });
  writeQueue(q);
}

function queueHeader(withTrack: boolean) {
  if (!state.id || state.preview) return;
  // A newer header replaces older ones for the session (a track-less one never replaces one with a track).
  const q = readQueue().filter((i) => !(i.kind === "header" && i.sessionId === state.id && (!i.withTrack || withTrack)));
  q.push({ kind: "header", sessionId: state.id, account: owner(), withTrack, body: headerBody(withTrack, state) });
  writeQueue(q);
}

function durations(now = Date.now()) {
  if (!state.startedAt) return { elapsed_s: 0, paused_s: 0, recorded_s: 0 };
  const end = state.endedAt ?? now;
  const pausedMs = state.pausedMs + (state.pausedAt ? end - state.pausedAt : 0);
  const unrec = state.unrecordedMs + (state.hiddenSince ? end - state.hiddenSince : 0);
  const elapsed = Math.max(0, end - state.startedAt);
  return {
    elapsed_s: Math.round(elapsed / 1000),
    paused_s: Math.round(pausedMs / 1000),
    recorded_s: Math.round(Math.max(0, elapsed - pausedMs - unrec) / 1000),
  };
}

export function sessionDurations() {
  return durations();
}

function headerBody(withTrack: boolean, s: SessionState) {
  const d = s === state ? durations() : { elapsed_s: undefined, paused_s: undefined, recorded_s: undefined };
  return {
    lake_type: s.identity?.lakeType ?? "unidentified",
    lake_id: s.identity?.lakeId ?? null,
    lake_name: s.identity?.lakeName ?? "Unidentified water",
    identity_source: s.identity?.source ?? "unidentified",
    status: s.status,
    started_at: s.startedAt ? new Date(s.startedAt).toISOString() : undefined,
    ended_at: s.endedAt ? new Date(s.endedAt).toISOString() : undefined,
    ...d,
    distance_m: Math.round(s.distanceM),
    depth_model: s.depthLake ? `${s.depthLake.id}:v${s.depthLake.grid_version}` : null,
    location_source: s.locationSource,
    schema_version: SCHEMA_VERSION,
    app_version: APP_VERSION,
    ...(withTrack ? { track: s.trail } : {}),
  };
}

async function authEmail(): Promise<string | undefined> {
  try {
    return (await getAuth()).userEmail || undefined;
  } catch {
    return undefined;
  }
}

/** Push queued events/headers. Safe to call any time; stops at the first network failure. */
export async function syncNow(): Promise<void> {
  if (syncing) return;
  syncing = true;
  try {
    const base = getApiBaseUrl();
    const email = await authEmail();
    const me = (email || getAccount() || "").toLowerCase();
    if (!me) return;                                   // nobody signed in: everything waits
    const mine = (i: QueueItem) => !i.account || i.account === me;
    const currentIsMine = !state.account || state.account === me;
    let q = readQueue();
    // Events first (batched per session), then headers.
    const bySession = new Map<string, QueueItem[]>();
    q.forEach((i) => i.kind === "event" && mine(i) && bySession.set(i.sessionId, [...(bySession.get(i.sessionId) || []), i]));
    for (const [sid, items] of bySession) {
      // The session row must exist before events reference it.
      if (sid === state.id && !(currentIsMine && await putHeader(base, sid, false, email, headerBody(false, state)))) return;
      const res = await fetch(`${base}/mobile-auth/sessions/${sid}/events`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, events: items.map((i) => (i as any).event) }),
      }).catch(() => null);
      if (!res) return;
      if (res.ok || isRejected(res.status)) {
        const sentIds = new Set(items.map((x) => (x as any).event.id));
        q = readQueue().filter((i) => !(i.kind === "event" && sentIds.has(i.event.id)));
        writeQueue(q);
      } else return;
    }
    for (const h of readQueue().filter((i) => i.kind === "header" && mine(i)) as Extract<QueueItem, { kind: "header" }>[]) {
      // Current session: send fresh values. Older sessions: the snapshot queued with them.
      const body = h.sessionId === state.id ? headerBody(h.withTrack, state) : h.body;
      if (!(await putHeader(base, h.sessionId, h.withTrack, email, body))) return;
      writeQueue(readQueue().filter((i) => !(i.kind === "header" && i.sessionId === h.sessionId && (!i.withTrack || h.withTrack))));
    }
    // Deleted trips last, so nothing sent above can bring one back
    for (const x of readQueue().filter((i) => i.kind === "delete" && mine(i))) {
      const res = await fetch(`${base}/mobile-auth/sessions/${x.sessionId}${email ? `?email=${encodeURIComponent(email)}` : ""}`, { method: "DELETE" }).catch(() => null);
      if (!res || !(res.ok || isRejected(res.status))) return;
      writeQueue(readQueue().filter((i) => !(i.kind === "delete" && i.sessionId === x.sessionId)));
    }
  } finally {
    syncing = false;
    emit();
  }
}

async function putHeader(base: string, sid: string, withTrack: boolean, email: string | undefined, body: any): Promise<boolean> {
  const res = await fetch(`${base}/mobile-auth/sessions/${sid}`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, ...body }),
  }).catch(() => null);
  if (!res) return false;
  if (withTrack && res.ok) lastTrackUpload = Date.now();
  return res.ok || isRejected(res.status);
}

/** The server looked at the data and refused it: retrying won't help, so drop it.
 *  Everything else (404 before the backend is deployed, 401, 5xx, timeouts) is retried. */
function isRejected(status: number): boolean {
  return status === 400 || status === 403 || status === 409 || status === 422;
}

// ---------------------------------------------------------------- fixes
/** Anchored or on spot-lock: the position stands, only its age, accuracy and speed change. Nothing
 *  goes on the track and no distance adds up, so a day at one spot doesn't "travel" on GPS noise. */
export function onStill(still: Still) {
  const last = state.lastFix;
  if (state.status !== "active" || state.preview || !last || still.ts <= last.ts) return;
  const fix: Fix = { ...last, ts: still.ts, acc: still.acc, speed: 0 };
  const reading = readingAt(fix);
  const trace = [...state.trace.filter((t) => fix.ts - t.ts <= TRACE_WINDOW_MS), { ts: fix.ts, depth: showsNumber(reading.state) ? reading.depthFt : null }];
  state = { ...state, lastFix: fix, reading, trace, speedMph: 0 };
  emit(true);
}

function onFix(fix: Fix, live = true) {
  if (state.status !== "active" || (state.preview && !live)) return;
  const prev = state.lastFix;
  if (prev && fix.ts <= prev.ts) return;   // duplicate from drain/live overlap

  const reading = readingAt(fix);
  const depth = showsNumber(reading.state) ? reading.depthFt : null;

  // Speed: GPS speed if given, else from distance/time; smoothed.
  let mph = state.speedMph;
  let raw: number | null = fix.speed;
  if (raw == null && prev && fix.ts - prev.ts > 0 && (fix.acc ?? 99) <= GPS_SUPPRESS_M) {
    raw = metersBetween(prev, fix) / ((fix.ts - prev.ts) / 1000);
  }
  if (raw != null && (fix.acc ?? 0) <= GPS_SUPPRESS_M) {
    const v = raw * 2.23694;
    mph = mph == null ? v : mph * 0.7 + v * 0.3;
  }

  // Trail (thinned) + distance (good fixes only).
  const trail = state.trail;
  const lastKept = trail[trail.length - 1];
  let lastGood: TrackPoint | undefined;
  for (let i = trail.length - 1; i >= 0 && i >= trail.length - 50; i--) {
    if ((trail[i].acc ?? 0) <= GPS_SUPPRESS_M) { lastGood = trail[i]; break; }
  }
  let distanceM = state.distanceM;
  const point: TrackPoint = { ts: fix.ts, lat: fix.lat, lng: fix.lng, acc: fix.acc, speed: fix.speed, depth_ft: depth, depth_state: reading.state };
  let nextTrail = trail;
  // A preview records nothing: standing somewhere new is a jump, not a track (Kevin, Jan 1)
  if (!state.preview && (!lastKept || fix.ts - lastKept.ts >= TRAIL_MIN_MS || metersBetween(lastKept, fix) >= TRAIL_MIN_M)) {
    if (lastGood && (fix.acc ?? 0) <= GPS_SUPPRESS_M) {
      distanceM += metersBetween(lastGood, fix);   // measured from the last good point, skipping bad fixes
    }
    nextTrail = [...trail, point];
  }

  // Trace: last 2 minutes, with explicit breaks.
  let trace = state.trace.filter((t) => fix.ts - t.ts <= TRACE_WINDOW_MS);
  const lastT = trace[trace.length - 1];
  if (lastT && fix.ts - lastT.ts > TRACE_GAP_MS && lastT.depth !== null) trace = [...trace, { ts: lastT.ts + 1, depth: null }];
  trace = state.preview ? [{ ts: fix.ts, depth }] : [...trace, { ts: fix.ts, depth }];

  // Left the lake? (only when we can tell)
  let { offLakeCount, leftLake, departure: dep } = state;
  if ((fix.acc ?? 0) <= GPS_SUPPRESS_M) {
    const on = isOnLake(fix, state.identity);
    if (on === false) {
      offLakeCount += 1;
      if (offLakeCount >= OFF_LAKE_FIXES) leftLake = true;
    } else if (on === true) {
      offLakeCount = 0;
    }
    // Auto end: distance from the shoreline when we have one; for water we can't judge,
    // only far from where the session started counts as gone.
    const rings = state.identity?.outline;
    let onWater: boolean | null = on;
    let awayM: number | null = null;
    if (on === false) awayM = rings && rings.length ? distToRings(fix, rings) : (anchor ? metersBetween(anchor, fix) : null);
    if (on === null && anchor) {
      awayM = metersBetween(anchor, fix);
      onWater = awayM <= NO_OUTLINE_AWAY_M;
    }
    const r = departure(dep, fix.ts, onWater, awayM);
    dep = r.next;
    if (r.endAt != null && !state.preview && (state.status === "active" || state.status === "paused")) autoEndAt = r.endAt;
  }

  state = { ...state, lastFix: fix, reading, speedMph: mph, distanceM, trail: nextTrail, trace, offLakeCount, leftLake, departure: dep };
  if (autoEndAt != null) { const at = autoEndAt; autoEndAt = null; void endSession({ at, reason: "left_lake" }); return; }
  if (live) emit(true);
}

async function drainSource() {
  if (!source || state.status === "idle") return;
  const fixes = await source.drain();
  if (!fixes.length) return;
  fixes.sort((a, b) => a.ts - b.ts).forEach((f) => onFix(f, false));
  emit();
}

// ---------------------------------------------------------------- depth + weather
async function loadDepthFor(p: LatLng) {
  depthPending = true;
  try {
    await loadDepthInner(p);
  } finally {
    depthPending = false;
    if (state.lastFix && state.status !== "idle") set({ reading: readingAt(state.lastFix) });
  }
}

async function loadDepthInner(p: LatLng) {
  const lakes = await fetchDepthLakes();
  const d = 0.002;
  const lake = lakeInView(lakes, { w: p.lng - d, s: p.lat - d, e: p.lng + d, n: p.lat + d });
  if (!lake) {
    model = null;
    set({ depthLake: null, reading: { ...EMPTY_READING, state: "unmapped" } });
    return;
  }
  set({ depthLake: lake });
  const [bed, level, conf] = await Promise.all([loadBottom(lake), fetchLakeLevel(lake), loadConfidence(lake)]);
  if (!bed) {
    model = null;
    set({ level, reading: { ...EMPTY_READING, state: "no_data" } });
    return;
  }
  model = new DepthModel(lake, bed, surfaceFt(level), conf);
  set({ level, reading: state.lastFix ? readingAt(state.lastFix) : state.reading });
}

async function refreshLevel() {
  const lake = state.depthLake;
  if (!lake || !model) return;
  const level = await fetchLakeLevel(lake);
  model.levelFt = surfaceFt(level);
  set({ level, reading: state.lastFix ? readingAt(state.lastFix) : state.reading });
}

async function refreshWeather(snapshotEvent = true) {
  const p = state.lastFix || anchorPoint();
  if (!p) return;
  const w = await getLiveWeather(p.lat, p.lng);
  if (!w) return;
  set({ weather: w });
  if (snapshotEvent && !w.stale) {
    addEvent("env_snapshot", {
      ...slimWeather(w.data),
      level_ft: state.level?.level_ft ?? null,
      level_source: state.level?.source ?? null,
      level_observed_at: state.level?.observed_at ?? null,
      lat: p.lat, lng: p.lng,
    });
  }
}

let anchor: LatLng | null = null;
const anchorPoint = () => anchor;

// ---------------------------------------------------------------- timers / visibility
function startTimers() {
  stopTimers();
  timers = [
    window.setInterval(() => void refreshWeather(), WEATHER_EVERY_MS),
    window.setInterval(() => void refreshLevel(), LEVEL_EVERY_MS),
    window.setInterval(() => {
      if (state.status === "active" && Date.now() - lastTrackUpload > TRACK_UPLOAD_EVERY_MS) queueHeader(true);
      void syncNow();
    }, SYNC_EVERY_MS),
    window.setInterval(() => void drainSource(), 30 * 1000),
  ];
}
function stopTimers() {
  timers.forEach((t) => window.clearInterval(t));
  timers = [];
}

function onVisibility() {
  if (state.status === "idle" || state.preview) return;
  const hidden = document.visibilityState === "hidden";
  if (state.locationSource === "foreground") {
    // The foreground watch can't record in the background: count it as unrecorded.
    if (hidden && !state.hiddenSince && state.status === "active") {
      set({ hiddenSince: Date.now() });
      addEvent("pause", { reason: "background" });
    } else if (!hidden && state.hiddenSince) {
      set({ unrecordedMs: state.unrecordedMs + (Date.now() - state.hiddenSince), hiddenSince: null });
      addEvent("resume", { reason: "foreground" });
    }
  }
  if (!hidden) {
    void drainSource();
    void syncNow();
  }
}

// ---------------------------------------------------------------- public API
export function getSessionState(): SessionState {
  return state;
}

/** The session's depth model (for drawing map layers); null if the lake has none. */
export function getSessionDepthModel(): DepthModel | null {
  return model;
}

export function subscribeSession(fn: (s: SessionState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export type StartOutcome = { ok: true } | { ok: false; reason: "denied" | "unavailable" | "busy" };

/**
 * Start a session. `at` is where the angler is (first fix or map point) and
 * decides which depth map, if any, applies.
 */
export async function startSession(identity: SessionIdentity, at: LatLng): Promise<StartOutcome> {
  if (state.status === "active" || state.status === "paused") return { ok: false, reason: "busy" };
  const src = createLocationSource();
  const now = Date.now();
  anchor = at;
  state = { ...initial(), status: "active", id: uuid(), account: getAccount(), identity, startedAt: now, locationSource: src.kind };
  source = src;
  const res = await src.start((f) => onFix(f), onStill);
  if (!res.ok) {
    source = null;
    state = { ...initial(), error: res.error };
    emit();
    return { ok: false, reason: res.error };
  }
  set({ precise: res.precise });
  addEvent("start", { identity: { ...identity, outline: undefined }, location_source: src.kind, lat: at.lat, lng: at.lng }, now);
  queueHeader(false);
  startTimers();
  void setAwakeReason("session", true);
  void loadDepthFor(at);
  void refreshWeather();
  void syncNow();
  return { ok: true };
}

/** Finder layout preview at a map point without GPS, recording or sync (testing at home). */
export async function startPreview(identity: SessionIdentity, at: LatLng): Promise<void> {
  if (state.status === "active" || state.status === "paused") return;
  anchor = at;
  state = { ...initial(), status: "active", preview: true, id: "preview", identity, startedAt: Date.now() };
  emit();
  await loadDepthFor(at);
  void refreshWeather(false);
  // The lake's own point can be land or off the chart: start on the nearest charted water instead
  const off = model && !((model.depthAt(at.lng, at.lat)?.depthFt ?? 0) > 0);
  setPreviewPoint((off && model?.nearestWater(at.lng, at.lat)) || at);
}

/** Preview only: move the virtual angler (e.g. to the map center). */
export function setPreviewPoint(p: LatLng) {
  if (!state.preview) return;
  onFix({ ts: Date.now(), lat: p.lat, lng: p.lng, acc: 5, speed: null, course: null });
}

export function pauseSession() {
  if (state.status !== "active" || state.preview) return;
  set({ status: "paused", pausedAt: Date.now() });
  addEvent("pause", { reason: "manual" });
  queueHeader(false);
}

export function resumeSession() {
  if (state.status !== "paused") return;
  const pausedMs = state.pausedMs + (state.pausedAt ? Date.now() - state.pausedAt : 0);
  set({ status: "active", pausedAt: null, pausedMs, leftLake: false, offLakeCount: 0 });
  addEvent("resume", { reason: "manual" });
  queueHeader(false);
}

/** End the session. `at`: when it really ended (the angler left the lake), else now. */
export async function endSession(opts: { at?: number; reason?: "left_lake" } = {}): Promise<void> {
  if (state.status === "idle" || state.status === "ended") return;
  stopTimers();
  if (state.preview) {
    model = null;
    state = initial();
    emit();
    return;
  }
  const rest = source ? await source.stop() : [];
  rest.sort((a, b) => a.ts - b.ts).forEach((f) => onFix(f, false));
  void setAwakeReason("session", false);   // re-applies Cast Guide's hold, if any (native stop() cleared it)
  source = null;
  const now = opts.at ?? (state.lastFix && state.recoverable ? state.lastFix.ts : Date.now());
  const pausedMs = state.pausedMs + (state.pausedAt ? now - state.pausedAt : 0);
  const unrecordedMs = state.unrecordedMs + (state.hiddenSince ? now - state.hiddenSince : 0);
  state = { ...state, status: "ended", endedAt: now, pausedAt: null, pausedMs, hiddenSince: null, unrecordedMs, recoverable: false,
    endedReason: opts.reason ?? null };
  addEvent("end", { ...durations(now), distance_m: Math.round(state.distanceM), ...(opts.reason ? { reason: opts.reason } : {}) }, now);
  queueHeader(true);
  emit();
  await syncNow();
}

/** End the trip and delete it: its time and track go, on the phone now and on the server as soon as
 *  there's signal. Catches logged on it and spots saved on it are their own records and stay. */
export async function deleteSession(): Promise<void> {
  if (state.status === "idle") return;
  if (state.preview) return endSession();
  const id = state.id!, account = owner();
  stopTimers();
  if (source) await source.stop();       // also clears the fixes the recorder was holding
  void setAwakeReason("session", false);
  source = null;
  model = null;
  anchor = null;
  writeQueue([...readQueue().filter((i) => i.sessionId !== id), { kind: "delete", sessionId: id, account }]);
  state = { ...initial(), pendingSync: readQueue().length };
  emit();
  void syncNow();
}

/** Clear an ended session from the UI (its data stays queued until synced). */
export function dismissEndedSession() {
  if (state.status !== "ended") return;
  model = null;
  anchor = null;
  state = { ...initial(), pendingSync: readQueue().length };
  emit();
}

export function dismissLeftLake() {
  set({ leftLake: false, offLakeCount: -999 });   // don't ask again this session
}

export function dismissNamePrompt() {
  set({ nameDismissed: true });
}

/** After Lake Builder saves an outline for this session's water. */
export function setSessionIdentity(identity: SessionIdentity) {
  if (state.status === "idle") return;
  set({ identity: { ...identity, source: "named" } });
  queueHeader(false);
  void syncNow();
}

/** Screen-on preference while a session runs (native only). */
export async function setSessionKeepAwake(on: boolean) {
  if (source) await setAwakeReason("session", on);
}

export function recordCatch(catchId: string) {
  addEvent("catch", { catch_id: catchId });
}

export function recordPlanOpen(planId: string, planDate?: string) {
  addEvent("plan_open", { plan_id: planId, plan_date: planDate ?? null });
}

/**
 * Session link for a catch logged during a session. Deliberately no depth:
 * depth under the angler isn't where the fish bit. Position depth at catch time
 * stays in the session track (by timestamp) for analysis labeled as such.
 */
export function catchContext(): { session_id: string } | null {
  if (state.preview || !state.id || (state.status !== "active" && state.status !== "paused")) return null;
  return { session_id: state.id };
}

/** Resume after a relaunch (UI shows the prompt when state.recoverable). */
export async function resumeRecovered(): Promise<StartOutcome> {
  if (!state.recoverable) return { ok: false, reason: "busy" };
  const src = createLocationSource();
  source = src;
  // Time between the last fix and now wasn't recorded.
  const gapStart = state.lastFix?.ts ?? Date.now();
  set({ recoverable: false, unrecordedMs: state.unrecordedMs + Math.max(0, Date.now() - gapStart), locationSource: src.kind });
  await drainSource();   // fixes the native plugin saved before the app was killed
  const res = await src.start((f) => onFix(f), onStill);
  if (!res.ok) {
    source = null;
    return { ok: false, reason: res.error };
  }
  addEvent("resume", { reason: "relaunch" });
  startTimers();
  void setAwakeReason("session", true);
  const at = state.lastFix || anchor;
  if (at) void loadDepthFor(at);
  void refreshWeather();
  void syncNow();
  return { ok: true };
}

// ---------------------------------------------------------------- boot
let booted = false;

/** Call once at startup: restores an interrupted session and resumes syncing. */
export function initSessionService() {
  if (booted || typeof window === "undefined") return;
  booted = true;
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", () => void syncNow());
  try {
    const raw = localStorage.getItem(LS_STATE);
    if (raw) {
      const saved = JSON.parse(raw) as SessionState;
      if (saved.status === "active" || saved.status === "paused") {
        const last = saved.lastFix?.ts ?? saved.startedAt ?? 0;
        state = { ...initial(), ...saved, recoverable: true, preview: false };
        anchor = saved.lastFix ?? null;
        if (Date.now() - last > RESUME_WINDOW_MS) void endSession();   // too old: end at the last fix
      } else if (saved.status === "ended") {
        state = { ...initial(), ...saved };
      }
    }
  } catch {
    /* corrupt state: start clean */
  }
  state.pendingSync = readQueue().length;
  emit();
  if (state.pendingSync) void syncNow();
}
