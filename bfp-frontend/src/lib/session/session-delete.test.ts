import { beforeEach, describe, expect, it, vi } from "vitest";

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
let online = true;
let calls: { method: string; url: string }[] = [];

beforeEach(() => {
  (globalThis as any).localStorage = new MemoryStorage();
  (globalThis as any).window ??= globalThis;
  online = true;
  calls = [];
  (globalThis as any).fetch = vi.fn(async (url: string, o: any = {}) => {
    if (/\/sessions\//.test(url)) { calls.push({ method: o.method, url }); if (!online) throw new Error("offline"); return { ok: true, status: 200, json: async () => ({}) }; }
    return { ok: false, status: 503, json: async () => ({}) };
  });
});
const LAKE = { lakeType: "known" as const, lakeId: null, lakeName: "Test Lake", source: "selected" as const };
const settle = () => new Promise((r) => setTimeout(r, 20));
async function trip() {
  vi.resetModules();
  const stop = vi.fn(async () => [{ ts: Date.now(), lat: 34.001, lng: -84, acc: 5, speed: 1, course: null }]);
  vi.doMock("./location-source", async (orig) => ({ ...(await orig<object>()), createLocationSource: () => ({
    kind: "native_bg", start: async () => ({ ok: true, precise: true }), drain: async () => [], stop, setKeepAwake: async () => {} }) }));
  vi.doMock("@/lib/nativeAuthStorage", () => ({ getAuth: async () => ({ userEmail: "a@example.com" }) }));
  const svc = await import("./session-service");
  await svc.startSession(LAKE, { lat: 34, lng: -84 });
  await settle();
  return { svc, stop, id: svc.getSessionState().id! };
}

describe("end and delete a trip", () => {
  it("stops recording, clears the trip and deletes it on the server", async () => {
    const { svc, stop, id } = await trip();
    calls = [];
    await svc.deleteSession();
    await settle();
    expect(stop).toHaveBeenCalled();
    expect(svc.getSessionState()).toMatchObject({ status: "idle", id: null, pendingSync: 0 });
    expect(calls.map((c) => c.method)).toEqual(["DELETE"]);
    expect(calls[0].url).toContain(id);
  });

  it("offline: nothing of the trip is left to upload, and the delete goes when there's signal", async () => {
    online = false;
    const { svc, id } = await trip();
    await svc.deleteSession();
    await settle();
    const left = Object.values({ q: [...Array.from((localStorage as any).m.values())].map(String) }).flat().filter((v) => v.includes(id));
    expect(left).toHaveLength(1);
    expect(JSON.parse(left[0])).toMatchObject([{ kind: "delete", sessionId: id }]);
    online = true;
    calls = [];
    await svc.syncNow();
    expect(calls.map((c) => c.method)).toEqual(["DELETE"]);
    expect(svc.getSessionState().pendingSync).toBe(0);
  });

  it("a new trip afterwards uploads as usual", async () => {
    const { svc, id } = await trip();
    await svc.deleteSession();
    await settle();
    calls = [];
    await svc.startSession(LAKE, { lat: 34, lng: -84 });
    await settle();
    expect(calls.some((c) => c.method === "PUT")).toBe(true);
    expect(calls.every((c) => !c.url.includes(id))).toBe(true);
    await svc.endSession();
  });
});
