// src/features/explore/LakeModules.tsx
//
// Lake Home modules (Slice 3), shared by every preset:
//   Conditions — air, sky, wind, water (gauge or estimate) with their age, and
//                the activity outlook (a weather-based estimate, labelled so).
//   Tie This On — one rule-based lure (of three ranked) with colour, depth, retrieve
//                 and a conditions-only sentence; opens the Library profile.
//                 No AI, no plan credit.
//   Your history — catches logged on this water (free), the lure breakdown of
//                 those catches (Pro: analysis), recent catches.
// Counts describe what was logged, never catch rates or effectiveness.

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { LURE_CATALOG } from "@/data/lures";
import type { LakeHomeData, QuickPick } from "@/lib/lake-home-api";
import type { CatchEntry } from "@/components/CatchLog";
import { Drop, SkyIcon, Wind } from "@/design/icons";

const SURFACE = "#101A24";
const BLUE = "#328BDC";
const MUTED = "rgba(238,242,247,0.62)";
const AMBER = "#fbbf24";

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
  if (!data) {
    return <div className="c2-pill" style={{ justifyContent: "center" }}>
      <span className="c2-muted" style={{ fontWeight: 500 }}>{loading ? "Today's conditions…" : error ? "Conditions unavailable right now" : ""}</span>
    </div>;
  }
  const w = data.weather;
  const water = w.water_temp_f ?? w.estimated_water_temp_f;
  const measured = w.water_temp_source?.type === "usgs";
  return (
    <>
      <div className="c2-pill" role="group" aria-label="Today's conditions">
        {w.temp_f != null && (
          <span aria-label={`${Math.round(w.temp_f)} degrees, ${w.sky_condition || ""}`}>
            <SkyIcon sky={w.sky_condition} cloud={w.cloud_pct} /> {Math.round(w.temp_f)}°F
          </span>
        )}
        {w.wind_mph != null && <span><Wind size={19} color="var(--muted)" /> {Math.round(w.wind_mph)} mph{w.wind_deg != null ? ` ${dirOf(w.wind_deg)}` : ""}</span>}
        {water != null && (
          <span aria-label={`Water ${Math.round(water)} degrees, ${measured ? "measured by a gauge" : "estimated"}`}>
            <Drop /> {measured ? "" : "~"}{Math.round(water)}°<span className="c2-muted" style={{ fontWeight: 500, fontSize: 13 }}>{measured ? "gauge" : "est."}</span>
          </span>
        )}
      </div>
    </>
  );
}

