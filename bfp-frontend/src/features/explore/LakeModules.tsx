// src/features/explore/LakeModules.tsx
//
// Lake Home modules (Slice 3), shared by every preset:
//   Conditions — air, sky, wind, water (gauge or estimate) with their age, and
//                the activity outlook (a weather-based estimate, labelled so).
//   Quick Picks — three rule-based lures; tapping opens the Library profile.
//                 No AI, no plan credit.
//   Your history — catches logged on this water (free), the lure breakdown of
//                 those catches (Pro: analysis), recent catches.
// Counts describe what was logged, never catch rates or effectiveness.

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { LURE_CATALOG } from "@/data/lures";
import type { LakeHomeData } from "@/lib/lake-home-api";
import type { CatchEntry } from "@/components/CatchLog";

const SURFACE = "#101A24";
const BLUE = "#328BDC";
const MUTED = "rgba(238,242,247,0.62)";
const AMBER = "#fbbf24";

const ACTIVITY_COLOR: Record<string, string> = {
  Defensive: "#94a3b8", Selective: "#7dd3fc", Opportunistic: "#60a5fa", Active: "#4ade80", Aggressive: AMBER,
};

function age(iso?: string): string {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 2 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const dirOf = (deg?: number) => (deg == null ? "" : DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8]);

export function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ background: SURFACE, borderRadius: 14, padding: 14, border: "1px solid rgba(238,242,247,0.08)", ...style }}>{children}</div>;
}

