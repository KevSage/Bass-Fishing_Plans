// src/lib/pick-memory.ts
/**
 * Tie This On changes only when the conditions behind it change (season, water temperature,
 * clarity, light, wind, front); on a steady day it's the same all day. When it does change
 * during the day, say why: "Updated 2:10 PM for rising wind". A new day simply brings a new
 * pick, no note. Remembered per account and water on this phone.
 */

import { readScoped, writeScoped } from "@/lib/account-scope";

export type PickConditions = {
  phase?: string; water_temp_f?: number | null; clarity?: string; light?: string; wind?: string; front?: string;
};

export type Seen = {
  day: string;               // local yyyy-mm-dd
  top: string;               // the leading pick's lure id
  cond: PickConditions;
  note?: string | null;      // why it last changed today
  changedAt?: string | null; // ISO time of that change
};

const KEY = "bc_pick_seen";
const MAX_WATERS = 30;
const WIND_ORDER = ["calm", "breezy", "windy"];

/** The conditions change that explains a new pick, most decisive first. Null if none changed. */
export function changeReason(a: PickConditions, b: PickConditions): string | null {
  if (a.front !== b.front && b.front) {
    if (b.front === "pre_front") return "falling pressure";
    if (b.front === "post_front") return "a passing front";
    return "steadier pressure";
  }
  if (a.phase && b.phase && a.phase !== b.phase) return "the season turning";
  if (a.water_temp_f != null && b.water_temp_f != null && Math.abs(b.water_temp_f - a.water_temp_f) >= 3) {
    return b.water_temp_f > a.water_temp_f ? "warming water" : "cooling water";
  }
  if (a.clarity !== b.clarity && b.clarity) {
    return b.clarity === "muddy" ? "muddier water" : b.clarity === "clear" ? "clearing water" : "stained water";
  }
  if (a.wind !== b.wind && b.wind) {
    const up = WIND_ORDER.indexOf(b.wind) > WIND_ORDER.indexOf(a.wind ?? "");
    return up ? "rising wind" : "dropping wind";
  }
  if (a.light !== b.light && b.light) {
    if (b.light === "low_light") return "clouds moving in";
    if (b.light === "bright_sun") return "skies clearing";
    return "changing light";
  }
  return null;
}

/** What to remember now and the note to show (null on a steady day or a new day). */
export function nextSeen(prev: Seen | null, top: string, cond: PickConditions, now: Date): Seen {
  const day = localDay(now);
  if (!prev || prev.day !== day) return { day, top, cond, note: null, changedAt: null };
  if (prev.top === top) return { ...prev, cond };
  const why = changeReason(prev.cond, cond) || "today's conditions";
  return { day, top, cond, note: `Updated ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} for ${why}`, changedAt: now.toISOString() };
}

export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readAll(): Record<string, Seen> {
  try {
    return JSON.parse(readScoped(KEY) || "{}") as Record<string, Seen>;
  } catch {
    return {};
  }
}

/** Record what was shown for a water and return the note to display, if any. */
export function rememberPick(waterKey: string, top: string, cond: PickConditions, now = new Date()): string | null {
  const all = readAll();
  const next = nextSeen(all[waterKey] ?? null, top, cond, now);
  all[waterKey] = next;
  const keys = Object.keys(all);
  if (keys.length > MAX_WATERS) {
    keys.sort((x, y) => (all[x].day < all[y].day ? -1 : 1)).slice(0, keys.length - MAX_WATERS).forEach((k) => delete all[k]);
  }
  try {
    writeScoped(KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the note is a nicety */
  }
  return next.note ?? null;
}
