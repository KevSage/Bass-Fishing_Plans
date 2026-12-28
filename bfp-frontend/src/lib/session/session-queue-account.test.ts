import { beforeEach, describe, expect, it, vi } from "vitest";

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const A = "angler.a@example.com";
const B = "angler.b@example.com";
const ev = (sessionId: string, account?: string) => ({
  kind: "event", sessionId, ...(account ? { account } : {}),
  event: { id: `e_${sessionId}_${account ?? "legacy"}`, type: "catch", ts: "2026-12-20T12:00:00.000Z", schema_version: 1, payload: {} },
});
const hdr = (sessionId: string, account?: string) => ({
  kind: "header", sessionId, ...(account ? { account } : {}), withTrack: false, body: { status: "ended" },
});

let store: MemoryStorage;
let sent: string[];

beforeEach(() => {
  store = new MemoryStorage();
  sent = [];
  (globalThis as any).localStorage = store;
  (globalThis as any).fetch = vi.fn(async (url: string) => {
    sent.push(String(url).replace(/^.*\/mobile-auth\//, ""));
    return { ok: true, status: 200, json: async () => ({}) };
  });
});

async function load() {
  vi.resetModules();
  const scope = await import("../account-scope");
  const svc = await import("./session-service");
  return { scope, svc };
}

describe("session upload queue belongs to the account that recorded it", () => {
  it("B never uploads A's session; A's items wait and go when A returns", async () => {
    store.setItem("bc_session_queue_v1", JSON.stringify([ev("SA", A), hdr("SA", A), ev("SB", B), hdr("SB", B)]));
    const { scope, svc } = await load();

    scope.setAccount(B);
    await svc.syncNow();
    expect(sent.some((u) => u.includes("SA"))).toBe(false);
    expect(sent.some((u) => u.includes("SB"))).toBe(true);
    const left = JSON.parse(store.getItem("bc_session_queue_v1")!);
    expect(left.every((i: any) => i.account === A)).toBe(true);

    sent = [];
    scope.setAccount(A);
    await svc.syncNow();
    expect(sent.some((u) => u.includes("SA"))).toBe(true);
    expect(JSON.parse(store.getItem("bc_session_queue_v1")!)).toEqual([]);
  });

  it("nothing uploads while nobody is signed in", async () => {
    store.setItem("bc_session_queue_v1", JSON.stringify([ev("SA", A), hdr("SA", A)]));
    const { svc } = await load();
    await svc.syncNow();
    expect(sent).toEqual([]);
  });

  it("items queued by older builds (no account) still upload", async () => {
    store.setItem("bc_session_queue_v1", JSON.stringify([ev("SL"), hdr("SL")]));
    const { scope, svc } = await load();
    scope.setAccount(A);
    await svc.syncNow();
    expect(sent.some((u) => u.includes("SL"))).toBe(true);
  });
});
