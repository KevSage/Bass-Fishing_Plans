// src/lib/spot-names.ts
//
// Name ideas for a new spot (Kevin, Jan 1: a name is hard to think of on the water, and names divide
// the lake into sections). Built from what the phone already knows, offline: where the spot sits on
// the lake, which bank it's against, and the type, feature and depth the angler picked.
//   "Northwest dock" · "West bank dock" · "9 ft dock"
// Pure. Only says what the outline supports: no lake outline, no direction; a rough outline
// (a few points) gives a section but never a bank.

import type { Pt } from "@/lib/explore-selection";

const M_PER_DEG = 111_320;
const BANK_M = 45;              // this close to the shoreline = on that bank
const BANK_MIN_POINTS = 60;     // fewer points is a rough trace, not a shoreline
const NARROW = 0.45;            // a long thin lake is only split along its length

type NS = "North" | "South" | "";
type EW = "East" | "West" | "";
export type Section = { ns: NS; ew: EW };

const xy = (p: Pt, o: Pt) => ({ x: (p.lng - o.lng) * M_PER_DEG * Math.cos((o.lat * Math.PI) / 180), y: (p.lat - o.lat) * M_PER_DEG });

/** Which ninth of the lake (thirds each way); a long thin lake is split along its length only. */
export function sectionOf(p: Pt, ring: Pt[]): Section | null {
  if (ring.length < 3) return null;
  const pts = ring.map((r) => xy(r, p));          // the spot is the origin
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  if (!(w > 0 && h > 0)) return null;
  const u = -Math.min(...xs) / w, v = -Math.min(...ys) / h;   // 0..1 from the west / south edge
  const ns: NS = h < w * NARROW ? "" : v > 2 / 3 ? "North" : v < 1 / 3 ? "South" : "";
  const ew: EW = w < h * NARROW ? "" : u > 2 / 3 ? "East" : u < 1 / 3 ? "West" : "";
  return { ns, ew };
}

/** The bank the spot is against, when the shoreline is traced well enough to say. */
export function bankOf(p: Pt, ring: Pt[]): "North" | "South" | "East" | "West" | null {
  if (ring.length < BANK_MIN_POINTS) return null;
  let best = Infinity, bx = 0, by = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = xy(ring[j], p), b = xy(ring[i], p);
    const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len)) : 0;
    const x = a.x + t * dx, y = a.y + t * dy, d = Math.hypot(x, y);
    if (d < best) { best = d; bx = x; by = y; }
  }
  if (best > BANK_M || best < 0.5) return null;
  return Math.abs(bx) > Math.abs(by) ? (bx > 0 ? "East" : "West") : by > 0 ? "North" : "South";
}

const sectionWord = (s: Section) => (s.ns && s.ew ? s.ns + s.ew.toLowerCase() : s.ns || s.ew || "Mid-lake");
const sectionName = (s: Section) => (s.ns ? `${sectionWord(s)} end` : s.ew ? `${s.ew} side` : "Mid-lake");

export type SpotFacts = { at: Pt; ring?: Pt[] | null; thing?: string | null; depthFt?: number | null; taken?: string[] };

/** Up to three names, best first. Empty when there's nothing true to say. */
export function spotNames({ at, ring, thing, depthFt, taken = [] }: SpotFacts): string[] {
  const s = ring ? sectionOf(at, ring) : null;
  let bank = ring ? bankOf(at, ring) : null;
  // The east bank of a cove on the west side would only confuse: offer a bank that agrees with the section
  if (s && bank && ((bank === "East" && s.ew === "West") || (bank === "West" && s.ew === "East") ||
    (bank === "North" && s.ns === "South") || (bank === "South" && s.ns === "North"))) bank = null;
  const what = thing?.trim().toLowerCase() || null;
  const out: string[] = [];
  if (s) out.push(what ? `${sectionWord(s)} ${what}` : sectionName(s));
  if (bank) out.push(what ? `${bank} bank ${what}` : `${bank} bank`);
  if (what && depthFt != null && depthFt > 0) out.push(`${Math.round(depthFt)} ft ${what}`);
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  return out.map((n) => {
    if (!used.has(n.toLowerCase())) return n;
    let i = 2;
    while (used.has(`${n} ${i}`.toLowerCase())) i++;
    return `${n} ${i}`;
  });
}
