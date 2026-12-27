// src/lib/session-auth.ts
//
// Attaches the caller's identity to API requests that need it.
//
// The server used to trust the email in /mobile-auth request bodies, so anyone
// who knew an email could read or delete that person's data. It now checks a
// signed session token (see apps/api/app/services/session_tokens.py).
//
// Rather than edit ~30 call sites, one fetch interceptor adds
// `Authorization: Bearer <token>` to requests for our API's /mobile-auth/*
// and /plan/generate routes. It never overrides a header a caller already set.
//   - Native: the Clarity token from sign-in (Preferences), refreshed weekly;
//     installs signed in before tokens existed get one via /session-token.
//   - Web: the Clerk session token (the server accepts Clerk for these routes).
// A 401 on native triggers one token re-issue and a single retry.

import { isNativePlatform, getApiBaseUrl } from "@/lib/platform";
import { getAuth, updateToken } from "@/lib/nativeAuthStorage";

const NO_AUTH_ROUTES = [
  "/mobile-auth/apple-sign-in",
  "/mobile-auth/sign-in",
  "/mobile-auth/sign-up",
  "/mobile-auth/send-verification",
  "/mobile-auth/verify-code",
  "/mobile-auth/session-token",
];
const REFRESH_AFTER_S = 7 * 24 * 3600;

let installed = false;
let cachedToken: string | null = null;
let inflight: Promise<string | null> | null = null;
let nativeFetch: typeof fetch;

type Claims = { exp?: number; iat?: number; email?: string };

function claims(token: string | null): Claims | null {
  if (!token || token.split(".").length !== 3) return null;
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "=")));
  } catch {
    return null;
  }
}

function needsAuth(url: string): boolean {
  const base = getApiBaseUrl();
  if (!base || !url.startsWith(base)) return false;
  const path = url.slice(base.length).split("?")[0];
  if (NO_AUTH_ROUTES.some((r) => path.startsWith(r))) return false;
  return path.startsWith("/mobile-auth/") || path.startsWith("/plan/generate");
}

/** Remember a token from sign-in (also persisted by NativeAuthContext). */
export function setSessionToken(token: string | null): void {
  cachedToken = token || null;
}

async function issueFromStoredAccount(): Promise<string | null> {
  const auth = await getAuth();
  if (!auth.userEmail || !auth.userId) return null;
  try {
    const res = await nativeFetch(`${getApiBaseUrl()}/mobile-auth/session-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: auth.userEmail, user_id: auth.userId }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.token || null;
  } catch {
    return null;
  }
}

async function refresh(token: string): Promise<string | null> {
  try {
    const res = await nativeFetch(`${getApiBaseUrl()}/mobile-auth/refresh-token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return (await res.json())?.token || null;
  } catch {
    return null;
  }
}

/**
 * A usable token for this install (native), or null. Refreshes week-old tokens
 * and re-issues expired/missing ones. `force` re-issues even if it looks valid.
 */
export async function ensureSessionToken(force = false): Promise<string | null> {
  if (!isNativePlatform()) return null;
  if (inflight) return inflight;
  inflight = (async () => {
    if (!cachedToken) cachedToken = (await getAuth()).token || null;
    const now = Date.now() / 1000;
    const c = claims(cachedToken);
    let next: string | null = null;
    if (!force && c?.exp && c.exp > now + 60) {
      if (c.iat && now - c.iat > REFRESH_AFTER_S) next = await refresh(cachedToken!);
      if (!next) return cachedToken;
    } else {
      next = (cachedToken && c?.exp && c.exp > now ? await refresh(cachedToken) : null) ||
        (await issueFromStoredAccount());
    }
    if (next) {
      cachedToken = next;
      await updateToken(next);
    }
    return cachedToken;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function webToken(): Promise<string | null> {
  try {
    const clerk = (window as any).Clerk;
    return (await clerk?.session?.getToken?.()) || null;
  } catch {
    return null;
  }
}

function withAuth(input: RequestInfo | URL, init: RequestInit | undefined, token: string): [RequestInfo | URL, RequestInit] {
  const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
  if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  return [input, { ...(init || {}), headers }];
}

/** Install once at startup (before React renders). */
export function installSessionAuth(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!needsAuth(url)) return nativeFetch(input, init);

    const token = isNativePlatform() ? await ensureSessionToken() : await webToken();
    if (!token) return nativeFetch(input, init); // server allows this during rollout
    const res = await nativeFetch(...withAuth(input, init, token));

    if (res.status === 401 && isNativePlatform()) {
      const fresh = await ensureSessionToken(true);
      if (fresh && fresh !== token) return nativeFetch(...withAuth(input, init, fresh));
    }
    return res;
  };
}
