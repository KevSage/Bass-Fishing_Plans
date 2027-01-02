// src/lib/waypoints.ts
//
// Private waypoints, offline-first. The phone is the working copy: every
// create/edit/delete is saved on the device immediately and queued; sync is an
// idempotent batch to POST /mobile-auth/waypoints/sync (apps/api/app/routes/waypoints.py)
// whenever there's a connection. The server keeps the newest version of each
// point (by client_updated_at) and sends back what changed elsewhere.
//
// Storage: Capacitor Preferences on the phone (not evicted like WebView
// storage), localStorage on the web. One blob per account, so two accounts on
// one phone never see each other's points.
//
// The Cast Guide target (the waypoint you're fishing toward) lives here too, so
// it survives drift, app kill and restart.

import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { getApiBaseUrl } from "@/lib/platform";
import { getAuth } from "@/lib/nativeAuthStorage";

export const CATEGORIES = [
  { id: "dock", label: "Dock" },
  { id: "laydown", label: "Laydown" },
  { id: "brush", label: "Brush" },
  { id: "grass", label: "Grass" },
  { id: "rock", label: "Rock" },
  { id: "other", label: "Other" },
] as const;
export type Category = (typeof CATEGORIES)[number]["id"];

export const TAGS = ["point", "hump", "channel", "break", "flat", "creek mouth"] as const;

export type Waypoint = {
  id: string;
  lat: number;
  lng: number;
  name: string;
  category: Category;
  tags: string[];
  note: string | null;
  source: "manual" | "gps" | "import" | "track" | "catch";
  source_id: string | null;
  import_id: string | null;
  session_id: string | null;
  lake_type: string;
  lake_id: string | null;
  lake_name: string | null;
  depth_ft: number | null;
  depth_source: string | null;
  observed_at: string | null;
  client_updated_at: string;
  deleted: boolean;
  /** Local only: the server refused this point (shown, not retried). */
  rejected?: string;
};

export type NewWaypoint = Partial<Omit<Waypoint, "id" | "client_updated_at" | "deleted">> & { lat: number; lng: number };

type Blob = { items: Record<string, Waypoint>; pending: string[]; since: number | null; targetId: string | null;
  /** The trip the guide was started on (lib/spot-here.ts); null: picked outside Fish mode. */
  targetTrip?: string | null };

const KEY = (account: string) => `bc_waypoints_v1:${account}`;
const SYNC_DEBOUNCE_MS = 1500;
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

let account: string | null = null;
let blob: Blob = { items: {}, pending: [], since: null, targetId: null };
let loading: Promise<void> | null = null;
let syncing = false;
let lastSyncAt: number | null = null;
let lastSyncOk: boolean | null = null;
let syncTimer: number | null = null;
const listeners = new Set<() => void>();

// ---------------------------------------------------------------- storage
async function readStore(key: string): Promise<string | null> {
  try {
    if (Capacitor.isNativePlatform()) return (await Preferences.get({ key })).value;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** false: storage is full or unavailable. The in-memory copy still works this run. */
async function writeStore(key: string, value: string): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) await Preferences.set({ key, value });
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

let saveChain: Promise<boolean> = Promise.resolve(true);
function persist(): Promise<boolean> {
  if (!account) return Promise.resolve(true);
  const key = KEY(account);
  const value = JSON.stringify(blob);
  return (saveChain = saveChain.then(() => writeStore(key, value)));   // keep writes in order
}

async function currentAccount(): Promise<string> {
  try {
    return ((await getAuth()).userEmail || "anon").toLowerCase();
  } catch {
    return "anon";
  }
}

/** Load the signed-in account's waypoints (again if the account changed). */
export function ensureLoaded(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const acct = await currentAccount();
    if (acct !== account) {
      account = acct;
      const raw = await readStore(KEY(acct));
      let b: Blob | null = null;
      try {
        b = raw ? (JSON.parse(raw) as Blob) : null;
      } catch {
        b = null;
      }
      blob = b && b.items ? { items: b.items, pending: b.pending || [], since: b.since ?? null, targetId: b.targetId ?? null, targetTrip: b.targetTrip ?? null }
        : { items: {}, pending: [], since: null, targetId: null };
      emit();
    }
  })().finally(() => {
    loading = null;
  });
  return loading;
}

// ---------------------------------------------------------------- snapshot
export type WaypointsSnapshot = {
  waypoints: Waypoint[];          // not deleted, oldest first
  target: Waypoint | null;
  targetTrip: string | null;      // the trip its guide was started on
  pending: number;                // changes not yet on the server
  lastSyncAt: number | null;
  lastSyncOk: boolean | null;
};

