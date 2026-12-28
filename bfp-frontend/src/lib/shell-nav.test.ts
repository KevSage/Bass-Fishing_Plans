import { beforeEach, describe, expect, it, vi } from "vitest";
import { fishAction, showTabBar, tabForPath, TABS } from "./shell-nav";

describe("tabs", () => {
  it("are the five agreed destinations, in order", () => {
    expect(TABS.map((t) => t.label)).toEqual(["Explore", "Plans", "Fish", "Insights", "Camera"]);
  });

  it("existing routes land on their tab; Journey belongs to Insights; Account selects none", () => {
    expect(tabForPath("/members")).toBe("explore");
    expect(tabForPath("/explore")).toBe("explore");
    expect(tabForPath("/plans")).toBe("plans");
    expect(tabForPath("/plan")).toBe("plans");
    expect(tabForPath("/insights")).toBe("insights");
    expect(tabForPath("/journey")).toBe("insights");
    expect(tabForPath("/lure-library/")).toBeNull();       // Library is reached from Account and lure photos
    expect(tabForPath("/account")).toBeNull();
  });
});

describe("tab bar visibility", () => {
  const on = { signedIn: true, finderVisible: false };
  it("shows on the main screens when signed in", () => {
    for (const p of ["/members", "/plans", "/insights", "/journey", "/lure-library", "/account", "/plan"]) {
      expect(showTabBar(p, on)).toBe(true);
    }
  });
  it("never on auth, billing callbacks, full-screen tools or public pages", () => {
    for (const p of ["/", "/sign-in", "/sign-up/verify-email-address", "/admin", "/lake-builder", "/success",
      "/upgrade", "/privacy", "/terms", "/support", "/faq"]) {
      expect(showTabBar(p, on)).toBe(false);
    }
  });
  it("never when signed out, for a guest plan link, or while Finder owns the map", () => {
    expect(showTabBar("/members", { signedIn: false, finderVisible: false })).toBe(false);
    expect(showTabBar("/plan", { ...on, publicPlan: true })).toBe(false);
    expect(showTabBar("/members", { signedIn: true, finderVisible: true })).toBe(false);
  });
});

describe("Fish control", () => {
  it("resumes a running session, otherwise opens the lake panel (never starts one by itself)", () => {
    expect(fishAction(true).state).toHaveProperty("resumeFish", true);
    expect(fishAction(false).state).toHaveProperty("startFish");
    expect(fishAction(false).path).toBe("/members");
  });
});

describe("rollout switch", () => {
  class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; }
    setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }
  beforeEach(() => { (globalThis as any).localStorage = new Mem(); });

  it("is off by default, follows the device setting and the URL, and notifies", async () => {
    vi.resetModules();
    const r = await import("./rollout");
    expect(r.newShellEnabled()).toBe(false);
    let heard = 0;
    r.onRolloutChange(() => heard++);
    r.setNewShell(true);
    expect(r.newShellEnabled()).toBe(true);
    r.applyShellParam("?shell=old");
    expect(r.newShellEnabled()).toBe(false);
    r.applyShellParam("?other=1");
    expect(r.newShellEnabled()).toBe(false);
    expect(heard).toBe(2);
  });
});
