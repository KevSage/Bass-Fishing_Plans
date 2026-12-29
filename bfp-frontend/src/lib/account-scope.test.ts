import { beforeEach, describe, expect, it, vi } from "vitest";
import { isOnServer } from "./catch-local";

// Node has no localStorage: a minimal in-memory one, fresh per test
class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()]; }
}

let store: MemoryStorage;

async function load() {
  vi.resetModules();
  return import("./account-scope");
}

beforeEach(() => {
  store = new MemoryStorage();
  (globalThis as any).localStorage = store;
  (globalThis as any).window = { confirm: () => true };
});

const A = "angler.a@example.com";
const B = "angler.b@example.com";

describe("account scope", () => {
  it("nothing is read or written before anyone is signed in", async () => {
    const s = await load();
    expect(s.getAccount()).toBeNull();
    expect(s.writeScoped("bc_api_catches_cache", "[1]")).toBe(false);
    expect(s.readScoped("bc_api_catches_cache")).toBeNull();
  });

  it("each account has its own copy; switching shows only the new account's", async () => {
    const s = await load();
    s.setAccount(A);
    s.writeScoped("bc_api_catches_cache", '["a-catch"]');
    s.setAccount(B);
    expect(s.readScoped("bc_api_catches_cache")).toBeNull();
    s.writeScoped("bc_api_catches_cache", '["b-catch"]');
    s.setAccount(A);
    expect(s.readScoped("bc_api_catches_cache")).toBe('["a-catch"]');
  });

  it("the account is remembered for an offline launch, and cleared by sign-out", async () => {
    let s = await load();
    s.setAccount("Angler.A@Example.com ");
    s = await load();                       // relaunch
    expect(s.getAccount()).toBe(A);
    s.setAccount(null);
    s = await load();
    expect(s.getAccount()).toBeNull();
  });

  it("upgrade: unsent catches and choices move to the first account; server copies are dropped", async () => {
    store.setItem("offline_catches", JSON.stringify([{ id: "offline-1" }]));
    store.setItem("bc_home_lake_id", "fav_123");
    store.setItem("bc_api_catches_cache", "[]");
    const s = await load();
    s.setAccount(A);
    expect(JSON.parse(store.getItem(`offline_catches:${A}`)!)).toEqual([{ id: "offline-1" }]);
    expect(store.getItem(`bc_home_lake_id:${A}`)).toBe("fav_123");
    expect(store.getItem("offline_catches")).toBeNull();
    expect(store.getItem("bc_api_catches_cache")).toBeNull();
    s.setAccount(B);                        // the second account gets nothing of A's
    expect(store.getItem(`offline_catches:${B}`)).toBeNull();
  });

  it("a catch saved before the account is known waits, then joins the next account without losing any", async () => {
    const s = await load();
    store.setItem(s.queueKey("offline_catches"), JSON.stringify([{ id: "offline-early" }]));
    store.setItem(`offline_catches:${A}`, JSON.stringify([{ id: "offline-old" }]));
    s.setAccount(A);
    const ids = JSON.parse(store.getItem(`offline_catches:${A}`)!).map((e: any) => e.id).sort();
    expect(ids).toEqual(["offline-early", "offline-old"]);
  });

  it("listeners hear sign-in, switch and sign-out once each", async () => {
    const s = await load();
    const seen: [string | null, string | null][] = [];
    s.onAccountChange((next, prev) => seen.push([next, prev]));
    s.setAccount(A);
    s.setAccount(A);
    s.setAccount(B);
    s.setAccount(null);
    expect(seen).toEqual([[A, null], [B, A], [null, B]]);
  });

  it("unsent work counts only the signed-in account's items", async () => {
    const s = await load();
    s.setAccount(A);
    store.setItem(`offline_catches:${A}`, JSON.stringify([{ id: "1" }, { id: "2" }]));
    store.setItem(`offline_catches:${B}`, JSON.stringify([{ id: "3" }]));
    store.setItem("bc_session_queue_v1", JSON.stringify([{ account: A }, { account: B }, {}]));
    expect(s.unsentCount()).toEqual({ catches: 2, sessionItems: 2 });
  });

  it("client ids are unique and accepted by the server's format", async () => {
    const s = await load();
    const ids = new Set(Array.from({ length: 200 }, () => s.newClientId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

describe("matching unsent catches to the server", () => {
  const base = { caughtAt: "2026-12-20T12:10:00.000Z", lakeName: "Hard Labor Creek Reservoir", weight: 3.1 };

  it("matches exactly by client id", () => {
    expect(isOnServer({ ...base, clientId: "c_1" }, [{ ...base, weight: 9, clientId: "c_1" }])).toBe(true);
  });

  it("two fish with identical details but different client ids are different catches", () => {
    expect(isOnServer({ ...base, clientId: "c_1" }, [{ ...base, clientId: "c_2" }])).toBe(false);
  });

  it("older copies without a client id fall back to time + lake + weight", () => {
    expect(isOnServer({ ...base }, [{ ...base, clientId: "c_9" }])).toBe(true);
    expect(isOnServer({ ...base, clientId: "c_1" }, [{ ...base }])).toBe(true);
    expect(isOnServer({ ...base }, [{ ...base, weight: 2 }])).toBe(false);
  });
});

describe("after deleting the account", () => {
  it("forgets only that account's data on this phone", async () => {
    const { forgetAccountOnDevice } = await import("./account-scope");
    localStorage.setItem("bc_catches:gone@example.com", "x");
    localStorage.setItem("bc_my_waters:gone@example.com", "x");
    localStorage.setItem("bc_catches:other@example.com", "keep");
    localStorage.setItem("bc_mapbox_style", "keep");
    expect(forgetAccountOnDevice("gone@example.com")).toBe(2);
    expect(localStorage.getItem("bc_catches:gone@example.com")).toBeNull();
    expect(localStorage.getItem("bc_catches:other@example.com")).toBe("keep");
    expect(localStorage.getItem("bc_mapbox_style")).toBe("keep");
    expect(forgetAccountOnDevice(null)).toBe(0);
  });
});
