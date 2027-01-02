// src/lib/bag.ts
//
// Fish by length as well as weight (Kevin, Jan 1 2027): a length is the number a photo on a board can
// prove, and it's how kayak and small-boat events score. Pure, apart from the remembered rules.
//   - a bag is your best five, by weight or by inches
//   - inches count rounded DOWN to the quarter, as tournaments score them; the catch keeps what you typed
//   - a minimum length (off until you set one) leaves out fish measured under it
// This is practice under tournament rules, not an event: no check-in, no standings.

import { lbOz, wholeOz } from "@/lib/weight";
import { useSyncExternalStore } from "react";
import type { CatchEntry } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";
import { SPECIES, speciesOf, weightOf, type SpeciesKey } from "@/lib/insights/engine";

export type BagBy = "weight" | "length";
export type BagRules = { by: BagBy; count: number; minIn: number };
export const DEFAULT_RULES: BagRules = { by: "weight", count: 5, minIn: 0 };
export const BAG_COUNTS = [3, 5, 7];
export const BAG_MINIMUMS = [0, 10, 12, 13, 14];

type Sized = { weight?: unknown; length?: unknown };
/** Measured length in inches, or null when it wasn't measured (never 0). */
export const lengthOf = (e: Sized) => { const n = Number(e.length); return Number.isFinite(n) && n > 0 ? n : null; };
/** Down to the quarter inch. The nudge keeps 18.25 from landing on 18 through rounding noise. */
export const quarterDown = (n: number) => Math.floor(n * 4 + 1e-6) / 4;

const FRACTION: Record<string, string> = { "0.25": "¼", "0.5": "½", "0.75": "¾" };
/** "18¼ in"; a length off the quarter stays as typed ("18.3 in"). */
export function inches(n: number): string {
  const whole = Math.floor(n + 1e-6), part = Math.round((n - whole) * 100) / 100;
  if (part <= 0) return `${whole} in`;
  const f = FRACTION[String(part)];
  return f ? `${whole || ""}${f} in` : `${Math.round(n * 100) / 100} in`;
}
export const pounds = lbOz;
/** A catch's size in words, the unit you ask for first: "4 lb 8 oz", "18¼ in", or null. */
export function sizeText(e: Sized, by: BagBy = "weight"): string | null {
  const w = Number(e.weight) > 0 ? pounds(Number(e.weight)) : null;
  const l = lengthOf(e) != null ? inches(lengthOf(e)!) : null;
  return by === "length" ? l ?? w : w ?? l;
}

const score = (e: Sized, by: BagBy) => {
  if (by === "length") { const l = lengthOf(e); return l == null ? null : quarterDown(l); }
  const w = Number(e.weight);
  return Number.isFinite(w) && w > 0 ? wholeOz(w) : null;
};
export const amount = (n: number, by: BagBy) => (by === "length" ? inches(n) : pounds(n));

export type Bag<T> = {
  fish: { entry: T; size: number }[];   // best first
  total: number;
  full: boolean;
  /** With a full bag: the next fish has to be bigger than this to help. */
  toBeat: number | null;
  unsized: number;                      // no weight (or length) on the catch
  /** In the bag by weight with a minimum set, but never measured: counted, and said so (Kevin, Jan 1). */
  unmeasured: number;
  short: number;                        // measured under the minimum
};

export function bagOf<T extends Sized>(list: T[], rules: BagRules): Bag<T> {
  let unsized = 0, short = 0;
  const fish: { entry: T; size: number }[] = [];
  for (const e of list) {
    const l = lengthOf(e);
    if (rules.minIn > 0 && l != null && quarterDown(l) < rules.minIn) { short++; continue; }
    const size = score(e, rules.by);
    if (size == null) unsized++; else fish.push({ entry: e, size });
  }
  fish.sort((a, b) => b.size - a.size);
  const best = fish.slice(0, rules.count);
  const full = best.length >= rules.count;
  return { fish: best, total: best.reduce((t, f) => t + f.size, 0), full, toBeat: full ? best[best.length - 1].size : null, unsized, short,
    unmeasured: rules.minIn > 0 && rules.by === "weight" ? best.filter((f) => lengthOf(f.entry) == null).length : 0 };
}

