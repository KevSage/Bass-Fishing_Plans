// src/lib/insights/engine.ts
//
// Insights' numbers (Dec 30 2026 redesign, ChatGPT screens 13–18 and its handoff rules). Pure,
// computed on the device from the angler's catches and Fish sessions.
//
// Outings. A catch logged during a Fish session belongs to that trip. Most older catches have no
// session, so for them a "day" is one lake on one calendar day (Kevin, Dec 30: count days, say
// "days"). When every catch in view has a session the unit is "trip"; otherwise every catch is
// counted by lake-day and the unit is "day", which is conservative: two outings on one day count once.
//
// Findings are descriptive ("14 of 23 fish came in 52–58°F water"), never a claim about what works
// better: that needs time spent in each range, which we don't record. A finding is shown only when
// the view has at least 10 eligible catches from 3 outings and the highlighted group has at least
// 5 catches from 3 outings, re-checked after every filter.
//
// Water temperature on a catch is measured (a USGS gauge on the same water); catches without a
// reading are left out of water-temperature groups and counted as excluded. Catch rate uses only
// completed Fish sessions: their catches over their recorded fishing time (pauses excluded).

import type { CatchEntry } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";
import { lureDisplayName } from "@/data/lures";
import { techniqueOf, TECHNIQUES } from "@/data/lure-options";

export type Dim = "water" | "lure" | "color" | "time" | "technique" | "weight" | "air" | "pressure" | "wind" | "sky";

/** Dimensions whose groups have a natural order (bands), shown in that order instead of by count. */
export const ORDERED_DIMS: Dim[] = ["water", "time", "weight", "air", "pressure", "wind"];
export type Unit = "trip" | "day";

export const MIN_VIEW = 10;
export const MIN_VIEW_OUTINGS = 3;
export const MIN_GROUP = 5;
export const MIN_GROUP_OUTINGS = 3;

const lakeOf = (e: CatchEntry) => (e.lakeKey || e.lakeName || "").trim().toLowerCase();
const dayKey = (e: CatchEntry) => `day:${lakeOf(e)}:${localDateKey(e.caughtAt)}`;

/** Trips when every catch came from a Fish session, else days. */
export function outingUnit(entries: CatchEntry[]): Unit {
  return entries.length > 0 && entries.every((e) => e.session?.session_id) ? "trip" : "day";
}

/** Distinct outings among these catches, in the given unit. */
export function countOutings(entries: CatchEntry[], unit: Unit = outingUnit(entries)): number {
  return new Set(entries.map((e) => (unit === "trip" ? `s:${e.session!.session_id}` : dayKey(e)))).size;
}

