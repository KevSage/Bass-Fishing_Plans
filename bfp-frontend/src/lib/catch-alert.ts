// src/lib/catch-alert.ts
//
// What to say when a fish is saved (boards 24a–c, 24h): its size as you saved it, or the record it
// just broke. Pure. A record needs something to beat: your first fish, a tie, or a bag measured a
// different way is never one.

import type { CatchEntry } from "@/components/CatchLog";
import { lureId } from "@/features/plans/plan-view";
import { speciesOf, SPECIES, weightOf } from "@/lib/insights/engine";
import { amount, bagDay, bestBag, inches, lengthOf, pounds, sizeText, type BagBy, type BagRules } from "./bag";
import type { AppAlert } from "./alerts";

const of = (e: CatchEntry, by: BagBy) => (by === "length" ? lengthOf(e) : weightOf(e));

/** "Your longest yet · 21¼ in", "New best bag · 84 in", or null. The unit you score by goes first. */
export function recordLine(e: CatchEntry, before: CatchEntry[], rules: BagRules): string | null {
  const rest = before.filter((x) => x.id !== e.id && (!e.clientId || x.clientId !== e.clientId));
  const units: BagBy[] = rules.by === "length" ? ["length", "weight"] : ["weight", "length"];
  for (const by of units) {
    const mine = of(e, by);
    if (mine == null) continue;
    const same = rest.filter((x) => speciesOf(x.species) === speciesOf(e.species)).map((x) => of(x, by)).filter((x): x is number => x != null);
    if (!same.length || !same.every((x) => mine > x + 1e-9)) continue;
    // The biggest of its kind but not your biggest fish: say which kind
    const overall = rest.every((x) => (of(x, by) ?? 0) < mine);
    const kind = overall ? "" : `${(SPECIES.find((x) => x.key === speciesOf(e.species))?.label || "").toLowerCase()} `;
    return `Your ${by === "length" ? "longest" : "heaviest"} ${kind}yet · ${by === "length" ? inches(mine) : pounds(mine)}`;
  }
  // Today's own bag growing isn't a record: there has to be another day to beat
  if (!bestBag(rest, rules, (x) => bagDay(x) === bagDay(e))) return null;
  const was = bestBag(rest, rules), now = bestBag([...rest, e], rules);
  const grew = !!was && !!now && now.total > was.total + 1e-9 && now.fish.some((f) => f.id === e.id);
  return grew ? `New best bag · ${amount(now!.total, rules.by)}` : null;
}

export const catchRef = (e: CatchEntry) => e.clientId || e.id;

export function catchAlert(e: CatchEntry, before: CatchEntry[], rules: BagRules): AppAlert {
  const size = sizeText(e, rules.by);
  const record = recordLine(e, before, rules);
  const base = { id: `catch:${catchRef(e)}`, catchRef: catchRef(e), photo: e.photoUrl || e.imageData || e.videoPoster || null,
    lure: e.lure ? { id: lureId(e.lure), color: e.color } : null };
  if (record) return { ...base, kind: "record", title: record, sub: e.isOffline ? "Saved on this phone" : undefined };
  if (e.isOffline) return { ...base, kind: "local", title: size ? `Saved on this phone · ${size}` : "Saved on this phone", sub: "It will sync when you're online." };
  return { ...base, kind: "saved", title: `Catch saved${size ? ` · ${size}` : ""}` };
}