// ---------------------------------------------------------------- conditions + activity
export function ConditionsBlock({ data, loading, error }: { data: LakeHomeData | null; loading: boolean; error: boolean }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  if (!data) {
    return <Card><span style={{ color: MUTED }}>{loading ? "Today's conditions…" : error ? "Conditions unavailable right now" : ""}</span></Card>;
  }
  const w = data.weather;
  const water = w.water_temp_f ?? w.estimated_water_temp_f;
  const measured = w.water_temp_source?.type === "usgs";
  const a = data.activity;
  return (
    <>
      <Card style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", fontSize: 15 }}>
          {w.temp_f != null && <span><b>{Math.round(w.temp_f)}°F</b> air</span>}
          {w.sky_condition && <span style={{ textTransform: "capitalize" }}>{String(w.sky_condition)}</span>}
          {w.wind_mph != null && <span>{Math.round(w.wind_mph)} mph {dirOf(w.wind_deg)}</span>}
          {water != null && <span>Water {measured ? "" : "~"}{Math.round(water)}°F <span style={{ color: MUTED }}>({measured ? "gauge" : "estimate"})</span></span>}
        </div>
        <button onClick={() => setOpen(true)} style={{ display: "flex", alignItems: "center", gap: 10, background: "none",
          border: "none", color: "#eef2f7", padding: 0, cursor: "pointer", textAlign: "left", minHeight: 44 }}>
          <span style={{ padding: "4px 10px", borderRadius: 999, fontWeight: 800, fontSize: 13.5, color: "#08131c",
            background: ACTIVITY_COLOR[a.label] || BLUE }}>{a.label}</span>
          <span style={{ color: MUTED, fontSize: 14, flex: 1 }}>{a.summary.split(" · ").slice(1).join(" · ")}</span>
          <span aria-hidden style={{ color: MUTED }}>›</span>
        </button>
        <div style={{ color: MUTED, fontSize: 12.5 }}>Updated {age(data.as_of)} · activity is an estimate from weather and season</div>
      </Card>
      {open && (
        <div role="dialog" aria-label="Activity outlook" onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0,
          zIndex: 3000, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", background: SURFACE, color: "#eef2f7",
            borderRadius: "18px 18px 0 0", padding: "16px 16px calc(env(safe-area-inset-bottom,0px) + 18px)" }}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{a.label} <span style={{ color: MUTED, fontWeight: 600, fontSize: 15 }}>{a.score}/10</span></div>
            <p style={{ color: "#eef2f7", lineHeight: 1.5 }}>{a.meaning}</p>
            {a.factors ? (
              <ul style={{ paddingLeft: 18, color: MUTED, lineHeight: 1.7, margin: "0 0 10px" }}>
                {a.factors.map((f) => <li key={f.factor}>{f.effect === "up" ? "▲" : f.effect === "down" ? "▼" : "■"} {f.factor}</li>)}
              </ul>
            ) : (
              <button onClick={() => navigate("/upgrade")} style={{ background: "none", border: "none", color: BLUE,
                fontWeight: 700, padding: 0, minHeight: 44, cursor: "pointer" }}>See what's driving it · Clarity Pro</button>
            )}
            <p style={{ color: MUTED, fontSize: 13 }}>{a.basis}</p>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- quick picks
export function QuickPicksBlock({ data }: { data: LakeHomeData | null }) {
  const navigate = useNavigate();
  if (!data?.picks?.length) return null;
  return (
    <div>
      <div style={{ fontWeight: 800, fontSize: 17, margin: "2px 0 8px" }}>Quick Picks</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
        {data.picks.slice(0, 3).map((p) => {
          const lure = LURE_CATALOG[p.lure_id];
          return (
            <button key={p.lure_id} onClick={() => navigate("/lure-library", { state: { selectedLureId: p.lure_id, from: "lake-home" } })}
              aria-label={`${p.lure}: open in the Lure Library`}
              style={{ background: SURFACE, border: "1px solid rgba(238,242,247,0.08)", borderRadius: 12, padding: 8,
                color: "#eef2f7", cursor: "pointer", textAlign: "center", minHeight: 44 }}>
              <div style={{ height: 64, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {lure?.image ? <img src={lure.image} alt="" style={{ maxHeight: 64, maxWidth: "100%", objectFit: "contain" }} />
                  : <span style={{ color: MUTED, fontSize: 12 }}>{p.kind}</span>}
              </div>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginTop: 6, textTransform: "capitalize" }}>{lure?.display_name?.split(" (")[0] || p.lure}</div>
            </button>
          );
        })}
      </div>
      <div style={{ color: MUTED, fontSize: 12.5, marginTop: 6 }}>Picked by Clarity's rules for today's conditions. Doesn't use a plan.</div>
    </div>
  );
}

// ---------------------------------------------------------------- your history on this water
export function catchesForWater(entries: CatchEntry[], lakeKey: string | null, name: string): CatchEntry[] {
  const n = name.trim().toLowerCase();
  return entries.filter((e) => e.source !== "demo" &&
    ((lakeKey && e.lakeKey === lakeKey) || (!e.lakeKey && (e.lakeName || "").trim().toLowerCase() === n)));
}

/** The most-logged lure among catches that have one, with its share (composition, not effectiveness). */
export function topLure(catches: CatchEntry[]): { lure: string; count: number; known: number; total: number } | null {
  const counts = new Map<string, number>();
  let known = 0;
  for (const c of catches) {
    const l = (c.lure || "").trim().toLowerCase();
    if (!l) continue;
    known++;
    counts.set(l, (counts.get(l) || 0) + 1);
  }
  if (!known) return null;
  const [lure, count] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return { lure, count, known, total: catches.length };
}

export function HistoryBlock({ catches, pro, onViewAll }: { catches: CatchEntry[]; pro: boolean; onViewAll: () => void }) {
  const navigate = useNavigate();
  const top = useMemo(() => topLure(catches), [catches]);
  const recent = useMemo(() => [...catches].sort((a, b) => (b.caughtAt || "").localeCompare(a.caughtAt || "")).slice(0, 3), [catches]);
  if (!catches.length) {
    return <Card><div style={{ fontWeight: 700 }}>Your history here</div>
      <div style={{ color: MUTED, marginTop: 4 }}>No catches logged on this water yet. They'll show up here.</div></Card>;
  }
  return (
    <Card style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontWeight: 800 }}>Your history here</span>
        <button onClick={onViewAll} style={{ background: "none", border: "none", color: BLUE, fontWeight: 700, cursor: "pointer", minHeight: 44 }}>View all</button>
      </div>
      <div style={{ fontSize: 28, fontWeight: 800 }}>{catches.length} <span style={{ fontSize: 15, color: MUTED, fontWeight: 600 }}>catches logged</span></div>
      {top && (pro ? (
        <div style={{ fontSize: 14.5, lineHeight: 1.5 }}>
          <b>{top.count} of {top.known}</b> {top.known === top.total ? "logged catches" : "catches with a lure recorded"} here were on a{" "}
          <b style={{ textTransform: "capitalize" }}>{top.lure}</b> ({Math.round((top.count / top.known) * 1000) / 10}%).
          <span style={{ color: MUTED }}> What you logged, not odds.</span>
        </div>
      ) : (
        <button onClick={() => navigate("/upgrade")} style={{ background: "none", border: "none", color: BLUE, fontWeight: 700,
          padding: 0, textAlign: "left", cursor: "pointer", minHeight: 44 }}>
          See which lures produced your {catches.length} catches here · Clarity Pro</button>
      ))}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
        {recent.map((c) => (
          <div key={c.id} style={{ borderRadius: 10, overflow: "hidden", background: "#0b1520", aspectRatio: "1 / 1", position: "relative" }}>
            {c.photoUrl && <img src={c.photoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: "4px 6px", fontSize: 11.5,
              background: "linear-gradient(transparent, rgba(0,0,0,0.75))" }}>
              {c.weight ? `${c.weight} lb · ` : ""}{c.caughtAt ? new Date(c.caughtAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export const COLORS = { SURFACE, BLUE, MUTED, AMBER };
