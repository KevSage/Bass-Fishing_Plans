// src/features/insights/ctx.ts
//
// What every Insights page gets from InsightsHome: the catches in view, the shared lake and date
// scope, Pro status, and navigation between pages (a stack; Back restores where you were).

import type { ReactNode } from "react";
import type { CatchEntry } from "@/components/CatchLog";
import type { DateRange, Dim, SessionRow, Unit } from "@/lib/insights/engine";

export type Sub =
  | { kind: "numbers" }
  | { kind: "lakes" }
  | { kind: "lake"; key: string; prevLake: string | null }
  | { kind: "records" }
  | { kind: "bestday" }
  | { kind: "match" }
  | { kind: "journey" }
  | { kind: "trips" };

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
};