export const unitWord = (unit: Unit, n: number) => `${unit}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- scope (lake + dates)

export type DateRange = "all" | "30d" | "year" | "lastyear";
export const DATE_RANGES: { id: DateRange; label: string }[] = [
  { id: "all", label: "All dates" }, { id: "30d", label: "Last 30 days" },
  { id: "year", label: "This year" }, { id: "lastyear", label: "Last year" },
];

export function inRange(dateKey: string, range: DateRange, now = new Date()): boolean {
  if (range === "all") return true;
  const y = now.getFullYear();
  if (range === "year") return dateKey.startsWith(`${y}-`);
  if (range === "lastyear") return dateKey.startsWith(`${y - 1}-`);
  const from = new Date(now.getTime() - 30 * 86400000);
  return dateKey >= localDateKey(from.toISOString());
}

/** A lake in the picker: its key, name and catch count. */
export type LakeOption = { key: string; name: string; count: number };

export function lakeOptions(entries: CatchEntry[]): LakeOption[] {
  const m = new Map<string, LakeOption>();
  for (const e of entries) {
    const k = lakeOf(e);
    if (!k) continue;
    const o = m.get(k) || { key: k, name: e.lakeName || "Unknown water", count: 0 };
    o.count++;
    m.set(k, o);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

export function scope(entries: CatchEntry[], lake: string | null, range: DateRange, now = new Date()): CatchEntry[] {
  return entries.filter((e) => (!lake || lakeOf(e) === lake) && inRange(localDateKey(e.caughtAt), range, now));
}

// ---------------------------------------------------------------- groups

export type Group = { key: string; label: string; count: number; outings: number; catches: CatchEntry[] };

/** Water temperature bands, 52 inclusive to 59 exclusive, and so on. */
export const WATER_BANDS = [
  { lo: -Infinity, hi: 45, label: "Below 45°F" }, { lo: 45, hi: 52, label: "45–51°F" }, { lo: 52, hi: 59, label: "52–58°F" },
  { lo: 59, hi: 66, label: "59–65°F" }, { lo: 66, hi: 73, label: "66–72°F" }, { lo: 73, hi: 80, label: "73–79°F" },
  { lo: 80, hi: Infinity, label: "80°F and up" },
];

/** Times of day by the catch's local clock. */
export const TIME_BANDS = [
  { lo: 5, hi: 8, label: "5–8 AM", phrase: "between 5 and 8 AM" },
  { lo: 8, hi: 11, label: "8–11 AM", phrase: "between 8 and 11 AM" },
  { lo: 11, hi: 14, label: "11 AM–2 PM", phrase: "between 11 AM and 2 PM" },
  { lo: 14, hi: 17, label: "2–5 PM", phrase: "between 2 and 5 PM" },
  { lo: 17, hi: 20, label: "5–8 PM", phrase: "between 5 and 8 PM" },
  { lo: 20, hi: 29, label: "8 PM–5 AM", phrase: "after dark" },
];

function hourOf(e: CatchEntry): number | null {
  const m = /T(\d{2}):/.exec(e.caughtAt);
  if (m && !/Z|[+-]\d{2}:?\d{2}$/.test(e.caughtAt)) return Number(m[1]);   // server form: local wall clock
  const d = new Date(e.caughtAt);
  return Number.isNaN(d.getTime()) ? null : d.getHours();
}

/** Weight buckets: the lower bound is in, the upper bound out (exactly 5 lb is "5+ lb"). */
export const WEIGHT_BANDS = [
  { lo: 0, hi: 1, label: "0–1 lb" }, { lo: 1, hi: 1.5, label: "1–1.5 lb" }, { lo: 1.5, hi: 2, label: "1.5–2 lb" },
  { lo: 2, hi: 2.5, label: "2–2.5 lb" }, { lo: 2.5, hi: 3, label: "2.5–3 lb" }, { lo: 3, hi: 4, label: "3–4 lb" },
  { lo: 4, hi: 5, label: "4–5 lb" }, { lo: 5, hi: Infinity, label: "5+ lb" },
];
export const AIR_BANDS = [
  { lo: -Infinity, hi: 50, label: "Below 50°F" }, { lo: 50, hi: 60, label: "50–59°F" }, { lo: 60, hi: 70, label: "60–69°F" },
  { lo: 70, hi: 80, label: "70–79°F" }, { lo: 80, hi: 90, label: "80–89°F" }, { lo: 90, hi: Infinity, label: "90°F and up" },
];
/** Pressure in inHg (stored in hPa). */
export const PRESSURE_BANDS = [
  { lo: -Infinity, hi: 29.8, label: "Below 29.80 inHg" }, { lo: 29.8, hi: 30, label: "29.80–29.99 inHg" },
  { lo: 30, hi: 30.2, label: "30.00–30.19 inHg" }, { lo: 30.2, hi: Infinity, label: "30.20 inHg and up" },
];
export const WIND_BANDS = [
  { lo: 0, hi: 5, label: "0–4 mph" }, { lo: 5, hi: 10, label: "5–9 mph" }, { lo: 10, hi: 15, label: "10–14 mph" }, { lo: 15, hi: Infinity, label: "15 mph and up" },
];

export const HPA_TO_INHG = 0.02953;
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
/** A catch's weight in pounds, or null when it wasn't weighed (never 0). */
export const weightOf = (e: CatchEntry) => { const w = num(e.weight); return w != null && w > 0 ? w : null; };
export const inHg = (e: CatchEntry) => { const p = num(e.pressure); return p == null ? null : Math.round(p * HPA_TO_INHG * 100) / 100; };

/** OpenWeather "main" values and older free text, in a few sky groups. */
export function skyOf(raw?: string | null): string | null {
  const s = (raw || "").toLowerCase();
  if (!s) return null;
  if (/thunder|storm/.test(s)) return "Storms";
  if (/rain|drizzle|shower/.test(s)) return "Rain";
  if (/snow|sleet/.test(s)) return "Snow";
  if (/fog|mist|haze|smoke/.test(s)) return "Fog / Haze";
  if (/overcast|cloud/.test(s)) return "Cloudy";
  if (/clear|sun/.test(s)) return "Clear";
  return null;
}

const band = (v: number | null, bands: { lo: number; hi: number; label: string }[], p: string) => {
  if (v == null) return null;
  const i = bands.findIndex((b) => v >= b.lo && v < b.hi);
  return i < 0 ? null : { key: `${p}${i}`, label: bands[i].label, order: i };
};

const lureKey = (e: CatchEntry) => (e.lure || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
const colorKey = (e: CatchEntry) => (e.color || "").trim().toLowerCase();

/** Which group a catch falls in for a dimension, or null when it has no value (excluded). */
export function groupOf(e: CatchEntry, dim: Dim): { key: string; label: string; order: number } | null {
  if (dim === "water") {
    if (e.waterTemp == null || !Number.isFinite(e.waterTemp)) return null;
    const i = WATER_BANDS.findIndex((b) => e.waterTemp! >= b.lo && e.waterTemp! < b.hi);
    return { key: `w${i}`, label: WATER_BANDS[i].label, order: i };
  }
  if (dim === "time") {
    const h = hourOf(e);
    if (h == null) return null;
    const hh = h < 5 ? h + 24 : h;
    const i = TIME_BANDS.findIndex((b) => hh >= b.lo && hh < b.hi);
    return i < 0 ? null : { key: `t${i}`, label: TIME_BANDS[i].label, order: i };
  }
  if (dim === "weight") return band(weightOf(e), WEIGHT_BANDS, "kg");
  if (dim === "air") return band(num(e.temp), AIR_BANDS, "a");
  if (dim === "pressure") return band(inHg(e), PRESSURE_BANDS, "p");
  if (dim === "wind") return band(num(e.windSpeed), WIND_BANDS, "wd");
  if (dim === "sky") { const k = skyOf(e.skyCondition); return k ? { key: k.toLowerCase(), label: k, order: 0 } : null; }
  if (dim === "technique") {
    const t = techniqueOf(e.lure);
    return t ? { key: t.toLowerCase().replace(/\s+/g, "_"), label: t, order: TECHNIQUES.indexOf(t as typeof TECHNIQUES[number]) } : null;
  }
  if (dim === "lure") {
    const k = lureKey(e);
    return k ? { key: k, label: lureDisplayName(e.lure), order: 0 } : null;
  }
  const c = colorKey(e);
  return c ? { key: c, label: c.charAt(0).toUpperCase() + c.slice(1), order: 0 } : null;
}

/** Catches that have a value for this dimension (the rest are excluded and counted). */
export const eligible = (entries: CatchEntry[], dim: Dim) => entries.filter((e) => groupOf(e, dim));

export function groups(entries: CatchEntry[], dim: Dim, unit: Unit = outingUnit(entries)): Group[] {
  const m = new Map<string, Group & { order: number }>();
  for (const e of entries) {
    const g = groupOf(e, dim);
    if (!g) continue;
    const cur = m.get(g.key) || { key: g.key, label: g.label, order: g.order, count: 0, outings: 0, catches: [] };
    cur.count++;
    cur.catches.push(e);
    m.set(g.key, cur);
  }
  const list = [...m.values()].map((g) => ({ ...g, outings: countOutings(g.catches, unit) }));
  return ORDERED_DIMS.includes(dim)
    ? list.sort((a, b) => a.order - b.order).map(({ order: _o, ...g }) => g)
    : list.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).map(({ order: _o, ...g }) => g);
}

/** The most common value among some catches (e.g. the lure within a water band), with its count. */
export function top(entries: CatchEntry[], dim: Dim): { label: string; key: string; count: number } | null {
  const best = groups(entries, dim, "day").sort((a, b) => b.count - a.count)[0];
  return best ? { label: best.label, key: best.key, count: best.count } : null;
}

// ---------------------------------------------------------------- findings

export type Readiness = { ok: boolean; catches: number; outings: number; needCatches: number; needOutings: number; unit: Unit };

/** Whether this view has enough history for patterns, and how much more it needs. */
export function readiness(entries: CatchEntry[]): Readiness {
  const unit = outingUnit(entries);
  const outings = countOutings(entries, unit);
  return {
    ok: entries.length >= MIN_VIEW && outings >= MIN_VIEW_OUTINGS, catches: entries.length, outings, unit,
    needCatches: Math.max(0, MIN_VIEW - entries.length), needOutings: Math.max(0, MIN_VIEW_OUTINGS - outings),
  };
}

export type Finding = {
  dim: Dim; group: Group; eligibleCount: number; total: number; unit: Unit;
  headline: string; support: string | null;
  /** The lure behind it, for the picture (water/time/color findings use the group's top lure). */
  lure: { key: string; label: string; color?: string | null } | null;
};

const article = (w: string) => (/^[aeiou]/i.test(w) ? "an" : "a");

/** A group qualifies when its view and the group itself both clear the thresholds. */
export function qualifies(g: Group, eligibleEntries: CatchEntry[], unit: Unit): boolean {
  return eligibleEntries.length >= MIN_VIEW && countOutings(eligibleEntries, unit) >= MIN_VIEW_OUTINGS
    && g.count >= MIN_GROUP && g.outings >= MIN_GROUP_OUTINGS;
}

export function findingFor(entries: CatchEntry[], dim: Dim, g: Group): Finding {
  const unit = outingUnit(entries);
  const el = eligible(entries, dim);
  const n = el.length;
  const of = `${g.count} of ${n} fish${n < entries.length && dim === "water" ? " with a water reading" : ""}`;
  const lureTop = top(g.catches, "lure");
  const colorTop = top(g.catches, "color");
  const span = `${g.outings} ${unitWord(unit, g.outings)}`;
  let headline: string, support: string | null = null;
  let lure: Finding["lure"] = lureTop ? { key: lureTop.key, label: lureTop.label } : null;
  if (dim === "water") {
    headline = `${of} came in ${g.label} water.`;
    support = `You caught fish in this range on ${span}.` + (lureTop && lureTop.count >= 2 ? ` The ${lureTop.label.toLowerCase()} accounted for ${lureTop.count} of those ${g.count}.` : "");
  } else if (dim === "lure") {
    headline = `${of} came on ${article(g.label)} ${g.label.toLowerCase()}.`;
    support = `Those ${g.count} catches span ${span}.` + (colorTop && colorTop.count >= 2 ? ` You used ${colorTop.label.toLowerCase()} for ${colorTop.count} of them.` : "");
    lure = { key: g.key, label: g.label, color: colorTop?.label ?? null };
  } else if (dim === "time") {
    const band = TIME_BANDS.find((b) => b.label === g.label);
    headline = `${of} came ${band?.phrase ?? g.label}.`;
    support = `Across ${span}.` + (lureTop && lureTop.count >= 2 ? ` The ${lureTop.label.toLowerCase()} caught ${lureTop.count} of them.` : "");
  } else {
    headline = `${of} came on ${g.label.toLowerCase()}.`;
    support = `Across ${span}.` + (lureTop && lureTop.count >= 2 ? ` Mostly on the ${lureTop.label.toLowerCase()} (${lureTop.count}).` : "");
  }
  return { dim, group: g, eligibleCount: n, total: entries.length, unit, headline, support, lure };
}

/** The one finding Overview leads with: the qualifying group with the largest share, checking
 *  water temperature, lure, time of day and colour. Null when nothing qualifies. */
export function leadFinding(entries: CatchEntry[]): Finding | null {
  const unit = outingUnit(entries);
  let best: { dim: Dim; g: Group; share: number } | null = null;
  for (const dim of ["water", "lure", "time", "color"] as Dim[]) {
    const el = eligible(entries, dim);
    for (const g of groups(entries, dim, unit)) {
      if (!qualifies(g, el, unit)) continue;
      const share = g.count / el.length;
      if (share < 1 && (!best || share > best.share)) best = { dim, g, share };
    }
  }
  return best ? findingFor(entries, best.dim, best.g) : null;
}

// ---------------------------------------------------------------- trips (Fish sessions)

export type SessionRow = {
  id: string; lake_key?: string | null; lake_name?: string | null; status?: string | null;
  started_at?: string | number | null; ended_at?: string | number | null; recorded_s?: number | null; elapsed_s?: number | null;
};

const toDate = (v: string | number | null | undefined) =>
  v == null ? null : new Date(typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : v);

export type TripSummary = { trips: number; hours: number; linkedCatches: number; rate: number | null; zeroCatchTrips: number };

/** Completed Fish sessions in scope, their fishing hours and the catches logged during them. */
export function tripSummary(sessions: SessionRow[], entries: CatchEntry[], lake: string | null, range: DateRange, now = new Date()): TripSummary {
  const done = sessions.filter((s) => {
    if (!s.ended_at && s.status !== "ended" && s.status !== "completed") return false;
    const secs = Number(s.recorded_s ?? 0);
    if (!(secs > 0)) return false;
    const d = toDate(s.started_at);
    if (!d || Number.isNaN(d.getTime()) || !inRange(localDateKey(d.toISOString()), range, now)) return false;
    const k = (s.lake_key || s.lake_name || "").trim().toLowerCase();
    return !lake || k === lake;
  });
  const ids = new Set(done.map((s) => s.id));
  const linked = entries.filter((e) => e.session?.session_id && ids.has(e.session.session_id));
  const hours = done.reduce((t, s) => t + Number(s.recorded_s) / 3600, 0);
  const withCatch = new Set(linked.map((e) => e.session!.session_id));
  return {
    trips: done.length, hours, linkedCatches: linked.length, zeroCatchTrips: done.filter((s) => !withCatch.has(s.id)).length,
    rate: hours > 0 ? linked.length / hours : null,
  };
}

// ---------------------------------------------------------------- personal bests

export function personalBest(entries: CatchEntry[]): CatchEntry | null {
  return entries.filter((e) => Number(e.weight) > 0).sort((a, b) => Number(b.weight) - Number(a.weight))[0] || null;
}

/** "5 lb 4 oz" from decimal pounds. */
export function lbOz(w: number): string {
  let lb = Math.floor(w);
  let oz = Math.round((w - lb) * 16);
  if (oz === 16) { lb += 1; oz = 0; }
  return oz ? `${lb} lb ${oz} oz` : `${lb} lb`;
}

// ---------------------------------------------------------------- totals, records, lakes (Dec 31 2026, ChatGPT stats boards 01–09)

const dedupe = (entries: CatchEntry[]) => { const seen = new Set<string>(); return entries.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))); };
const chrono = (a: CatchEntry, b: CatchEntry) => a.caughtAt.localeCompare(b.caughtAt) || a.id.localeCompare(b.id);

export type Totals = { fish: number; weighed: number; totalLb: number; avgLb: number | null; lakes: number; outings: number; unit: Unit; lures: number };

/** Your numbers. Weights come from unrounded values; unweighed fish count as fish only. */
export function totals(entries: CatchEntry[]): Totals {
  const list = dedupe(entries);
  const unit = outingUnit(list);
  const ws = list.map(weightOf).filter((w): w is number => w != null);
  const totalLb = ws.reduce((t, w) => t + w, 0);
  return {
    fish: list.length, weighed: ws.length, totalLb, avgLb: ws.length ? totalLb / ws.length : null,
    lakes: new Set(list.map(lakeOf).filter(Boolean)).size, outings: countOutings(list, unit), unit,
    lures: new Set(list.map(lureKey).filter(Boolean)).size,
  };
}

export type SpeciesKey = "largemouth" | "smallmouth" | "spotted";
export const SPECIES: { key: SpeciesKey; label: string }[] = [
  { key: "largemouth", label: "Largemouth" }, { key: "smallmouth", label: "Smallmouth" }, { key: "spotted", label: "Spotted" },
];
/** Species arrive in mixed forms ("Largemouth Bass", "spot", "smallie"); a catch saved without one is
 *  a largemouth, as the catch form defaults (same rule as the original Insights). */
export function speciesOf(raw?: string | null): SpeciesKey | null {
  const s = (raw || "largemouth").toLowerCase().replace(/[_\s]*bass$/, "").trim();
  if (s === "spot" || s === "spotted" || s === "kentucky") return "spotted";
  if (s === "smallie" || s === "smallmouth") return "smallmouth";
  if (s === "largemouth" || s === "") return "largemouth";
  return null;
}

export type SpeciesRecord = { species: SpeciesKey; label: string; catch: CatchEntry | null; caught: number };

/** Heaviest weighed fish per species (earliest wins a tie). caught > 0 with catch null means fish but no weights. */
export function speciesRecords(entries: CatchEntry[]): SpeciesRecord[] {
  const list = dedupe(entries).sort(chrono);
  return SPECIES.map(({ key, label }) => {
    const mine = list.filter((e) => speciesOf(e.species) === key);
    let best: CatchEntry | null = null;
    for (const e of mine) { const w = weightOf(e); if (w != null && (!best || w > weightOf(best)!)) best = e; }
    return { species: key, label, catch: best, caught: mine.length };
  });
}

export type BestDay = { date: string; catches: CatchEntry[]; weighed: number; totalLb: number; avgLb: number | null; lakes: string[] };

/** The heaviest local calendar day by the sum of valid weights, then fish count; the earlier day wins a full tie. */
export function bestDay(entries: CatchEntry[]): BestDay | null {
  const days = new Map<string, CatchEntry[]>();
  for (const e of dedupe(entries)) { const k = localDateKey(e.caughtAt); days.set(k, [...(days.get(k) || []), e]); }
  let best: BestDay | null = null;
  for (const [date, catches] of [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ws = catches.map(weightOf).filter((w): w is number => w != null);
    if (!ws.length) continue;
    const totalLb = ws.reduce((t, w) => t + w, 0);
    if (!best || totalLb > best.totalLb + 1e-9 || (Math.abs(totalLb - best.totalLb) < 1e-9 && catches.length > best.catches.length)) {
      best = { date, catches: catches.sort(chrono), weighed: ws.length, totalLb, avgLb: totalLb / ws.length, lakes: [...new Set(catches.map((c) => c.lakeName).filter(Boolean))] };
    }
  }
  return best;
}

export type LakeStat = { key: string; name: string; count: number; outings: number; totalLb: number; weighed: number; topLure: { key: string; label: string; count: number } | null; catches: CatchEntry[] };

export function lakeStats(entries: CatchEntry[]): LakeStat[] {
  const m = new Map<string, CatchEntry[]>();
  for (const e of dedupe(entries)) { const k = lakeOf(e); if (k) m.set(k, [...(m.get(k) || []), e]); }
  return [...m.entries()].map(([key, catches]) => {
    const t = totals(catches);
    return { key, name: catches[0].lakeName || "Unknown water", count: catches.length, outings: t.outings, totalLb: t.totalLb, weighed: t.weighed, topLure: top(catches, "lure"), catches };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Count and share of each group (shares divide by the catches that have a value). */
export function shares(entries: CatchEntry[], dim: Dim): (Group & { share: number })[] {
  const el = eligible(entries, dim);
  return groups(entries, dim).map((g) => ({ ...g, share: el.length ? g.count / el.length : 0 }));
}

/** Technique counts for all five techniques, including those with no fish. */
export function techniqueCounts(entries: CatchEntry[]): { key: string; label: string; count: number; catches: CatchEntry[] }[] {
  const gs = groups(entries, "technique");
  return TECHNIQUES.map((t) => {
    const g = gs.find((x) => x.label === t);
    return { key: t.toLowerCase().replace(/\s+/g, "_"), label: t, count: g?.count ?? 0, catches: g?.catches ?? [] };
  }).sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------- match conditions

export type RangeField = "air" | "water" | "pressure" | "wind";
export const RANGE_FIELDS: { key: RangeField; label: string; unit: string; step: number; digits: number; get: (e: CatchEntry) => number | null }[] = [
  { key: "air", label: "Air temperature", unit: "°F", step: 1, digits: 0, get: (e) => num(e.temp) },
  { key: "water", label: "Water temperature", unit: "°F", step: 1, digits: 0, get: (e) => num(e.waterTemp) },
  { key: "pressure", label: "Pressure", unit: "inHg", step: 0.01, digits: 2, get: inHg },
  { key: "wind", label: "Wind", unit: "mph", step: 1, digits: 0, get: (e) => num(e.windSpeed) },
];

export type Conditions = { sky: string[]; ranges: Partial<Record<RangeField, [number, number]>> };
export const NO_CONDITIONS: Conditions = { sky: [], ranges: {} };
export const isActive = (c: Conditions) => c.sky.length > 0 || Object.keys(c.ranges).length > 0;

export type MatchResult = { matches: CatchEntry[]; missing: Partial<Record<RangeField | "sky", number>>; excluded: number };

/** AND across fields, OR within sky; ranges inclusive. A catch missing a value is excluded only for an active field. */
export function matchConditions(entries: CatchEntry[], c: Conditions): MatchResult {
  const missing: MatchResult["missing"] = {};
  const excludedIds = new Set<string>();
  const matches = dedupe(entries).filter((e) => {
    let ok = true;
    if (c.sky.length) {
      const s = skyOf(e.skyCondition);
      if (!s) { missing.sky = (missing.sky || 0) + 1; excludedIds.add(e.id); ok = false; }
      else if (!c.sky.includes(s)) ok = false;
    }
    for (const f of RANGE_FIELDS) {
      const r = c.ranges[f.key];
      if (!r) continue;
      const v = f.get(e);
      if (v == null) { missing[f.key] = (missing[f.key] || 0) + 1; excludedIds.add(e.id); ok = false; continue; }
      if (v < r[0] - 1e-9 || v > r[1] + 1e-9) ok = false;
    }
    return ok;
  });
  return { matches, missing, excluded: excludedIds.size };
}

/** The full extent of a field across these catches (for slider ends), or null when none has a value. */
export function extent(entries: CatchEntry[], field: RangeField): [number, number] | null {
  const f = RANGE_FIELDS.find((x) => x.key === field)!;
  const vs = entries.map(f.get).filter((v): v is number => v != null);
  if (!vs.length) return null;
  return [Math.floor(Math.min(...vs) / f.step) * f.step, Math.ceil(Math.max(...vs) / f.step) * f.step];
}
