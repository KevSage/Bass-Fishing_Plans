// src/features/plans/plan-list.ts
/**
 * The Plans tab's list (Clarity 2.0): saved plans grouped by the day they're FOR (the
 * fishing window's lake-local date), not the day they were made. Plans made before
 * windows existed fall back to their generation date. Pure, so it's testable.
 *   Today     planned for today (and not over yet), soonest first
 *   Upcoming  later days, soonest first
 *   Previous  earlier days or already over, newest first
 */

export type PlanRow = {
  id: string; lake_name: string; lake_key?: string | null; generation_date: string; plan_url?: string;
  planned_start?: string | null; planned_end?: string | null;
  inputs?: { access?: string; clarity?: string; mode?: string; result?: { primary?: string | null; pivot?: string | null; target?: string | null } };
};

export type Groups = { today: PlanRow[]; upcoming: PlanRow[]; previous: PlanRow[] };

/** "yyyy-mm-dd" of an ISO time on its own clock (the lake's offset is in the string). */
export function ownDate(iso: string): string {
  return iso.slice(0, 10);
}

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function groupPlans(rows: PlanRow[], now = new Date()): Groups {
  const today = localDate(now);
  const g: Groups = { today: [], upcoming: [], previous: [] };
  for (const r of rows) {
    if (r.planned_start && r.planned_end) {
      const day = ownDate(r.planned_start);
      const over = new Date(r.planned_end).getTime() <= now.getTime();
      if (over || day < today) g.previous.push(r);
      else if (day === today) g.today.push(r);
      else g.upcoming.push(r);
    } else {
      // No window: a plan for the day it was made
      (localDate(new Date(r.generation_date)) === today ? g.today : g.previous).push(r);
    }
  }
  const startOf = (r: PlanRow) => new Date(r.planned_start || r.generation_date).getTime();
  g.today.sort((a, b) => startOf(a) - startOf(b));
  g.upcoming.sort((a, b) => startOf(a) - startOf(b));
  g.previous.sort((a, b) => startOf(b) - startOf(a));
  return g;
}

/** "7:00–11:00 AM" on the lake's clock, or null without a window. */
export function windowText(r: PlanRow): string | null {
  if (!r.planned_start || !r.planned_end) return null;
  const t = (iso: string) => {
    const m = /T(\d{2}):(\d{2})/.exec(iso);
    if (!m) return "";
    const h = parseInt(m[1], 10);
    return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
  };
  const a = t(r.planned_start), b = t(r.planned_end);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}

/** "Tue, Dec 29" from the plan's own date. */
export function dayText(r: PlanRow): string {
  const d = r.planned_start ? ownDate(r.planned_start) : localDate(new Date(r.generation_date));
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** Plans for the same lake and window get their creation time so they can be told apart. */
export function needsCreatedTime(r: PlanRow, all: PlanRow[]): boolean {
  return all.some((o) => o.id !== r.id && o.lake_name === r.lake_name && o.planned_start === r.planned_start && o.planned_end === r.planned_end);
}

export const tokenOf = (r: PlanRow) => {
  try {
    return new URL(r.plan_url || "", "https://x").searchParams.get("token");
  } catch {
    return null;
  }
};