let snapshot: WaypointsSnapshot = { waypoints: [], target: null, targetTrip: null, pending: 0, lastSyncAt: null, lastSyncOk: null };

function emit() {
  const waypoints = Object.values(blob.items).filter((w) => !w.deleted)
    .sort((a, b) => (a.client_updated_at < b.client_updated_at ? -1 : 1));
  const target = blob.targetId ? blob.items[blob.targetId] : undefined;
  snapshot = {
    waypoints,
    target: target && !target.deleted ? target : null,
    targetTrip: target && !target.deleted ? blob.targetTrip ?? null : null,
    pending: blob.pending.length,
    lastSyncAt,
    lastSyncOk,
  };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (listeners.size === 1) startAutoSync();
  void ensureLoaded();
  return () => {
    listeners.delete(l);
  };
}

export function useWaypoints(): WaypointsSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

export function getWaypoints(): WaypointsSnapshot {
  return snapshot;
}

// ---------------------------------------------------------------- edits
function uuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return "wp-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }
}

/** Strictly increasing ISO time, so two quick edits never share a version. */
let lastStamp = 0;
function stamp(): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

function markPending(id: string) {
  if (!blob.pending.includes(id)) blob.pending.push(id);
}

/** Throws when the phone couldn't keep it, and leaves nothing behind: a spot that's only in memory
 *  would be gone the next time the app opens. */
export async function createWaypoint(w: NewWaypoint): Promise<Waypoint> {
  await ensureLoaded();
  const now = stamp();
  const wp: Waypoint = {
    id: uuid(),
    lat: w.lat,
    lng: w.lng,
    name: (w.name || "").trim() || defaultName(w.category || "other"),
    category: w.category || "other",
    tags: w.tags || [],
    note: w.note ?? null,
    source: w.source || "manual",
    source_id: w.source_id ?? null,
    import_id: w.import_id ?? null,
    session_id: w.session_id ?? null,
    lake_type: w.lake_type || "unidentified",
    lake_id: w.lake_id ?? null,
    lake_name: w.lake_name ?? null,
    depth_ft: w.depth_ft ?? null,
    depth_source: w.depth_source ?? (w.depth_ft != null ? "manual" : null),
    observed_at: w.observed_at ?? now,
    client_updated_at: now,
    deleted: false,
  };
  blob.items[wp.id] = wp;
  markPending(wp.id);
  if (!(await persist())) {
    delete blob.items[wp.id];
    blob.pending = blob.pending.filter((x) => x !== wp.id);
    throw new Error("storage");
  }
  emit();
  scheduleSync();
  return wp;
}

/** Throws when the phone couldn't keep the change; the spot stays as it was. */
export async function updateWaypoint(id: string, patch: Partial<NewWaypoint>): Promise<void> {
  await ensureLoaded();
  const cur = blob.items[id];
  if (!cur || cur.deleted) return;
  const next: Waypoint = { ...cur, ...patch, client_updated_at: stamp() } as Waypoint;
  delete next.rejected;
  if (patch.depth_ft !== undefined && patch.depth_source === undefined) next.depth_source = patch.depth_ft != null ? "manual" : null;
  blob.items[id] = next;
  markPending(id);
  if (!(await persist())) {
    if (blob.items[id] === next) blob.items[id] = cur;
    throw new Error("storage");
  }
  emit();
  scheduleSync();
}

export async function deleteWaypoint(id: string): Promise<void> {
  await ensureLoaded();
  const cur = blob.items[id];
  if (!cur) return;
  blob.items[id] = { ...cur, deleted: true, client_updated_at: stamp() };
  if (blob.targetId === id) blob.targetId = null;
  markPending(id);
  persist();
  emit();
  scheduleSync();
}

export async function setTarget(id: string | null, trip: string | null = null): Promise<void> {
  await ensureLoaded();
  blob.targetId = id && blob.items[id] && !blob.items[id].deleted ? id : null;
  blob.targetTrip = blob.targetId ? trip : null;
  persist();
  emit();
}

function defaultName(cat: Category): string {
  return suggestName(cat);
}

/** "Laydown 3": next number for this type (not counting `exceptId`, the point being named). */
export function suggestName(cat: Category, exceptId?: string): string {
  const label = CATEGORIES.find((c) => c.id === cat)?.label || "Spot";
  const n = Object.values(blob.items).filter((w) => !w.deleted && w.category === cat && w.id !== exceptId).length + 1;
  return cat === "other" ? `Spot ${n}` : `${label} ${n}`;
}

