// src/lib/insights/overview.ts
//
// What Insights' Overview and the front page of Patterns say (Jan 1 2027, ChatGPT boards O1–O5, P1–P6).
// Pure: the pages only draw these. Counts are shares of the fish you logged, never a measure of what works.

import type { CatchEntry } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";
import { bestBag, lengthOf, longest, type BagRules, type BestBag } from "@/lib/bag";
import { bestDay, eligible, groups, speciesRecords, weightOf, type BestDay, type DateRange, type Dim } from "./engine";

/** Distinct local dates with a catch: what "days" means on Overview, imported catches included. */
export const daysOf = (entries: CatchEntry[]) => new Set(entries.map((e) => localDateKey(e.caughtAt))).size;

const CENTURY = 100, IN_REACH = 50;
/** The bar under your numbers: only Journey's Century Club, over the whole log, once it's within reach. */
export function goalOf(entries: CatchEntry[], lake: string | null, range: DateRange): { have: number; goal: number } | null {
  const have = new Set(entries.map((e) => e.id)).size;
  return !lake && range === "all" && have >= IN_REACH && have < CENTURY ? { have, goal: CENTURY } : null;
}

export type RecordRow =
  | { kind: "species"; label: string; catch: CatchEntry; lb: number }
  | { kind: "longest"; catch: CatchEntry; inches: number }
  | { kind: "day"; day: BestDay }
  | { kind: "bag"; by: "weight" | "length"; bag: BestBag };

/** Records worth a row. A day or a bag of one fish only repeats that fish, and a bag that is the same
 *  fish as the best day repeats the day, so those wait until they say something new. */
export function recordRows(entries: CatchEntry[], rules: BagRules): RecordRow[] {
  const rows: RecordRow[] = [];
  for (const r of speciesRecords(entries)) if (r.catch) rows.push({ kind: "species", label: r.label, catch: r.catch, lb: weightOf(r.catch)! });
  const long = longest(entries);
  if (long) rows.push({ kind: "longest", catch: long, inches: lengthOf(long)! });
  const day = bestDay(entries);
  const dayRow = day && day.weighed >= 2 ? day : null;
  if (dayRow) rows.push({ kind: "day", day: dayRow });
  const heavy = bestBag(entries, { ...rules, by: "weight" });
  if (heavy) {
    const sized = dayRow ? dayRow.catches.filter((c) => weightOf(c) != null).map((c) => c.id) : [];
    const same = !!dayRow && sized.length === heavy.fish.length && heavy.fish.every((f) => sized.includes(f.id));
    if (!same) rows.push({ kind: "bag", by: "weight", bag: heavy });
  } else {
    const long5 = bestBag(entries, { ...rules, by: "length" });
    if (long5) rows.push({ kind: "bag", by: "length", bag: long5 });
  }
  return rows;
}

/** "0–4 & 5–9 mph": tied answers, with a shared unit written once. */
export function joinAnswers(labels: string[]): string {
  const split = labels.map((l) => /^(.*[\d½])(\s?[^\d½]+)$/.exec(l));
  const unit = split[0]?.[2];
  return unit && split.every((m) => m && m[2] === unit) ? split.map((m) => m![1]).join(" & ") + unit : labels.join(" & ");
}

export type TopicAnswer = { answer: string; keys: string[]; count: number; of: number; missing: number };
/** The most common answer for a topic. Catches without a value stay out of the count and are reported
 *  as missing; ties are shown as ties. Null when no catch has a value. */
export function topicAnswer(entries: CatchEntry[], dim: Dim): TopicAnswer | null {
  const of = eligible(entries, dim).length;
  if (!of) return null;
  const list = groups(entries, dim);
  const count = Math.max(...list.map((g) => g.count));
  const lead = list.filter((g) => g.count === count);
  return { answer: lead.length <= 2 ? joinAnswers(lead.map((g) => g.label)) : `${lead.length}-way tie`, keys: lead.map((g) => g.key), count, of, missing: entries.length - of };
}
export const countText = (a: TopicAnswer) => (a.keys.length > 1 ? `${a.count} each of ${a.of}` : `${a.count} of ${a.of}`);

const GAP: Record<Dim, [string, string]> = {
  lure: ["None logged", "no lure logged"], color: ["None logged", "no color logged"], technique: ["None logged", "no technique"],
  water: ["No readings", "no water reading"], air: ["No readings", "no air temperature"], pressure: ["No readings", "no pressure reading"],
  wind: ["No readings", "no wind reading"], sky: ["No readings", "no sky recorded"], time: ["No times", "no time"], weight: ["None weighed", "no weight"],
};
export const emptyAnswer = (dim: Dim) => GAP[dim][0];
/** "5 catches have no lure logged.", or null when every catch has one. */
export const missingText = (n: number, dim: Dim) => (n > 0 ? `${n} ${n === 1 ? "catch has" : "catches have"} ${GAP[dim][1]}.` : null);
