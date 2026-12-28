// src/lib/my-waters.ts
/**
 * My Waters and the lake being viewed (Clarity 2.0, Slice 2).
 *
 * Separate pieces of "lake context", never mixed:
 *   - home        the angler's designated home water (server: PUT /my-waters/home)
 *   - saved       their saved waters, in their order (server)
 *   - temporary   waters opened from the Explore map: shown beside the lake that
 *                 was open, until saved or dismissed (this session only)
 *   - recent      waters recently explored, for finding them again (this device)
 *   - current     the water the Explore pager is showing
 * Map selection, a plan's water and the Fish session's water live in their own
 * modules; browsing here never changes them, and never changes home.
 *
 * Per account (lib/account-scope): the saved list is cached for offline launch;
 * an answer that arrives after the account changed is dropped.
 */

import { useSyncExternalStore } from "react";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount, onAccountChange, readScoped, writeScoped } from "@/lib/account-scope";

export type WaterType = "known" | "custom" | "usgs";

export type Water = {
  lake_type: WaterType;
  lake_id: string;
  lake_key: string | null;
  name: string;
  city?: string | null;
  state?: string | null;
  lat?: number | null;
  lng?: number | null;
  bbox?: number[] | null;
  acres?: number | null;
  has_outline?: boolean;
  outline?: number[][] | null;     // simplified shoreline [[lng, lat], ...] (catalog and custom lakes)
  catch_count?: number;
  is_home?: boolean;
  position?: number | null;
  missing?: boolean;
};

export type CarouselItem = Water & { key: string; kind: "home" | "saved" | "temporary" };

type State = {
  account: string | null;
  saved: Water[];
  loaded: boolean;            // server answered at least once for this account
  offline: boolean;           // showing the cached copy because the server didn't answer
  temporary: { water: Water; afterKey: string | null }[];
  recent: Water[];
  currentKey: string | null;
};

const CACHE_KEY = "bc_my_waters";
const RECENT_KEY = "bc_recent_waters";
const LEGACY_HOME_KEY = "bc_home_lake_id";       // map screen's home (favorite lake_id), kept in step
const MAX_RECENT = 20;

export const waterKey = (w: Pick<Water, "lake_key" | "lake_type" | "lake_id">): string =>
  w.lake_key || `${w.lake_type}:${w.lake_id}`;