// ---------------------------------------------------------------- sync
type SyncResult = { id: string; result: "created" | "updated" | "deleted" | "stale" | "merged" | "rejected"; waypoint?: Waypoint; error?: string };

export function scheduleSync(delay = SYNC_DEBOUNCE_MS) {
  if (syncTimer != null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    void syncWaypoints();
  }, delay);
}

let autoSyncStarted = false;
function startAutoSync() {
  if (autoSyncStarted || typeof window === "undefined") return;
  autoSyncStarted = true;
  window.addEventListener("online", () => scheduleSync(500));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleSync(500);
  });
  window.setInterval(() => void syncWaypoints(), SYNC_INTERVAL_MS);
  scheduleSync(300);
}

/** Push queued changes and pull changes from other devices. Safe any time. */
export async function syncWaypoints(): Promise<boolean> {
  if (syncing) return false;
  syncing = true;
  try {
    await ensureLoaded();
    const acct = account;
    const sent = blob.pending.map((id) => blob.items[id]).filter(Boolean).map(toWire);
    const sentVersion = new Map(sent.map((w) => [w.id, w.client_updated_at]));
    const res = await fetch(`${getApiBaseUrl()}/mobile-auth/waypoints/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: acct === "anon" ? undefined : acct, since: blob.since, items: sent }),
    }).catch(() => null);
    if (!res || !res.ok) {
      lastSyncOk = false;
      if (res && res.status === 422) {
        // The batch itself was refused: mark the points so they don't retry forever.
        for (const w of sent) if (blob.items[w.id]) blob.items[w.id].rejected = "refused by server";
        blob.pending = blob.pending.filter((id) => !sentVersion.has(id));
        persist();
      }
      return false;
    }
    const data = (await res.json()) as { results: SyncResult[]; changes: Waypoint[]; server_time: number };
    if (account !== acct) return false;          // signed out/in mid-request: drop the answer
    applyResults(data.results || [], sentVersion);
    applyChanges(data.changes || []);
    blob.since = data.server_time;
    lastSyncAt = Date.now();
    lastSyncOk = true;
    persist();
    return true;
  } finally {
    syncing = false;
    emit();
  }
}

function toWire(w: Waypoint) {
  const { rejected: _r, ...rest } = w;
  return rest;
}

function clearPending(id: string) {
  blob.pending = blob.pending.filter((x) => x !== id);
}

/** Exported for tests. */
export function applyResults(results: SyncResult[], sentVersion: Map<string, string>) {
  for (const r of results) {
    const local = blob.items[r.id];
    const unchanged = local && local.client_updated_at === sentVersion.get(r.id);   // not edited during the request
    switch (r.result) {
      case "created":
      case "updated":
        if (unchanged && r.waypoint) blob.items[r.id] = { ...local, lake_type: r.waypoint.lake_type, lake_id: r.waypoint.lake_id, lake_name: r.waypoint.lake_name };
        if (unchanged) clearPending(r.id);
        break;
      case "deleted":
        if (unchanged) {
          clearPending(r.id);
          delete blob.items[r.id];
        }
        break;
      case "stale":
        // The server has a newer version (or a delete): it wins.
        clearPending(r.id);
        if (r.waypoint?.deleted) {
          delete blob.items[r.id];
          if (blob.targetId === r.id) blob.targetId = null;
        } else if (r.waypoint) blob.items[r.id] = r.waypoint;
        break;
      case "merged":
        // Same imported point already on the server under another id: keep that one.
        clearPending(r.id);
        delete blob.items[r.id];
        if (r.waypoint) {
          blob.items[r.waypoint.id] = r.waypoint;
          if (blob.targetId === r.id) blob.targetId = r.waypoint.id;
        }
        break;
      case "rejected":
        clearPending(r.id);
        if (local) blob.items[r.id] = { ...local, rejected: r.error || "refused" };
        break;
    }
  }
}

/** Exported for tests. */
export function applyChanges(changes: Waypoint[]) {
  for (const w of changes) {
    const local = blob.items[w.id];
    if (local && blob.pending.includes(w.id) && local.client_updated_at > w.client_updated_at) continue;   // ours is newer
    if (w.deleted) {
      delete blob.items[w.id];
      clearPending(w.id);
      if (blob.targetId === w.id) blob.targetId = null;
    } else {
      blob.items[w.id] = w;
      if (local && local.client_updated_at <= w.client_updated_at) clearPending(w.id);
    }
  }
}

/** Test hook: replace the in-memory state. */
export function __setStateForTests(b: Blob, acct = "test") {
  blob = b;
  account = acct;
  emit();
}
export function __getStateForTests(): Blob {
  return blob;
}
