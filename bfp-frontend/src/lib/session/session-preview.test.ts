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