function readJson<T>(base: string, fallback: T): T {
  try {
    const raw = readScoped(base);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function fresh(account: string | null): State {
  return {
    account,
    saved: account ? readJson<Water[]>(CACHE_KEY, []) : [],
    loaded: false,
    offline: false,
    temporary: [],
    recent: account ? readJson<Water[]>(RECENT_KEY, []) : [],
    currentKey: null,
  };
}

let state: State = fresh(getAccount());
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

onAccountChange((next) => {
  state = fresh(next);
  listeners.forEach((fn) => fn());
});

export function getMyWatersState(): State {
  return state;
}

export function subscribeMyWaters(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useMyWaters(): State {
  return useSyncExternalStore(subscribeMyWaters, getMyWatersState, getMyWatersState);
}

// ---------------------------------------------------------------- derived
export function homeWater(s: State = state): Water | null {
  return s.saved.find((w) => w.is_home) || null;
}

/**
 * Pager order: home first, then saved waters in the angler's order, with each
 * temporary water placed right after the page it was opened from.
 */
export function carousel(s: State = state): CarouselItem[] {
  const home = homeWater(s);
  const savedKeys = new Set(s.saved.map(waterKey));
  const base: CarouselItem[] = [
    ...(home ? [{ ...home, key: waterKey(home), kind: "home" as const }] : []),
    ...s.saved.filter((w) => !w.is_home).map((w) => ({ ...w, key: waterKey(w), kind: "saved" as const })),
  ];
  const out = [...base];
  for (const t of s.temporary) {
    const key = waterKey(t.water);
    if (savedKeys.has(key) || out.some((i) => i.key === key)) continue;
    const at = t.afterKey ? out.findIndex((i) => i.key === t.afterKey) : -1;
    const item: CarouselItem = { ...t.water, key, kind: "temporary" };
    if (at >= 0) out.splice(at + 1, 0, item);
    else out.push(item);
  }
  return out;
}

/** The page to show: the current one if it still exists, else home, else the first. */
export function currentItem(s: State = state): CarouselItem | null {
  const items = carousel(s);
  return items.find((i) => i.key === s.currentKey) || items.find((i) => i.kind === "home") || items[0] || null;
}

// ---------------------------------------------------------------- server
const base = () => getApiBaseUrl();
const emailParam = () => {
  const a = getAccount();
  return a && !a.startsWith("id:") ? a : undefined;
};

async function call(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${base()}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      detail = (await res.json()).detail || detail;
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error(detail), { status: res.status });
  }
  return res.json();
}

function applyServer(account: string | null, waters: Water[]) {
  if (account !== getAccount()) return;              // signed out/in while the request was out
  writeScoped(CACHE_KEY, JSON.stringify(waters));
  set({ saved: waters, loaded: true, offline: false });
}

/** Load saved waters. Keeps the cached copy (flagged offline) if the server can't be reached. */
export async function loadMyWaters(): Promise<void> {
  const account = getAccount();
  if (!account) return;
  try {
    const q = emailParam() ? `?email=${encodeURIComponent(emailParam()!)}` : "";
    const data = await call(`/mobile-auth/my-waters${q}`);
    applyServer(account, data.waters || []);
    await migrateLocalHome(account);
  } catch {
    if (account === getAccount()) set({ offline: true });
  }
}

/**
 * One-time: home used to live only on the phone (the map's bc_home_lake_id, a
 * favorite's lake_id). If the server has no home yet and that water is saved,
 * make it the home on the server.
 */
async function migrateLocalHome(account: string): Promise<void> {
  if (homeWater()) return;
  const localId = readScoped(LEGACY_HOME_KEY);
  if (!localId) return;
  const match = state.saved.find((w) => w.lake_id === localId);
  if (match) await setHome(match).catch(() => undefined);
  void account;
}

/** Make a saved water the home water (null clears). The map screen's home follows. */
export async function setHome(w: Water | null): Promise<void> {
  const account = getAccount();
  const before = state.saved;
  set({
    saved: state.saved.map((x) => ({ ...x, is_home: !!w && waterKey(x) === waterKey(w) })),
  });
  try {
    const data = await call("/mobile-auth/my-waters/home", {
      method: "PUT",
      body: JSON.stringify({ email: emailParam(), lake_type: w?.lake_type ?? null, lake_id: w?.lake_id ?? null }),
    });
    applyServer(account, data.waters || []);
    if (w) writeScoped(LEGACY_HOME_KEY, w.lake_id);
  } catch (e) {
    if (account === getAccount()) set({ saved: before });
    throw e;
  }
}

/** Save the angler's order of saved waters (home stays first in the pager regardless). */
export async function setOrder(waters: Water[]): Promise<void> {
  const account = getAccount();
  const before = state.saved;
  set({ saved: waters });
  try {
    const data = await call("/mobile-auth/my-waters/order", {
      method: "PUT",
      body: JSON.stringify({ email: emailParam(), items: waters.map((w) => ({ lake_type: w.lake_type, lake_id: w.lake_id })) }),
    });
    applyServer(account, data.waters || []);
  } catch (e) {
    if (account === getAccount()) set({ saved: before });
    throw e;
  }
}

/** Save a water (heart). Free-account limits are enforced by the server, as today. */
export async function saveWater(w: Water): Promise<void> {
  const res = await call("/mobile-auth/add-favorite", {
    method: "POST",
    body: JSON.stringify({ email: emailParam(), user_id: "", lake_id: w.lake_id, lake_type: w.lake_type,
      lat: w.lat ?? undefined, lng: w.lng ?? undefined }),
  });
  // The server answers 200 + success:false for refusals (e.g. the free saved-water limit)
  if (res && res.success === false) {
    const limit = /upgrade|free users/i.test(res.error || "");
    throw Object.assign(new Error(res.error || "Couldn't save this water."), { code: limit ? "limit" : "refused" });
  }
  set({ temporary: state.temporary.filter((t) => waterKey(t.water) !== waterKey(w)) });
  await loadMyWaters();
}

/** Remove from saved. Catches, plans, maps and waypoints on it are untouched. */
export async function unsaveWater(w: Water): Promise<void> {
  const res = await call("/mobile-auth/remove-favorite", {
    method: "POST",
    body: JSON.stringify({ email: emailParam(), user_id: "", lake_id: w.lake_id, lake_type: w.lake_type }),
  });
  if (res && res.success === false) throw new Error(res.error || "Couldn't remove this water.");
  await loadMyWaters();
}

// ---------------------------------------------------------------- browsing (never changes home)
export function setCurrent(key: string | null): void {
  if (key !== state.currentKey) set({ currentKey: key });
}

/** Open a water from the Explore map: a temporary page beside the current one. */
export function scout(w: Water): string {
  const key = waterKey(w);
  const savedHit = state.saved.find((x) => waterKey(x) === key);
  const recent = [w, ...state.recent.filter((r) => waterKey(r) !== key)].slice(0, MAX_RECENT);
  writeScoped(RECENT_KEY, JSON.stringify(recent));
  if (savedHit) {
    set({ recent, currentKey: key });
    return key;
  }
  const afterKey = currentItem()?.key ?? null;
  set({
    recent,
    temporary: [...state.temporary.filter((t) => waterKey(t.water) !== key), { water: w, afterKey }],
    currentKey: key,
  });
  return key;
}

/** The Explore map selected a water: recent + current, no temporary page (map-first Explore). */
export function remember(w: Water): string {
  const key = waterKey(w);
  const recent = [w, ...state.recent.filter((r) => waterKey(r) !== key)].slice(0, MAX_RECENT);
  writeScoped(RECENT_KEY, JSON.stringify(recent));
  set({ recent, currentKey: key });
  return key;
}

/** A water by key from saved, temporary or recent waters (saved wins: it's the fresher record). */
export function findWater(key: string | null, s: State = state): Water | null {
  if (!key) return null;
  return s.saved.find((w) => waterKey(w) === key)
    || s.temporary.find((t) => waterKey(t.water) === key)?.water
    || s.recent.find((w) => waterKey(w) === key) || null;
}

/** Close a temporary page: back to the page it was opened from. Nothing is deleted. */
export function dismissTemporary(key: string): void {
  const t = state.temporary.find((x) => waterKey(x.water) === key);
  set({
    temporary: state.temporary.filter((x) => waterKey(x.water) !== key),
    currentKey: state.currentKey === key ? t?.afterKey ?? null : state.currentKey,
  });
}

/** Test hook. */
export function __resetMyWatersForTests(patch: Partial<State> = {}): void {
  state = { ...fresh(getAccount()), ...patch };
}
