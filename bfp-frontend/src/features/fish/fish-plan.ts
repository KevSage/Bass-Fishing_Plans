// src/features/fish/fish-plan.ts
//
// The plan a Fish trip is using (Dec 31 2026, ChatGPT Fish boards 01, 14–16): one shared store so
// the Hybrid row, the plan sheet and catch defaults agree. Loads this lake's plans once per trip,
// shows the remembered or best-matching one, and keeps the last plan for this lake on the phone so
// it still opens offline. "Use pivot" switches the trip's active setup (Hybrid row + suggested
// catch lure); browsing the Pivot tab never does. The original plan is never changed.

import { useEffect, useSyncExternalStore } from "react";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";
import type { PlanRow } from "@/features/plans/plan-list";
import { tokenOf } from "@/features/plans/plan-list";
import { leadTarget, lureId, type Plan } from "@/features/plans/plan-view";
import { defaultPlan, sessionPlans } from "./fish-view";

export type Setup = "primary" | "pivot";
type State = {
  key: string | null;              // the trip the state belongs to (lib/spot-here.ts: each preview is its own)
  rows: PlanRow[] | null;
  error: boolean;
  pickedId: string | null;
  plans: Record<string, Plan | "error">;
  setup: Setup;
  cached: boolean;                 // showing the plan saved on this phone (offline)
};

const EMPTY: State = { key: null, rows: null, error: false, pickedId: null, plans: {}, setup: "primary", cached: false };
let state: State = EMPTY;
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

const SS_PICK = "bc_fish_plan";          // sessionStorage: { session, plan, setup }
const LS_LAST = "bc_fish_plan_cache";    // localStorage: { [lake]: { row, plan } } for offline

function readPick(sessionId: string): { plan: string | null; setup: Setup } {
  try {
    const v = JSON.parse(sessionStorage.getItem(SS_PICK) || "null");
    if (v && v.session === sessionId) return { plan: v.plan ? String(v.plan) : null, setup: v.setup === "pivot" ? "pivot" : "primary" };
  } catch { /* optional */ }
  return { plan: null, setup: "primary" };
}
function writePick() {
  try { sessionStorage.setItem(SS_PICK, JSON.stringify({ session: state.key, plan: state.pickedId, setup: state.setup })); } catch { /* optional */ }
}
function cacheFor(lake: string): { row: PlanRow; plan: Plan } | null {
  try { return JSON.parse(localStorage.getItem(LS_LAST) || "{}")[lake.toLowerCase()] ?? null; } catch { return null; }
}
function saveCache(lake: string, row: PlanRow, plan: Plan) {
  try {
    const all = JSON.parse(localStorage.getItem(LS_LAST) || "{}");
    all[lake.toLowerCase()] = { row, plan };
    localStorage.setItem(LS_LAST, JSON.stringify(all));
  } catch { /* optional */ }
}

/** Load the trip's plans (Pro only). Safe to call from several components. */
export function useFishPlan(sessionId: string | null, lakeName: string, pro: boolean) {
  const s = useSyncExternalStore(subscribe, () => state, () => state);

  useEffect(() => {
    if (!sessionId || state.key === sessionId) return;
    const pick = readPick(sessionId);
    state = { ...EMPTY, key: sessionId, pickedId: pick.plan, setup: pick.setup };
    listeners.forEach((l) => l());
  }, [sessionId]);

  useEffect(() => {
    if (!pro || !sessionId || state.key !== sessionId || state.rows) return;
    const email = getAccount();
    if (!email) return;
    let live = true;
    fetch(`${getApiBaseUrl()}/mobile-auth/plan-history`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.startsWith("id:") ? undefined : email, user_id: "", limit: 100, offset: 0 }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (live) set({ rows: sessionPlans(d.plans || [], lakeName), error: false, cached: false }); })
      .catch(() => {
        if (!live) return;
        const c = lakeName ? cacheFor(lakeName) : null;
        if (c) set({ rows: [c.row], plans: { ...state.plans, [tokenOf(c.row) || "cached"]: c.plan }, cached: true, error: false });
        else set({ error: true });
      });
    return () => { live = false; };
  }, [pro, sessionId, lakeName, s.key, s.rows]);

  const row = s.rows ? defaultPlan(s.rows, s.pickedId) : null;
  const token = row ? tokenOf(row) || (s.cached ? "cached" : null) : null;
  const plan = token ? s.plans[token] : undefined;

  useEffect(() => {
    if (!token || state.plans[token] || s.cached) return;
    let live = true;
    fetch(`${getApiBaseUrl()}/plan/view/${token}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        if (!live) return;
        set({ plans: { ...state.plans, [token]: d.plan || "error" } });
        if (d.plan && row && lakeName) saveCache(lakeName, row, d.plan);
      })
      .catch(() => { if (live) set({ plans: { ...state.plans, [token]: "error" } }); });
    return () => { live = false; };
  }, [token, s.cached]);

  return { rows: s.rows, error: s.error, row, token, plan, setup: s.setup, cached: s.cached };
}

export function pickPlan(id: string) {
  set({ pickedId: id, setup: "primary" });
  writePick();
}

export function setSetup(setup: Setup) {
  set({ setup });
  writePick();
}

/** What the trip is throwing now, for the Hybrid row. */
export function activeSetup(plan: Plan, setup: Setup) {
  const which = setup === "pivot" ? "secondary" : "primary";
  const p = plan[which] || {};
  const name = p.base_lure || "";
  return {
    which, lureId: lureId(name), lure: name, color: p.color_recommendations?.[0] ?? null,
    target: leadTarget(plan, which), signal: plan.secondary?.switch_signal ?? null,
  };
}

/** The lure catch logging should suggest during this trip (null when no plan is loaded). */
export function suggestedCatchLure(): string | null {
  const row = state.rows ? defaultPlan(state.rows, state.pickedId) : null;
  const token = row ? tokenOf(row) || (state.cached ? "cached" : null) : null;
  const plan = token ? state.plans[token] : undefined;
  if (!plan || plan === "error") return null;
  const p = state.setup === "pivot" ? plan.secondary : plan.primary;
  return p?.base_lure ? p.base_lure.toLowerCase() : null;
}
