// src/lib/nearby-spot.ts
//
// Pointing out a saved spot as you come near it, even if you never picked it (Kevin, Jan 1: you
// save a brush pile in June, drift past it in October, and Clarity remembers). Pure.
//   - within 60 yd it shows; it goes away once you're 75 yd off, so drifting on the line doesn't flicker
//   - once per approach: it can show again only after 15 seconds past 75 yd with a good fix (ChatGPT's
//     round 3 rule), so one stray GPS point never buzzes twice
//   - one at a time, the nearest you haven't been shown
//   - a spot you just saved, or were just guided to, isn't news: it counts as shown

export const NEAR_YD = 60;
export const LEFT_YD = 75;
export const LEFT_MS = 15_000;
export const FISH_HERE_YD = 40;

/** away: when each shown spot was first seen out of reach. */
export type NearbyState = { id: string | null; seen: string[]; away: Record<string, number> };
export const NOBODY: NearbyState = { id: null, seen: [], away: {} };
/** fresh: saved since the last look, so you're standing on it. True once, not for the whole trip. */
export type SpotAt = { id: string; yd: number; fresh?: boolean };

/** quiet "guiding": what's in range counts as shown. quiet "off": nothing shows, nothing is used up. */
export function nextNearby(prev: NearbyState, spots: SpotAt[], quiet: "guiding" | "off" | null, now: number): NearbyState & { announce: boolean } {
  if (quiet === "off") return { id: null, seen: prev.seen, away: {}, announce: false };
  const yd = new Map(spots.map((s) => [s.id, s.yd]));
  const away: Record<string, number> = {};
  const seen = prev.seen.filter((id) => {
    if ((yd.get(id) ?? Infinity) <= LEFT_YD) return true;
    const since = prev.away[id] ?? now;
    if (now - since >= LEFT_MS) return false;
    away[id] = since;
    return true;
  });
  const near = spots.filter((s) => s.yd <= NEAR_YD).sort((a, b) => a.yd - b.yd);
  const mark = (id: string) => { if (!seen.includes(id)) seen.push(id); };
  if (quiet === "guiding") {
    near.forEach((s) => mark(s.id));
    return { id: null, seen, away, announce: false };
  }
  near.filter((s) => s.fresh).forEach((s) => mark(s.id));
  const still = prev.id && (yd.get(prev.id) ?? Infinity) <= LEFT_YD ? prev.id : null;
  const next = near.find((s) => !seen.includes(s.id));
  if (next && (!still || next.yd < yd.get(still)!)) {
    mark(next.id);
    return { id: next.id, seen, away, announce: true };
  }
  return { id: still, seen, away, announce: false };
}

/** Why it's worth a cast: your note first, else the fish caught there, else what it is. */
export function spotReason(note: string | null | undefined, fishHere: number, kind: string): string {
  const n = (note || "").trim().split("\n")[0];
  if (n) return n.length > 60 ? `${n.slice(0, 58).trimEnd()}…` : n;
  if (fishHere > 0) return `${fishHere} fish here`;
  return kind;
}
