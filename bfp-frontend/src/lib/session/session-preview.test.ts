import { beforeEach, describe, expect, it, vi } from "vitest";

// A preview (fishing a lake from home) records nothing: standing somewhere new is a jump, not a track.
class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

beforeEach(() => {
  (globalThis as any).localStorage = new MemoryStorage();
  (globalThis as any).window ??= globalThis;
  (globalThis as any).fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
});

describe("preview", () => {
  it("moves the angler without drawing a track or adding distance", async () => {
    vi.resetModules();
    const svc = await import("./session-service");
    await svc.startPreview({ lakeType: "known", lakeId: null, lakeName: "Test Lake", source: "selected" }, { lat: 34, lng: -84 });
    svc.setPreviewPoint({ lat: 34.01, lng: -84 });
    await new Promise((r) => setTimeout(r, 5));
    svc.setPreviewPoint({ lat: 34.02, lng: -84.01 });
    const s = svc.getSessionState();
    expect(s.preview).toBe(true);
    expect(s.lastFix?.lat).toBeCloseTo(34.02);
    expect(s.trail).toHaveLength(0);
    expect(s.distanceM).toBe(0);
    expect(s.trace.length).toBeLessThanOrEqual(1);
    await svc.endSession();
  });
});

describe("sitting still", () => {
  it("keeps the position fresh and the speed at zero, without adding to the track", async () => {
    vi.resetModules();
    let fix: (f: any) => void = () => {}, still: (s: any) => void = () => {};
    vi.doMock("./location-source", async (orig) => ({ ...(await orig<object>()), createLocationSource: () => ({
      kind: "native_bg", start: async (a: any, b: any) => { fix = a; still = b; return { ok: true, precise: true }; },
      drain: async () => [], stop: async () => [], setKeepAwake: async () => {} }) }));
    const svc = await import("./session-service");
    await svc.startSession({ lakeType: "known", lakeId: null, lakeName: "Test Lake", source: "selected" }, { lat: 34, lng: -84 });
    const t = Date.now();
    fix({ ts: t, lat: 34, lng: -84, acc: 5, speed: 1, course: null });
    fix({ ts: t + 6000, lat: 34.0005, lng: -84, acc: 5, speed: 1, course: null });
    const before = svc.getSessionState();
    still({ ts: t + 40_000, acc: 6 });
    const s = svc.getSessionState();
    expect(s.lastFix).toMatchObject({ lat: 34.0005, lng: -84, ts: t + 40_000, acc: 6 });
    expect(s.speedMph).toBe(0);
    expect(s.trail).toEqual(before.trail);
    expect(s.distanceM).toBe(before.distanceM);
    still({ ts: t + 30_000, acc: 6 });                       // out of order: ignored
    expect(svc.getSessionState().lastFix?.ts).toBe(t + 40_000);
    vi.doUnmock("./location-source");
  });
});
