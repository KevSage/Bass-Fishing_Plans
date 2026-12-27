// src/lib/catch-dates.ts
//
// A catch's date and time are the angler's local wall clock (the server stores
// date + time with no zone, and fetches catch-time weather for that local hour).
//
// The app used to format the date with toISOString() (UTC) and the time in local
// time, so any catch after about 7-8 PM Eastern was saved on the next day, and
// every edit-and-save of such a catch moved it one more day forward. Always use
// these helpers to turn a catch time into a calendar day.

const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD of a Date in the device's local time zone. */
export function localDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** HH:MM of a Date in the device's local time zone. */
export function localTimeString(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Calendar day (YYYY-MM-DD, local) of a catch's `caughtAt`.
 * Works for both forms the app holds: server records ("2026-12-20T21:00:00",
 * no zone = local wall clock) and new entries (UTC ISO with "Z").
 * Falls back to the leading date text if the string doesn't parse.
 */
export function localDateKey(caughtAt: string): string {
  const d = new Date(caughtAt);
  return Number.isNaN(d.getTime()) ? caughtAt.slice(0, 10) : localDateString(d);
}
