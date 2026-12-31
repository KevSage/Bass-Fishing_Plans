// src/features/insights/ctx.ts
//
// What every Insights page gets from InsightsHome: the catches in view, the shared lake and date
// scope, Pro status, and navigation between pages (a stack; Back restores where you were).

import type { ReactNode } from "react";
import type { CatchEntry } from "@/components/CatchLog";
import type { DateRange, Dim, SessionRow, Unit } from "@/lib/insights/engine";
import type { TripSummary } from "@/lib/insights/trips";

export type Sub =
  | { kind: "numbers" }
  | { kind: "lakes" }
  | { kind: "lake"; key: string; prevLake: string | null }
  | { kind: "records" }
  | { kind: "bestday" }
  | { kind: "match" }
  | { kind: "journey" }
  | { kind: "trips" }
  | { kind: "trip"; id: string }
  | { kind: "tripplan"; id: string }
  | { kind: "comparisons" }
  | { kind: "similar"; query: SimilarQuery };

/** What Similar days matches on (Dec 31 2026, recap boards 07–15). sky null = ask; "any" = no constraint. */
export type SimilarQuery = {
  lake: string | null;            // lake key or lower-cased name
  lakeName: string;
  season: string;                 // the app's season name ("Winter / Pre-Spawn")
  sky: string[] | "any" | null;
  air?: [number, number] | null;
  wind?: [number, number] | null;
  label: string;                  // "Dec 18 · Forecast", "Today"
  from: "plan" | "explore" | "insights";
};

export type JournalFilter = { label: string; ids: string[] } | null;

export type Ctx = {
  entries: CatchEntry[];          // every catch
  scoped: CatchEntry[];           // in the current lake and dates
  sessions: SessionRow[];
  lake: string | null;
  range: DateRange;
  lakeName: string;
  rangeLabel: string;
  unit: Unit;
  isPro: boolean;
  scopeBar: ReactNode;
  push: (s: Sub) => void;
  back: () => void;
  openCatch: (e: CatchEntry) => void;
  openJournal: (f: JournalFilter) => void;
  openPatterns: (d: Dim, key?: string | null) => void;
  openLure: (id: string) => void;
  logCatch: () => void;
  upgrade: () => void;
  go: (path: string) => void;
  /** Outings: the server's trip when known, else lake + calendar day. */
  outingOf: (e: CatchEntry) => string;
  tripOf: (e: CatchEntry) => TripSummary | undefined;
  /** The one-day check: excluded outings (analysis views only; Journal and records are untouched). */
  analysis: CatchEntry[];
  excluded: { key: string; label: string } | null;
  exclude: (key: string, label: string) => void;
  restore: () => void;
};