/** "14 lb 4 oz" / "71¼ in" for the best five, or null when nothing was weighed or measured. */
export function bestFive(list: Sized[], by: BagBy, count = 5): string | null {
  const b = bagOf(list, { by, count, minIn: 0 });
  return b.fish.length ? amount(b.total, by) : null;
}

/** One local day on one water: what a bag is made of. */
export const bagDay = (e: CatchEntry) => `${localDateKey(e.caughtAt)}|${(e.lakeKey || e.lakeName || "").trim().toLowerCase()}`;
export type BestBag = { total: number; fish: CatchEntry[]; date: string; lake: string | null };
/** Your best bag: one day on one water, at least two fish. The earlier day wins a tie. */
export function bestBag(entries: CatchEntry[], rules: BagRules, skip?: (e: CatchEntry) => boolean): BestBag | null {
  const days = new Map<string, CatchEntry[]>();
  for (const e of new Map(entries.map((x) => [x.id, x])).values()) {
    if (skip?.(e)) continue;
    const k = bagDay(e);
    days.set(k, [...(days.get(k) || []), e]);
  }
  let best: BestBag | null = null;
  for (const [k, list] of [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const b = bagOf(list, rules);
    if (b.fish.length < 2 || (best && b.total <= best.total + 1e-9)) continue;
    best = { total: b.total, fish: b.fish.map((f) => f.entry), date: k.split("|")[0], lake: list[0].lakeName || null };
  }
  return best;
}

export type LengthRecord = { species: SpeciesKey; label: string; catch: CatchEntry };
/** Longest measured fish per species (earliest wins a tie). Species with none are left out. */
export function longestRecords(entries: CatchEntry[]): LengthRecord[] {
  const list = [...new Map(entries.map((e) => [e.id, e])).values()].sort((a, b) => a.caughtAt.localeCompare(b.caughtAt) || a.id.localeCompare(b.id));
  return SPECIES.flatMap(({ key, label }) => {
    let best: CatchEntry | null = null;
    for (const e of list) if (speciesOf(e.species) === key && lengthOf(e) != null && (!best || lengthOf(e)! > lengthOf(best)!)) best = e;
    return best ? [{ species: key, label, catch: best }] : [];
  });
}
export const longest = (entries: CatchEntry[]) =>
  longestRecords(entries).map((r) => r.catch).sort((a, b) => lengthOf(b)! - lengthOf(a)!)[0] ?? null;

/** Heaviest (or longest) of its species, once there are two to compare. The earliest wins a tie. */
export function isBest(entry: CatchEntry, all: CatchEntry[], by: BagBy): boolean {
  const of = (e: CatchEntry) => (by === "length" ? lengthOf(e) : weightOf(e));
  const mine = of(entry);
  if (mine == null) return false;
  const rest = all.filter((e) => e.id !== entry.id && speciesOf(e.species) === speciesOf(entry.species) && of(e) != null);
  return rest.length > 0 && rest.every((e) => of(e)! < mine || (of(e) === mine && e.caughtAt > entry.caughtAt));
}

// ---------------------------------------------------------------- the rules you practise under, on this phone
const LS = "bc_bag_rules";
function load(): BagRules {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || "null");
    if (v && typeof v === "object") {
      return { by: v.by === "length" ? "length" : "weight", count: BAG_COUNTS.includes(v.count) ? v.count : 5, minIn: BAG_MINIMUMS.includes(v.minIn) ? v.minIn : 0 };
    }
  } catch { /* optional */ }
  return DEFAULT_RULES;
}
let rules = load();
const listeners = new Set<() => void>();
export const getBagRules = () => rules;
export function setBagRules(p: Partial<BagRules>) {
  rules = { ...rules, ...p };
  try { localStorage.setItem(LS, JSON.stringify(rules)); } catch { /* optional */ }
  listeners.forEach((l) => l());
}
export const useBagRules = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, getBagRules, getBagRules);
