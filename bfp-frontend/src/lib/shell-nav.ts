// src/lib/shell-nav.ts
/**
 * The five destinations of the Clarity 2.0 shell and how today's routes map
 * onto them. Pure functions, so routing rules are testable without a browser.
 *
 * Slice 1 wraps the existing screens; later slices replace each tab's content
 * (Explore → Lake Home, Plans → plan shell, ...) without changing these rules.
 */

import { newShellEnabled } from "@/lib/rollout";

/** The app's map home: Explore in the Clarity 2.0 layout, the original map otherwise.
 *  (/members stays the fishing screen while a session runs.) */
export function mapHome(): "/explore" | "/members" {
  return newShellEnabled() ? "/explore" : "/members";
}

export type TabId = "explore" | "plans" | "fish" | "insights" | "camera";

/** sessionStorage: where the map's header Back goes (set when Lake Home opens the map). */
export const MAP_RETURN_KEY = "bc_map_return";

export const TABS: { id: TabId; label: string; path: string }[] = [
  { id: "explore", label: "Explore", path: "/explore" },
  { id: "plans", label: "Plans", path: "/plans" },
  { id: "fish", label: "Fish", path: "/members" },
  { id: "insights", label: "Insights", path: "/insights" },
  // An action, not a page (Kevin, Dec 28): opens capture over the current screen.
  // The Lure Library moved to Account and opens from any lure photo.
  { id: "camera", label: "Camera", path: "" },
];

/** Which tab a route belongs to (null: no tab is selected, e.g. Account). */
export function tabForPath(pathname: string): TabId | null {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/members" || p === "/explore" || p.startsWith("/lake-builder") || p.startsWith("/depth")) return "explore";
  if (p === "/plans" || p.startsWith("/plan")) return "plans";
  if (p === "/insights" || p === "/journey") return "insights";   // Journey lives inside Insights
  return null;
}

/** Routes that never show the tab bar: auth, full-screen tools, public pages. */
const NO_TAB_BAR = [
  "/sign-in", "/sign-up", "/admin", "/lake-builder", "/success", "/upgrade",
  "/privacy", "/terms", "/support", "/refunds", "/faq", "/about", "/subscribe",
];

export function showTabBar(pathname: string, opts: { signedIn: boolean; finderVisible: boolean; publicPlan?: boolean }): boolean {
  if (!opts.signedIn) return false;
  if (opts.finderVisible) return false;            // Finder owns the screen while fishing
  if (opts.publicPlan) return false;               // a shared plan opened by a guest
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/") return false;
  return !NO_TAB_BAR.some((r) => p === r || p.startsWith(r + "/"));
}

/**
 * What the center Fish control does: resume the running session, or open the
 * lake panel where a session starts. Fishing never requires a plan.
 */
export function fishAction(sessionRunning: boolean): { path: string; state: Record<string, unknown> } {
  return sessionRunning
    ? { path: "/members", state: { resumeFish: true } }
    : { path: "/members", state: { startFish: Date.now() } };
}

// ---- the shared header, hidden by screens that carry their own (the plan page, Dec 30 2026)
let headerHidden = 0;
const headerListeners = new Set<() => void>();
/** A screen with its own header calls this while it's open (counted, so overlaps are safe). */
export function hideSharedHeader(): () => void {
  headerHidden++;
  headerListeners.forEach((l) => l());
  return () => { headerHidden = Math.max(0, headerHidden - 1); headerListeners.forEach((l) => l()); };
}
export function subscribeHeaderHidden(l: () => void): () => void {
  headerListeners.add(l);
  return () => headerListeners.delete(l);
}
export const isSharedHeaderHidden = () => headerHidden > 0;
