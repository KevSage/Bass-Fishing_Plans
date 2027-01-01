// src/lib/insights/journey.ts
//
// Journey (Dec 31 2026, ChatGPT boards 19–24, 27 and its handoff): the angler's story from their own
// log. Free for everyone. No XP or levels; the original badges are kept (Technique Master is shown as
// "Versatile", which is what it always counted: five different lures).
//
// Rules from the handoff:
//   - Firsts and record increases are derived over the angler's whole log in time order, THEN
//     filtered by lake and date, so a "first" is always first-ever, never first-in-view.
//   - One catch that earned several milestones is one story entry.
//   - Records count only weighed fish (missing weights are never zero).
//   - Badges and milestones are recomputed from the catches every time: edits, imports and deletes
//     are reflected, and nothing earned can be lost by renaming.

import type { CatchEntry } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";
import { lureDisplayName } from "@/data/lures";
import { techniqueOf, TECHNIQUES } from "@/data/lure-options";
import { inches, lengthOf } from "@/lib/bag";
import { inRange, speciesOf, weightOf, SPECIES, type DateRange } from "@/lib/insights/engine";

export type MilestoneKind = "pb" | "length" | "badge" | "weight" | "species" | "lake" | "technique";
export type Tier = "bronze" | "silver" | "gold" | "platinum" | "obsidian";
export type Milestone = { id: string; kind: MilestoneKind; title: string; detail: string; tier?: Tier };
export type StoryEntry = { catch: CatchEntry; date: string; milestones: Milestone[] };

const lakeKey = (e: CatchEntry) => (e.lakeKey || e.lakeName || "").trim().toLowerCase();
const lureKey = (e: CatchEntry) => (e.lure || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
const chrono = (a: CatchEntry, b: CatchEntry) => a.caughtAt.localeCompare(b.caughtAt) || a.id.localeCompare(b.id);
const fmt = (w: number) => `${Math.round(w * 100) / 100} lb`;
const speciesWord = (k: string) => SPECIES.find((s) => s.key === k)?.label.toLowerCase() ?? "bass";

const WEIGHT_FIRSTS: { lb: number; title: string; badge?: { id: string; title: string; tier: Tier } }[] = [
  { lb: 3, title: "Your first 3 lb bass" },
  { lb: 5, title: "The 5lb Club", badge: { id: "lunker_5", title: "The 5lb Club", tier: "gold" } },
  { lb: 8, title: "Your first 8 lb bass" },
  { lb: 10, title: "Double Digit", badge: { id: "double_digit", title: "Double Digit", tier: "obsidian" } },
];

const PRIORITY: MilestoneKind[] = ["pb", "length", "badge", "weight", "species", "lake", "technique"];

/** Every catch that earned something, newest first. */
export function story(all: CatchEntry[]): StoryEntry[] {
  const list = [...new Map(all.map((e) => [e.id, e])).values()].sort(chrono);
  const out: StoryEntry[] = [];
  const best: Record<string, number> = {}, longest: Record<string, number> = {};
  const seenSpecies = new Set<string>(), seenLakes = new Set<string>(), seenTech = new Set<string>(), seenLures = new Set<string>();
  let maxW = 0;
  list.forEach((e, i) => {
    const ms: Milestone[] = [];
    const w = weightOf(e);
    const sp = speciesOf(e.species);
    const lk = lakeKey(e);
    const tech = techniqueOf(e.lure);
    const lure = lureKey(e);
    if (i === 0) ms.push({ id: "getting_started", kind: "badge", title: "First Cast", detail: "Your first logged bass", tier: "bronze" });
    if (sp && w != null) {
      if (best[sp] != null && w > best[sp] + 1e-9) ms.push({ id: `pb_${sp}`, kind: "pb", title: "New personal best", detail: `${fmt(w)} ${speciesWord(sp)}` });
      if (best[sp] == null || w > best[sp]) best[sp] = w;
    }
    const l = lengthOf(e);
    if (sp && l != null) {
      if (longest[sp] != null && l > longest[sp] + 1e-9) ms.push({ id: `long_${sp}`, kind: "length", title: "Your longest yet", detail: `${inches(l)} ${speciesWord(sp)}` });
      if (longest[sp] == null || l > longest[sp]) longest[sp] = l;
    }
    if (w != null) {
      for (const f of WEIGHT_FIRSTS) {
        if (w >= f.lb && maxW < f.lb) {
          ms.push(f.badge ? { id: f.badge.id, kind: "badge", title: f.badge.title, detail: `First bass of ${f.lb} lb or more`, tier: f.badge.tier }
            : { id: `w${f.lb}`, kind: "weight", title: f.title, detail: fmt(w) });
        }
      }
      maxW = Math.max(maxW, w);
    }
    if (sp && !seenSpecies.has(sp)) { if (i > 0) ms.push({ id: `sp_${sp}`, kind: "species", title: `Your first ${speciesWord(sp)}`, detail: e.lakeName || "" }); seenSpecies.add(sp); }
    if (lk && !seenLakes.has(lk)) {
      seenLakes.add(lk);
      if (i > 0) ms.push({ id: `lake_${lk}`, kind: "lake", title: `First fish on ${e.lakeName}`, detail: `Lake ${seenLakes.size}` });
      if (seenLakes.size === 5) ms.push({ id: "lake_hopper", kind: "badge", title: "Lake Hopper", detail: "Catches on 5 lakes", tier: "silver" });
    }
    if (tech && !seenTech.has(tech)) { seenTech.add(tech); if (i > 0) ms.push({ id: `tech_${tech}`, kind: "technique", title: `First ${tech.toLowerCase()} fish`, detail: lureDisplayName(e.lure) }); }
    if (lure && !seenLures.has(lure)) {
      seenLures.add(lure);
      if (seenLures.size === 5) ms.push({ id: "technique_master", kind: "badge", title: "Versatile", detail: "Catches on 5 different lures", tier: "gold" });
    }
    if (i === 99) ms.push({ id: "century_club", kind: "badge", title: "Century Club", detail: "100 catches logged", tier: "platinum" });
    if (ms.length) out.push({ catch: e, date: localDateKey(e.caughtAt), milestones: ms.sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind)) });
  });
  return out.reverse();
}

