// src/lib/sheet-snap.ts
/**
 * Where the lake drawer comes to rest (Clarity 2.0 Explore). Pure, so the rules are
 * testable without a browser.
 *
 * Positions are the drawer's top edge in px from the top of its container:
 * expanded (smallest y) < middle < collapsed (largest y).
 */

export type Detent = "collapsed" | "middle" | "expanded";

export type Stops = Record<Detent, number>;

/** A flick faster than this (px per ms) moves one detent in its direction. */
export const FLICK = 0.45;

export function stops(containerH: number, collapsedH: number, opts: { top?: number; middle?: number } = {}): Stops {
  const top = opts.top ?? 0;
  const collapsed = Math.max(top, containerH - collapsedH);
  // The middle shows the fishing actions and leaves the lake visible above
  const middle = Math.min(collapsed, Math.max(top, Math.round(containerH * (1 - (opts.middle ?? 0.6)))));
  return { expanded: top, middle, collapsed };
}

const ORDER: Detent[] = ["expanded", "middle", "collapsed"];

/** Rest position after a release at `y` moving at `vy` (px/ms, + = down). */
export function snap(y: number, vy: number, s: Stops): Detent {
  if (Math.abs(vy) >= FLICK) {
    const down = vy > 0;
    const next = down
      ? ORDER.find((d) => s[d] > y + 1)                      // first detent below the finger
      : [...ORDER].reverse().find((d) => s[d] < y - 1);    // first detent above it
    if (next) return next;
    return down ? "collapsed" : "expanded";
  }
  return ORDER.reduce((best, d) => (Math.abs(s[d] - y) < Math.abs(s[best] - y) ? d : best), "collapsed" as Detent);
}

/** Follow the finger, resisting past the ends. */
export function follow(y: number, s: Stops): number {
  const lo = s.expanded;
  const hi = s.collapsed;
  if (y < lo) return lo - (lo - y) * 0.25;
  if (y > hi) return hi + (y - hi) * 0.25;
  return y;
}

/**
 * Who owns a vertical drag that starts on the drawer's content: the drawer, or the
 * content's own scroll. Below full height the drawer always moves. At full height the
 * content scrolls, except a downward drag with the content already at its top, which
 * hands back to the drawer.
 */
export function dragOwner(detent: Detent, scrollTop: number, dy: number): "sheet" | "content" {
  if (detent !== "expanded") return "sheet";
  return scrollTop <= 0 && dy > 0 ? "sheet" : "content";
}
