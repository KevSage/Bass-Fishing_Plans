// src/features/plans/plan-view.ts
/**
 * What the plan result screens show, derived from a generated plan (pure, tested).
 * Primary leads with the target and the first cast; Pivot with what should make you
 * switch; Timeline with the window's checkpoints. Facts (targets, evidence, window) come
 * from plan.strategy when the plan has one; the writer's prose fills the rest.
 */

export type Pattern = {
  base_lure?: string; presentation?: string; targets?: string[]; color_recommendations?: string[];
  why_this_works?: string; pattern_summary?: string; strategy?: string; work_it?: string[];
  work_it_cards?: { name: string; definition?: string; how_to_fish?: string }[];
  soft_plastic?: string | null; soft_plastic_why?: string | null; trailer?: string | null; trailer_why?: string | null;
  gear?: { rod?: string; reel?: string; line?: string; note?: string };
  /** Plans since Dec 30 2026: the first cast as a short cadence + one placement cue. */
  first_cast?: { cadence: string; cue?: string | null };
  /** Pivot only: the observable sign to switch ("if they follow but won't commit"). */
  switch_signal?: string;
};

export type PlanStrategy = {
  targets: { target: string; evidence: "identified" | "exploratory"; waypoints?: string[]; saved_waypoints?: number }[];
  has_mapped_targets: boolean;
  window: { start: string; end: string; minutes: number };
  timeline: { at: string; label: string; kind: string; lure: string | null; target: string | null }[];
  limited_travel?: boolean;
};

export type Plan = {
  primary?: Pattern; secondary?: Pattern; day_progression?: string[]; strategy?: PlanStrategy;
  conditions?: Record<string, any>; plan_url?: string;
};

export const cap = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

/** Plan lure name -> catalog id ("flat-sided crankbait" -> "flat_sided_crankbait"). */
export const lureId = (name: string | undefined) => (name || "").toLowerCase().replace(/-/g, "_").replace(/\s+/g, "_");

/** The target to start on: the strategy's first (it decided targets first), else the pattern's. */
export function leadTarget(plan: Plan, which: "primary" | "secondary"): string | null {
  const p = plan[which];
  if (which === "primary" && plan.strategy?.targets?.length) return plan.strategy.targets[0].target;
  if (which === "secondary" && plan.strategy?.targets?.length) {
    const pivotStep = plan.strategy.timeline.find((x) => x.kind === "check");
    if (pivotStep?.target) return pivotStep.target;
  }
  return p?.targets?.[0] ?? null;
}

/** "Cast along the lip of the break…": the work-it line for the lead target, else the first. */
export function firstCast(p: Pattern | undefined, target: string | null): string | null {
  if (!p) return null;
  const card = p.work_it_cards?.find((c) => target && c.name.toLowerCase() === target.toLowerCase()) || p.work_it_cards?.[0];
  const line = p.work_it?.find((l) => target && l.toLowerCase().startsWith(target.toLowerCase()));
  const text = line ? line.slice(line.indexOf(":") + 1).trim() : card?.how_to_fish || p.work_it?.[0]?.split(":").slice(1).join(":").trim();
  return text || null;
}

/** What should make the angler switch, honestly: a checkpoint, not an order. */
export function pivotTrigger(plan: Plan): string | null {
  const check = plan.strategy?.timeline.find((x) => x.kind === "check");
  const p = plan.primary?.base_lure, v = plan.secondary?.base_lure;
  if (check && p && v) {
    return `If the ${p} hasn't drawn a bite by ${check.label}, switch to the ${v}${check.target ? ` on ${check.target}` : ""}. If fish are biting, keep going.`;
  }
  const s = plan.secondary?.strategy || plan.secondary?.pattern_summary;
  return s ? s.split(/(?<=\.)\s/)[0] : null;
}

/** "7:00 AM: Start with…" -> {when: "7:00 AM", text}; "Morning: …" works the same. */
export function progressionLine(line: string): { when: string; text: string } {
  const i = line.indexOf(":", line.match(/^\d{1,2}:\d{2}/) ? line.indexOf(" ") : 0);
  if (i <= 0) return { when: "", text: line };
  return { when: line.slice(0, i).trim(), text: line.slice(i + 1).trim() };
}

/** "Dec 29 · 7:00–8:30 AM" for a window plan, else the trip date. */
export function windowLine(plan: Plan): string {
  const w = plan.strategy?.window || plan.conditions?.fishing_window;
  if (w?.start && w?.end) {
    const s = new Date(w.start), e = new Date(w.end);
    const off = /([+-]\d{2}):(\d{2})$/.exec(w.start);
    const shift = off ? (Number(off[1]) * 60 + Math.sign(Number(off[1]) || 1) * Number(off[2])) * 60000 : 0;
    const ls = new Date(s.getTime() + shift), le = new Date(e.getTime() + shift);   // lake-local wall clock
    const fmt = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
    const day = ls.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const [a, b] = [fmt(ls), fmt(le)];
    const sameHalf = a.slice(-2) === b.slice(-2);
    return `${day} · ${sameHalf ? a.slice(0, -3) : a}–${b}`;
  }
  return plan.conditions?.trip_date || "";
}

/** Today's plan (or a plan without a window) can start fishing; a future one is for later. */
export function isForToday(plan: Plan, now = new Date()): boolean {
  const w = plan.strategy?.window || plan.conditions?.fishing_window;
  if (!w?.start) return true;
  return new Date(w.end).getTime() > now.getTime() && new Date(w.start).getTime() - now.getTime() < 18 * 3600 * 1000;
}

export function windowHours(plan: Plan): string | null {
  const m = plan.strategy?.window?.minutes;
  if (!m) return null;
  const h = Math.round((m / 60) * 10) / 10;
  return h === 1 ? "Your hour" : `Your ${Number.isInteger(h) ? ["", "one", "two", "three", "four", "five", "six"][h] || h : h} hours`;
}


/** The sun event worth showing on the timeline: sunrise near the window's start, sunset near its end. */
export function sunNote(plan: Plan): string | null {
  const w = plan.strategy?.window;
  const c = plan.conditions || {};
  const toMin = (t?: string) => {
    const m = /^\s*(\d{1,2}):(\d{2})\s*([AP]M)\s*$/i.exec(t || "");
    return m ? ((parseInt(m[1], 10) % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + parseInt(m[2], 10) : null;
  };
  if (!w) return c.sunsetTime && c.sunsetTime !== "--:--" ? `Sunset ${c.sunsetTime}` : null;
  const local = (iso: string) => { const m = /T(\d{2}):(\d{2})/.exec(iso); return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null; };
  const s = local(w.start), e = local(w.end), rise = toMin(c.sunriseTime), set = toMin(c.sunsetTime);
  if (s != null && rise != null && Math.abs(s - rise) <= 90) return `Sunrise ${c.sunriseTime}`;
  if (e != null && set != null && Math.abs(e - set) <= 90) return `Sunset ${c.sunsetTime}`;
  return null;
}
