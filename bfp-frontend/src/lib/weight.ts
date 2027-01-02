// src/lib/weight.ts
//
// Fish weights are pounds and ounces, everywhere (Kevin, Jan 1 2027). Tournaments score that way, and a
// decimal is easy to misread: an angler reads "2.1" as 2 lb 1 oz or even 2 lb 10 oz, but as a decimal
// it's 2 lb 2 oz. The stored number stays decimal pounds (two places, which always comes back to the
// same ounce); only what people type and read changes. Nothing else in the app may format a weight.

/** Whole ounces. A weighed fish is never 0. */
export const ounces = (lb: number) => Math.max(1, Math.round(lb * 16));
/** Decimal pounds on the whole ounce, so a total always matches the fish shown above it. */
export const wholeOz = (lb: number) => ounces(lb) / 16;
export const sumWeights = (list: number[]) => list.reduce((t, w) => t + wholeOz(w), 0);

export type WeightPart = { n: string; u: "lb" | "oz" };
/** 2.125 → [2 lb][2 oz]; 5 → [5 lb]; 0.75 → [12 oz]. For big type with small units. */
export function weightParts(lb: number): WeightPart[] {
  const t = ounces(lb), p = Math.floor(t / 16), o = t % 16;
  return [...(p ? [{ n: String(p), u: "lb" as const }] : []), ...(o ? [{ n: String(o), u: "oz" as const }] : [])];
}
/** "2 lb 2 oz", "5 lb", "12 oz". */
export const lbOz = (lb: number) => weightParts(lb).map((x) => `${x.n} ${x.u}`).join(" ");
/** A season's total: past 100 lb the ounces say nothing and don't fit. */
export const lbOzTotal = (lb: number) => (lb >= 100 ? `${Math.round(lb)} lb` : lbOz(lb));
/** "2-2", the way a weigh-in board writes it. Only where a label nearby says what it is. */
export const lbOzDash = (lb: number) => `${Math.floor(ounces(lb) / 16)}-${ounces(lb) % 16}`;

/** What was typed in the two boxes, as decimal pounds ("" when nothing was). A point in the pounds box
 *  is a scale that reads in decimals, and the ounces box is ignored. */
export function fromTyped(lbText: string, ozText: string): string {
  const p = parseFloat(lbText), o = lbText.includes(".") ? NaN : parseFloat(ozText);
  const w = (Number.isFinite(p) ? p : 0) + (Number.isFinite(o) ? o : 0) / 16;
  return w > 0 ? String(Math.round(w * 100) / 100) : "";
}
/** A saved weight back into the two boxes. */
export function toTyped(lb: string | number): { lb: string; oz: string } {
  const w = Number(lb);
  if (!(w > 0)) return { lb: "", oz: "" };
  return { lb: String(Math.floor(ounces(w) / 16)), oz: String(ounces(w) % 16) };
}