/** What the activity level means and (Pro) what's driving it. Opened from the hero badge. */
export function ActivitySheet({ data, onClose }: { data: LakeHomeData; onClose: () => void }) {
  const navigate = useNavigate();
  const a = data.activity;
  return (
    <div role="dialog" aria-label="Activity outlook" className="c2-sheet-backdrop" onClick={onClose}>
      <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="c2-sheet__title">{a.label} <span className="c2-muted" style={{ fontWeight: 600, fontSize: 15 }}>{a.score}/10</span></div>
        <p className="c2-muted" style={{ marginBottom: 8 }}>{a.summary.split(" · ").slice(1).join(" · ")}</p>
        <p style={{ lineHeight: 1.5, marginBottom: 10 }}>{a.meaning}</p>
        {a.factors ? (
          <ul style={{ paddingLeft: 18, color: "var(--muted)", lineHeight: 1.7, margin: "0 0 10px" }}>
            {a.factors.map((f) => <li key={f.factor}>{f.effect === "up" ? "▲" : f.effect === "down" ? "▼" : "■"} {f.factor}</li>)}
          </ul>
        ) : (
          <button className="c2-link" onClick={() => navigate("/upgrade")}>See what's driving it · Clarity Pro</button>
        )}
        <p className="c2-caption">{a.basis} Updated {age(data.as_of)}.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tie this on
const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Chartreuse/black · 1–12 ft · Slow yo-yo retrieve" */
export function pickLine(p: QuickPick): string {
  const d = Array.isArray(p.depth_ft) && p.depth_ft.length === 2 ? `${p.depth_ft[0]}–${p.depth_ft[1]} ft` : null;
  return [p.colors?.[0] && sentenceCase(p.colors[0]), d, p.retrieve].filter(Boolean).join(" · ");
}

/** One lure to tie on today. The engine ranks three; "Another option" steps through them
 *  without another request. The sentence is about conditions only: the Lake Home knows
 *  the weather and season, not what's under the water. */
export function TieThisOnBlock({ data }: { data: LakeHomeData | null }) {
  const navigate = useNavigate();
  const picks = useMemo(() => data?.picks?.slice(0, 3) ?? [], [data]);
  const ids = picks.map((p) => p.lure_id).join(",");
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [ids]);
  if (!picks.length) return null;
  const p = picks[i % picks.length];
  const lure = LURE_CATALOG[p.lure_id];
  const name = lure?.display_name?.split(" (")[0] || sentenceCase(p.lure);
  const open = () => navigate("/lure-library", { state: { selectedLureId: p.lure_id, from: "lake-home" } });
  return (
    <section className="c2-tie" aria-label="Tie this on">
      <div className="c2-micro">Tie this on</div>
      <button className="c2-tie__img" onClick={open} aria-label={`${name}: lure details`}>
        {lure?.image ? <img src={lure.image} alt="" /> : <span className="c2-caption">{p.kind}</span>}
      </button>
      <div aria-live="polite">
        <div className="c2-tie__name">{name}</div>
        <div className="c2-tie__meta">{pickLine(p)}</div>
        <p className="c2-tie__why">{p.summary || p.why}</p>
      </div>
      <div className="c2-row-between">
        {picks.length > 1 ? (
          <button className="c2-link" onClick={() => setI((i + 1) % picks.length)}
            aria-label={`Another option (${(i + 1) % picks.length + 1} of ${picks.length})`}>Another option ›</button>
        ) : <span />}
        <button className="c2-link" onClick={open}>Lure details ›</button>
      </div>
    </section>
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
  return (
    <div>
      <div className="c2-row-between" style={{ marginBottom: 8 }}>
        <span className="c2-section">Your history here</span>
        {catches.length > 0 && <button className="c2-link" onClick={onViewAll}>View all</button>}
      </div>
      {!catches.length ? (
        <p className="c2-muted">No catches logged on this water yet. They'll show up here.</p>
      ) : (
        <div className="c2-stack" style={{ gap: 10 }}>
          <div><span style={{ fontSize: 30, fontWeight: 800 }}>{catches.length}</span> <span className="c2-muted">catches logged</span></div>
          {top && (pro ? (
            <p style={{ fontSize: 15, lineHeight: 1.5 }}>
              <b>{top.count} of {top.known}</b> {top.known === top.total ? "logged catches" : "catches with a lure recorded"} here were on a{" "}
              <b style={{ textTransform: "capitalize" }}>{top.lure}</b> ({Math.round((top.count / top.known) * 1000) / 10}%).
              <span className="c2-muted"> What you logged, not odds.</span>
            </p>
          ) : (
            <button className="c2-link" style={{ textAlign: "left" }} onClick={() => navigate("/upgrade")}>
              See which lures produced your {catches.length} catches here · Clarity Pro</button>
          ))}
          <div className="c2-tiles">
            {recent.map((c) => (
              <div key={c.id} className="c2-tile__img" style={{ aspectRatio: "1 / 1", position: "relative" }}>
                {c.photoUrl && <img src={c.photoUrl} alt="" />}
                <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: "4px 6px", fontSize: 11.5,
                  background: "linear-gradient(transparent, rgba(0,0,0,0.75))" }}>
                  {c.weight ? `${c.weight} lb · ` : ""}{c.caughtAt ? new Date(c.caughtAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const COLORS = { SURFACE, BLUE, MUTED, AMBER };