/** The story limited to a lake and dates (derived over the whole log first). */
export function storyIn(all: CatchEntry[], lake: string | null, range: DateRange, now = new Date()): StoryEntry[] {
  return story(all).filter((s) => (!lake || lakeKey(s.catch) === lake) && inRange(s.date, range, now));
}

/** The earned badges (each once), newest first. */
export function badges(all: CatchEntry[]): (Milestone & { catch: CatchEntry })[] {
  return story(all).flatMap((s) => s.milestones.filter((m) => m.kind === "badge").map((m) => ({ ...m, catch: s.catch })));
}

/** The next unearned milestone within reach, in a fixed order, or null when all are earned. */
export function nextMilestone(all: CatchEntry[]): { title: string; detail: string } | null {
  const n = new Set(all.map((e) => e.id)).size;
  const maxW = Math.max(0, ...all.map((e) => weightOf(e) ?? 0));
  const lakes = new Set(all.map(lakeKey).filter(Boolean)).size;
  const lures = new Set(all.map(lureKey).filter(Boolean)).size;
  if (n === 0) return { title: "First Cast", detail: "Log your first bass. A photo is optional." };
  if (maxW < 3) return { title: "Your first 3 lb bass", detail: maxW > 0 ? `Your biggest so far is ${fmt(maxW)}.` : "Add a weight to a catch to start your records." };
  if (lakes < 5) return { title: "Lake Hopper", detail: `Catch a fish on ${5 - lakes} more ${5 - lakes === 1 ? "lake" : "lakes"}.` };
  if (lures < 5) return { title: "Versatile", detail: `Catch a fish on ${5 - lures} more ${5 - lures === 1 ? "lure" : "lures"}.` };
  if (maxW < 5) return { title: "The 5lb Club", detail: `Your biggest so far is ${fmt(maxW)}.` };
  if (n < 100) return { title: "Century Club", detail: `${100 - n} more ${100 - n === 1 ? "catch" : "catches"} to 100.` };
  if (maxW < 10) return { title: "Double Digit", detail: `A 10 lb bass. Your biggest so far is ${fmt(maxW)}.` };
  return null;
}

// ---------------------------------------------------------------- seasons

export const SEASON_NAMES = ["Spawn / Spring", "Summer Peak", "Fall Transition", "Winter / Pre-Spawn"] as const;

