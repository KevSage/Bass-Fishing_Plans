import { beforeEach, describe, expect, it, vi } from "vitest";

class Mem {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}

const A = "angler.a@example.com";
const B = "angler.b@example.com";
const W = (lake_type: any, lake_id: string, name: string, extra: any = {}) =>
  ({ lake_type, lake_id, lake_key: lake_type === "custom" ? `custom:${lake_id}` : `cat:${lake_id}`, name, catch_count: 0, ...extra });
const HARD = W("known", "hard-labor-ga", "Hard Labor Creek Reservoir");
const FOX = W("known", "fox-lake-ga", "Fox Lake");
const BULL = W("custom", "c1", "Bull Sluice Lake");
const PARKERS = { lake_type: "usgs", lake_id: "00320229", lake_key: "gnis:00320229", name: "Parkers Lake" };

let store: Mem;
let server: { waters: any[] };
let calls: { method: string; path: string; body: any }[];
let failNext = false;

async function load(account = A) {
  vi.resetModules();
  const scope = await import("./account-scope");
  scope.setAccount(account);
  const mw = await import("./my-waters");
  mw.__resetMyWatersForTests();
  return { scope, mw };
}

beforeEach(() => {
  store = new Mem();
  (globalThis as any).localStorage = store;
  server = { waters: [{ ...HARD, is_home: true }, FOX, BULL] };
  calls = [];
  failNext = false;
  (globalThis as any).fetch = vi.fn(async (url: string, init?: any) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "").replace(/^.*\/mobile-auth/, "/mobile-auth");
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ method: init?.method || "GET", path, body });
    if (failNext) { failNext = false; return { ok: false, status: 503, json: async () => ({}) }; }
    if (path.startsWith("/mobile-auth/my-waters/home")) {
      server.waters = server.waters.map((w) => ({ ...w, is_home: w.lake_id === body.lake_id && w.lake_type === body.lake_type }));
    }
    if (path.startsWith("/mobile-auth/add-favorite")) {
      if (server.waters.length >= 3 && body.lake_id === "limit-me") {
        return { ok: true, status: 200, json: async () => ({ success: false, error: "Free users can save 1 lake. Upgrade to Pro for unlimited saved lakes." }) };
      }
      server.waters = [...server.waters, { ...PARKERS }];
      return { ok: true, status: 200, json: async () => ({ success: true, added: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ waters: server.waters, home: null, total: server.waters.length }) };
  });
});

describe("pager order and browsing", () => {
  it("home first, then saved waters in order", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    expect(mw.carousel().map((i) => [i.name, i.kind])).toEqual([
      ["Hard Labor Creek Reservoir", "home"], ["Fox Lake", "saved"], ["Bull Sluice Lake", "saved"]]);
    expect(mw.currentItem()!.name).toBe("Hard Labor Creek Reservoir");
  });

  it("a scouted lake opens beside the current page and never changes home", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    mw.setCurrent("cat:fox-lake-ga");
    mw.scout(PARKERS as any);
    expect(mw.carousel().map((i) => i.name)).toEqual(
      ["Hard Labor Creek Reservoir", "Fox Lake", "Parkers Lake", "Bull Sluice Lake"]);
    expect(mw.currentItem()!.name).toBe("Parkers Lake");
    expect(mw.homeWater()!.name).toBe("Hard Labor Creek Reservoir");
    expect(calls.some((c) => c.path.includes("/home"))).toBe(false);
  });

  it("dismissing returns to the page it came from and keeps it in recent", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    mw.setCurrent("cat:fox-lake-ga");
    const key = mw.scout(PARKERS as any);
    mw.dismissTemporary(key);
    expect(mw.currentItem()!.name).toBe("Fox Lake");
    expect(mw.carousel()).toHaveLength(3);
    expect(mw.getMyWatersState().recent[0].name).toBe("Parkers Lake");
  });

  it("scouting a water that's already saved just goes to it", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    mw.scout(BULL as any);
    expect(mw.carousel()).toHaveLength(3);
    expect(mw.currentItem()!.name).toBe("Bull Sluice Lake");
  });

  it("saving a scouted lake makes it a normal saved page", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    mw.scout(PARKERS as any);
    await mw.saveWater(PARKERS as any);
    const parkers = mw.carousel().find((i) => i.name === "Parkers Lake")!;
    expect(parkers.kind).toBe("saved");
    expect(mw.getMyWatersState().temporary).toEqual([]);
  });

  it("the free saved-water limit comes back as a clear error", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    await expect(mw.saveWater({ ...PARKERS, lake_id: "limit-me" } as any)).rejects.toMatchObject({ code: "limit" });
  });
});

describe("home water", () => {
  it("set as home moves it first and updates the map screen's home too", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    await mw.setHome(BULL as any);
    expect(mw.carousel()[0].name).toBe("Bull Sluice Lake");
    expect(store.getItem(`bc_home_lake_id:${A}`)).toBe("c1");
  });

  it("a failed change puts the old home back", async () => {
    const { mw } = await load();
    await mw.loadMyWaters();
    failNext = true;
    await expect(mw.setHome(FOX as any)).rejects.toBeTruthy();
    expect(mw.homeWater()!.name).toBe("Hard Labor Creek Reservoir");
  });

  it("migrates the phone-only home to the server once", async () => {
    server.waters = [HARD, FOX, BULL];                  // server has no home yet
    store.setItem(`bc_home_lake_id:${A}`, "fox-lake-ga");
    const { mw } = await load();
    await mw.loadMyWaters();
    expect(calls.filter((c) => c.path.includes("/my-waters/home"))).toHaveLength(1);
    expect(mw.homeWater()!.name).toBe("Fox Lake");
  });
});

describe("per account and offline", () => {
  it("offline launch shows the cached list, flagged", async () => {
    let { mw } = await load();
    await mw.loadMyWaters();
    ({ mw } = await load());                             // relaunch
    failNext = true;
    await mw.loadMyWaters();
    expect(mw.getMyWatersState().offline).toBe(true);
    expect(mw.carousel()).toHaveLength(3);
  });

  it("another account never sees the first account's waters", async () => {
    const { scope, mw } = await load();
    await mw.loadMyWaters();
    scope.setAccount(B);
    expect(mw.carousel()).toEqual([]);
  });

  it("an answer that arrives after switching accounts is dropped", async () => {
    const { scope, mw } = await load();
    let release: () => void = () => {};
    (globalThis as any).fetch = vi.fn(() => new Promise((resolve) => {
      release = () => resolve({ ok: true, status: 200, json: async () => ({ waters: server.waters }) });
    }));
    const pending = mw.loadMyWaters();
    scope.setAccount(B);
    release();
    await pending;
    expect(mw.carousel()).toEqual([]);
    expect(store.getItem(`bc_my_waters:${B}`)).toBeNull();
  });
});
