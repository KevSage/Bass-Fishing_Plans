// src/features/plans/trip.ts
/**
 * The plan builder's trip settings (Clarity 2.0): date, fishing window, access, clarity,
 * strategy. Pure, so the rules are testable: lake-local times, the window's ISO instants
 * (with the lake's UTC offset), validation, and the remembered last-used window.
 *
 * Rules agreed Dec 28 2026: first use is four hours, then the last window that was used;
 * presets 1/2/3/4/6 h, custom, sunrise to sunset; "Now" only for today; times are the
 * lake's own clock; never silently move an endpoint.
 */

import { readScoped, writeScoped } from "@/lib/account-scope";

export type StartMode = "now" | "sunrise" | "time";
export type Access = "bank" | "kayak" | "boat";
export type Clarity = "clear" | "stained" | "muddy" | "unknown";

export type Trip = {
  dayOffset: number;            // 0 = today (lake-local) … 7
  startMode: StartMode;
  time: string;                 // "07:00" (24 h) when startMode is "time"
  duration: number | "daylight"; // minutes, or sunrise to sunset
  access: Access;
  clarity: Clarity;
};

export const PRESETS = [60, 120, 180, 240, 360];
export const MAX_DAYS = 7;
export const FIRST_USE_MINUTES = 240;

const KEY = "bc_trip_last";

export function defaultTrip(saved?: Partial<Trip> | null): Trip {
  return {
    dayOffset: 0,
    startMode: saved?.startMode && saved.startMode !== "now" ? saved.startMode : "now",
    time: saved?.time || "07:00",
    duration: saved?.duration ?? FIRST_USE_MINUTES,
    access: saved?.access || "boat",
    clarity: "unknown",          // clarity is about today's water: never carried over
  };
}

export function loadTrip(): Trip {
  try {
    return defaultTrip(JSON.parse(readScoped(KEY) || "null"));
  } catch {
    return defaultTrip(null);
  }
}

/** Remember the window and access after a successful generation. */
export function rememberTrip(t: Trip): void {
  try {
    writeScoped(KEY, JSON.stringify({ startMode: t.startMode, time: t.time, duration: t.duration, access: t.access }));
  } catch {
    /* a nicety */
  }
}

// ---------------------------------------------------------------- lake-local time

/** The lake's local wall clock for an instant, as {date "yyyy-mm-dd", minutes since midnight}. */
export function lakeClock(at: Date, offsetSec: number): { date: string; minutes: number } {
  const t = new Date(at.getTime() + offsetSec * 1000);
  const date = t.toISOString().slice(0, 10);
  return { date, minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "7:41 AM" -> 461 minutes; null if it doesn't parse. */
export function parseClock(s: string | null | undefined): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AP]M)\s*$/i.exec(s || "");
  if (!m) return null;
  let h = parseInt(m[1], 10) % 12;
  if (m[3].toUpperCase() === "PM") h += 12;
  return h * 60 + parseInt(m[2], 10);
}

export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export function label(min: number): string {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function offsetStr(offsetSec: number): string {
  const sign = offsetSec < 0 ? "-" : "+";
  const a = Math.abs(offsetSec);
  return `${sign}${String(Math.floor(a / 3600)).padStart(2, "0")}:${String(Math.floor((a % 3600) / 60)).padStart(2, "0")}`;
}

/** ISO instant for a lake-local date and minutes since midnight (minutes may pass midnight). */
export function isoAt(date: string, minutes: number, offsetSec: number): string {
  const day = addDays(date, Math.floor(minutes / 1440));
  return `${day}T${hhmm(((minutes % 1440) + 1440) % 1440)}:00${offsetStr(offsetSec)}`;
}

export type Sun = { sunrise: number | null; sunset: number | null };

export type Resolved =
  | { ok: true; start: string; end: string; minutes: number; date: string; startMin: number; endMin: number }
  | { ok: false; error: string };

/** The window the trip describes, or why it can't be planned. Never moves an endpoint silently. */
export function resolveWindow(t: Trip, now: Date, offsetSec: number, sun: Sun): Resolved {
  const today = lakeClock(now, offsetSec);
  const date = addDays(today.date, t.dayOffset);
  if (t.dayOffset < 0 || t.dayOffset > MAX_DAYS) return { ok: false, error: `Plans cover today and the next ${MAX_DAYS} days.` };

  let startMin: number;
  if (t.startMode === "now") {
    if (t.dayOffset !== 0) return { ok: false, error: "“Now” is only for today. Pick a time or sunrise." };
    startMin = Math.ceil(today.minutes / 15) * 15;           // the next quarter hour
  } else if (t.startMode === "sunrise") {
    if (sun.sunrise == null) return { ok: false, error: "Sunrise isn't known for that day yet. Pick a time." };
    startMin = sun.sunrise;
  } else {
    const m = /^(\d{2}):(\d{2})$/.exec(t.time);
    if (!m) return { ok: false, error: "Pick a start time." };
    startMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }

  let endMin: number;
  if (t.duration === "daylight") {
    if (sun.sunrise == null || sun.sunset == null) return { ok: false, error: "Sunrise and sunset aren't known for that day yet." };
    if (t.startMode !== "sunrise" && startMin >= sun.sunset) return { ok: false, error: "That start is after sunset." };
    endMin = sun.sunset;
  } else {
    if (!(t.duration >= 15 && t.duration <= 16 * 60)) return { ok: false, error: "Pick a length between 15 minutes and 16 hours." };
    endMin = startMin + t.duration;
  }
  if (endMin <= startMin) return { ok: false, error: "The window has to end after it starts." };
  if (t.dayOffset === 0 && t.startMode !== "now" && startMin < today.minutes - 15) {
    return { ok: false, error: `${label(startMin)} has already passed today. Pick a later time or Now.` };
  }
  return { ok: true, start: isoAt(date, startMin, offsetSec), end: isoAt(date, endMin, offsetSec),
           minutes: endMin - startMin, date, startMin, endMin };
}

export function durationLabel(min: number): string {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} hr${h > 1 ? "s" : ""}${m ? ` ${m} min` : ""}` : `${m} min`;
}

export function dayLabel(offset: number, date: string): string {
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

/** Lure catalog id -> the name the plan server uses ("flat_sided_crankbait" -> "flat-sided crankbait"). */
export const serverLureName = (id: string) => id.replace(/_/g, " ").replace("flat sided", "flat-sided");
