// src/lib/account-scope.ts
/**
 * Which account the data on this device belongs to.
 *
 * Catches, the offline queue, drafts, last-used defaults, the home lake and the
 * last plan are stored per account (`<key>:<email>`), so two people signing in
 * on one phone never see or upload each other's data. Unsent work stays with its
 * owner across sign-out and syncs when they sign back in.
 *
 * The account is known synchronously at startup (remembered from the last
 * sign-in), so an offline launch on the water still shows the cached catches
 * at once. The auth layer confirms or clears it via setAccount().
 *
 * Waypoints already keep one blob per account (lib/waypoints.ts).
 */

const LAST_ACCOUNT_KEY = "bc_account";

/** Old unscoped keys holding unsent or chosen data: handed to the first account seen after upgrade. */
const LEGACY_MOVE = ["offline_catches", "bc_last_catch_defaults", "bc_home_lake_id", "aiq_last_plan_url", "aiq_last_plan_lake"];
/** Old unscoped keys that are only a copy of server data: dropped (refetched). */
const LEGACY_DROP = ["bc_api_catches_cache", "bc_catch_form_draft"];

function normalize(email: string | null | undefined): string | null {
  const e = (email || "").trim().toLowerCase();
  return e || null;
}

function ls(): Storage | null {
  try {
    // Some runtimes expose a placeholder localStorage without the Storage methods
    return typeof localStorage !== "undefined" && typeof localStorage?.getItem === "function" ? localStorage : null;
  } catch {
    return null;
  }
}

let current: string | null = normalize(ls()?.getItem(LAST_ACCOUNT_KEY));
const listeners = new Set<(account: string | null, previous: string | null) => void>();

export function getAccount(): string | null {
  return current;
}

/** `<base>:<account>`, or null when nobody is signed in (nothing should be read or written). */
export function scopedKey(base: string, account: string | null = current): string | null {
  return account ? `${base}:${account}` : null;
}

export function readScoped(base: string): string | null {
  const key = scopedKey(base);
  if (!key) return null;
  try {
    return ls()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Returns false if nothing was written (no account, or storage full). */
export function writeScoped(base: string, value: string): boolean {
  const key = scopedKey(base);
  if (!key) return false;
  try {
    ls()?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeScoped(base: string, account: string | null = current): void {
  const key = scopedKey(base, account);
  if (!key) return;
  try {
    ls()?.removeItem(key);
  } catch {
    /* ignore */
  }
}

const UNASSIGNED = "__unassigned";

/**
 * Key for unsent work. Normally the account's own key; if a catch is saved in
 * the moment before the account is known, it waits under an unassigned key and
 * goes to the next account that signs in. Unsent work is never dropped.
 */
export function queueKey(base: string): string {
  return scopedKey(base) ?? `${base}:${UNASSIGNED}`;
}

/** One-time move of pre-scoping keys to the account that signs in first. */
export function migrateLegacy(account: string): void {
  const store = ls();
  if (!store) return;
  try {
    for (const source of [...LEGACY_MOVE, `offline_catches:${UNASSIGNED}`]) {
      const base = source.split(":")[0];
      const old = store.getItem(source);
      if (old === null) continue;
      const key = `${base}:${account}`;
      if (base === "offline_catches") {
        // Never lose unsent catches: append to anything already scoped
        const mine = JSON.parse(store.getItem(key) || "[]");
        const legacy = JSON.parse(old || "[]");
        const ids = new Set(mine.map((e: { id: string }) => e.id));
        store.setItem(key, JSON.stringify([...mine, ...legacy.filter((e: { id: string }) => !ids.has(e.id))]));
      } else if (store.getItem(key) === null) {
        store.setItem(key, old);
      }
      store.removeItem(source);
    }
    for (const base of LEGACY_DROP) store.removeItem(base);
  } catch {
    /* storage unavailable or corrupt legacy value: leave it for next launch */
  }
}

/**
 * Called by the auth layer: the confirmed signed-in email, or null once it's
 * known nobody is signed in. Don't call while auth is still loading.
 */
export function setAccount(email: string | null | undefined): void {
  const next = normalize(email);
  if (next) migrateLegacy(next);
  if (next === current) return;
  const previous = current;
  current = next;
  try {
    if (next) ls()?.setItem(LAST_ACCOUNT_KEY, next);
    else ls()?.removeItem(LAST_ACCOUNT_KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => {
    try {
      fn(next, previous);
    } catch {
      /* a listener bug must not block sign-in */
    }
  });
}

export function onAccountChange(fn: (account: string | null, previous: string | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A new id for one catch save (sent as client_id; the server returns the same row on retry). */
export function newClientId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && "randomUUID" in c) return "c_" + c.randomUUID().replace(/-/g, "");
  return "c_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
}

/** Catches and session data saved on this phone for the signed-in account but not uploaded yet. */
export function unsentCount(): { catches: number; sessionItems: number } {
  const acct = current;
  const store = ls();
  if (!acct || !store) return { catches: 0, sessionItems: 0 };
  try {
    const catches = JSON.parse(store.getItem(`offline_catches:${acct}`) || "[]").length;
    const queue: { account?: string }[] = JSON.parse(store.getItem("bc_session_queue_v1") || "[]");
    return { catches, sessionItems: queue.filter((i) => !i.account || i.account === acct).length };
  } catch {
    return { catches: 0, sessionItems: 0 };
  }
}

/** Ask before signing out with unsent work. It's kept, not lost; this just says so. */
export function confirmSignOut(): boolean {
  const { catches, sessionItems } = unsentCount();
  if (!catches && !sessionItems) return true;
  const what = catches
    ? `${catches} catch${catches === 1 ? "" : "es"} ${catches === 1 ? "hasn't" : "haven't"} uploaded yet`
    : "Your last fishing session hasn't finished uploading";
  try {
    return window.confirm(`${what}. ${catches === 1 || !catches ? "It stays" : "They stay"} on this phone and upload when you sign back in. Sign out?`);
  } catch {
    return true;
  }
}

/** After the account is deleted: remove everything this phone kept for it (cached catches,
 *  waters, drafts, queues). Keys are scoped as "<base>:<account>". */
export function forgetAccountOnDevice(account: string | null = current): number {
  if (!account) return 0;
  let n = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.endsWith(`:${account}`)) keys.push(k);
    }
    for (const k of keys) { localStorage.removeItem(k); n++; }
  } catch {
    /* storage blocked */
  }
  return n;
}