/** The app's seasons: Mar–May, Jun–Sep, Oct–Nov, Dec–Feb (winter runs across the new year). */
export function seasonOf(dateKey: string): { key: string; name: string; label: string; order: number } {
  const [y, m] = dateKey.split("-").map(Number);
  if (m >= 3 && m <= 5) return { key: `${y}-1`, name: SEASON_NAMES[0], label: `Spring ${y}`, order: y * 10 + 1 };
  if (m >= 6 && m <= 9) return { key: `${y}-2`, name: SEASON_NAMES[1], label: `Summer ${y}`, order: y * 10 + 2 };
  if (m >= 10 && m <= 11) return { key: `${y}-3`, name: SEASON_NAMES[2], label: `Fall ${y}`, order: y * 10 + 3 };
  const wy = m === 12 ? y : y - 1;
  return { key: `${wy}-4`, name: SEASON_NAMES[3], label: `Winter ${wy}–${String(wy + 1).slice(2)}`, order: wy * 10 + 4 };
}

export type Chapter = {
  key: string; name: string; label: string; live: boolean; catches: CatchEntry[]; weighed: number;
  heaviest: CatchEntry | null; lakes: string[]; topLures: { key: string; label: string; count: number }[]; topLake: { name: string; count: number } | null;
};

/** Season chapters, newest first. The current season is live even with no catches yet. */
export function chapters(entries: CatchEntry[], now = new Date()): Chapter[] {
  const m = new Map<string, CatchEntry[]>();
  for (const e of entries) { const k = seasonOf(localDateKey(e.caughtAt)).key; m.set(k, [...(m.get(k) || []), e]); }
  const cur = seasonOf(localDateKey(now.toISOString()));
  if (!m.has(cur.key)) m.set(cur.key, []);
  return [...m.entries()].map(([key, catches]) => {
    const s = seasonOf(catches[0] ? localDateKey(catches[0].caughtAt) : localDateKey(now.toISOString()));
    const ws = catches.filter((c) => weightOf(c) != null);
    const heaviest = [...ws].sort((a, b) => weightOf(b)! - weightOf(a)! || chrono(a, b))[0] ?? null;
    const lureCounts = new Map<string, { key: string; label: string; count: number }>();
    for (const c of catches) { const k = lureKey(c); if (!k) continue; const o = lureCounts.get(k) || { key: k, label: lureDisplayName(c.lure), count: 0 }; o.count++; lureCounts.set(k, o); }
    const maxL = Math.max(0, ...[...lureCounts.values()].map((l) => l.count));
    const lakeCounts = new Map<string, number>();
    for (const c of catches) if (c.lakeName) lakeCounts.set(c.lakeName, (lakeCounts.get(c.lakeName) || 0) + 1);
    const topLakeEntry = [...lakeCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      key, name: s.name, label: s.label, live: key === cur.key, catches: catches.sort(chrono), weighed: ws.length, heaviest,
      lakes: [...lakeCounts.keys()],
      topLures: maxL > 0 ? [...lureCounts.values()].filter((l) => l.count === maxL) : [],
      topLake: topLakeEntry ? { name: topLakeEntry[0], count: topLakeEntry[1] } : null,
      _order: s.order,
    } as Chapter & { _order: number };
  }).sort((a, b) => (b as any)._order - (a as any)._order);
}

// ---------------------------------------------------------------- range (technique ranks)

export const RANKS = [
  { min: 1, name: "Initiated" }, { min: 10, name: "Competent" }, { min: 50, name: "Dialed" },
  { min: 100, name: "Specialist" }, { min: 500, name: "Elite" },
];

export type TechniqueRank = { technique: string; count: number; lit: number; rank: string | null; next: string | null };

/** Each technique's rank: lit steps at 1, 10, 50, 100 and 500 fish, and what the next rank needs. */
export function ranks(entries: CatchEntry[]): TechniqueRank[] {
  return TECHNIQUES.map((t) => {
    const count = entries.filter((e) => techniqueOf(e.lure) === t).length;
    const lit = RANKS.filter((r) => count >= r.min).length;
    const nxt = RANKS[lit];
    return { technique: t, count, lit, rank: lit ? RANKS[lit - 1].name : null, next: nxt ? `${nxt.min - count} to ${nxt.name}` : null };
  }).sort((a, b) => b.count - a.count);
}
