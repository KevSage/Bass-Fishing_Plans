// src/features/fish/FishPanel.tsx
//
// The Fish mode panel (Dec 31 2026, ChatGPT Fish boards 01–04): one sheet over one map with
// three stops. Map is one depth line; Hybrid (the default) is depth, four tiles and the live plan
// row; Instruments covers the map with a big depth, the chart trace along your recent track, the
// tiles and the plan. Tapping a segment or dragging changes the stop: the whole panel drags in Map
// and Hybrid (it follows the finger, then settles on the next stop); in Instruments, which scrolls,
// the handle and the segments drag (Kevin, Jan 1 2027: only a fast flick on the thin handle worked).
// Nothing here touches the session, GPS, the trace or the map framing.
//
// Depth is a chart lookup, never a sonar reading. Confidence is shown only when the chart gives it
// (your fishfinder charts); otherwise it says so. Estimated water temperature carries ~.

import { useRef, useState } from "react";
import type { TracePoint } from "@/lib/session/session-service";
import { useSession } from "@/lib/session/useSession";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { LureImage } from "@/features/lures/LureImage";
import { LureSheet } from "@/features/lures/LureSheet";
import { TargetSheet } from "@/features/targets/TargetSheet";
import { targetFor, iconFor } from "@/data/targets";
import { LURE_CATALOG } from "@/data/lures";
import { cap } from "@/features/plans/plan-view";
import { Overlay } from "@/design/Overlay";
import { Chevron } from "@/design/icons";
import { activeSetup, setSetup, useFishPlan } from "./fish-plan";
import { setFishSheet } from "./fish-ui";
import type { ViewMode } from "./FishTop";

export type DepthView = {
  big: string; unit: string;
  source: string;                 // "Mapped bottom", "Mapped at spot", "Waiting for GPS"…
  confidence: string | null;      // "High confidence" / "Confidence unavailable"; null when no reading
  line: string | null;            // extra state line (band position, weak GPS, last reading)
  noChart: boolean;
  tone: "ok" | "warn" | "muted";
};
export type Tile = { label: string; value: string; onTap?: () => void };

const MODES: { id: ViewMode; label: string }[] = [
  { id: "map", label: "Map" }, { id: "hybrid", label: "Hybrid" }, { id: "instruments", label: "Instruments" },
];
const ORDER: ViewMode[] = ["map", "hybrid", "instruments"];

export function FishPanel({ mode, setMode, depth, tiles, trace, onCheck, notes, prompt, preview }: {
  mode: ViewMode; setMode: (m: ViewMode) => void; depth: DepthView; tiles: Tile[]; trace: TracePoint[];
  onCheck?: () => void; notes: string[]; prompt?: React.ReactNode; preview?: boolean;
}) {
  const startY = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);        // finger travel while dragging (px, + is down)
  const swipe = (dy: number) => {
    const i = ORDER.indexOf(mode);
    if (dy < -40 && i < ORDER.length - 1) setMode(ORDER[i + 1]);
    if (dy > 40 && i > 0) setMode(ORDER[i - 1]);
  };
  const onStart = (e: React.TouchEvent) => {
    const top = (e.target as Element).closest?.(".c2-fp__handle, .c2-fp__modes");
    if (mode === "instruments" && !top) return;   // Instruments scrolls: only the top drags
    startY.current = e.touches[0].clientY;
  };
  const onMove = (e: React.TouchEvent) => {
    if (startY.current == null) return;
    const d = e.touches[0].clientY - startY.current;
    const i = ORDER.indexOf(mode);
    // Follow the finger (a little resistance), only toward a stop that exists
    setDrag(d < 0 ? (i < ORDER.length - 1 ? Math.max(d * 0.6, -120) : 0) : (i > 0 ? Math.min(d * 0.6, 160) : 0));
  };
  const onEnd = (e: React.TouchEvent) => {
    if (startY.current != null) swipe(e.changedTouches[0].clientY - startY.current);
    startY.current = null;
    setDrag(0);
  };
  // Up: the panel grows from the top; down: it slides down.
  const dragStyle: React.CSSProperties | undefined = drag < 0 ? { paddingBottom: 12 - drag } : drag > 0 ? { transform: `translateY(${drag}px)` } : undefined;
  const toneClass = depth.tone === "warn" ? " is-warn" : depth.tone === "muted" ? " is-muted" : "";
  const range = traceRange(trace);

  return (
    <section className={`c2 c2-fp is-${mode}${preview ? " is-preview" : ""}${drag ? " is-dragging" : ""}`} aria-label="Fishing panel"
      style={dragStyle} onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={() => { startY.current = null; setDrag(0); }}>
      <div className="c2-fp__handle" aria-hidden><span /></div>
      <div className="c2-seg c2-fp__modes" role="tablist" aria-label="View">
        {MODES.map((m) => (
          <button key={m.id} role="tab" aria-selected={mode === m.id} className={mode === m.id ? "is-on" : ""} onClick={() => setMode(m.id)}>{m.label}</button>
        ))}
      </div>
      {prompt}

      {mode === "map" ? (
        <button className="c2-fp__line" onClick={() => setMode("hybrid")}>
          <strong>{depth.noChart ? "No depth chart" : `${depth.big}${depth.unit ? ` ${depth.unit}` : ""} · ${depth.source.replace("Mapped bottom", "Mapped")}`}</strong>
          <span className={toneClass}>{depth.line || depth.confidence || ""}</span>
        </button>
      ) : (
        <>
          {depth.noChart ? (
            <div className="c2-fp__nochart">
              <strong>No depth chart for this lake yet</strong>
              {onCheck && <button onClick={onCheck}>+ Check</button>}
            </div>
          ) : (
            <div className="c2-fp__depth">
              <div className="c2-fp__big"><strong className={toneClass}>{depth.big}</strong>{depth.unit && <span>{depth.unit}</span>}</div>
              <div className="c2-fp__src">
                <strong>{depth.source}</strong>
                {depth.confidence && <span>{depth.confidence}</span>}
              </div>
            </div>
          )}
          {depth.line && <p className={`c2-fp__state${toneClass}`}>{depth.line}</p>}

          {mode === "instruments" && !depth.noChart && (
            <div className="c2-fp__trace">
              <div className="c2-row-between">
                <span>{range ? `Recent track · ${range[0]}–${range[1]} ft` : "Recent track"}</span>
                {onCheck && <button onClick={onCheck}>Log check</button>}
              </div>
              <TraceChart points={trace} />
            </div>
          )}

          <div className={`c2-fp__tiles${mode === "instruments" ? " is-big" : ""}`}>
            {tiles.map((t) => (
              <button key={t.label} className="c2-fp__tile" onClick={t.onTap} disabled={!t.onTap}>
                <span>{t.label}</span><strong>{t.value}</strong>
              </button>
            ))}
          </div>
          <FishPlanRow />
          {mode === "instruments" && notes.map((n) => <p key={n} className="c2-fp__note">{n}</p>)}
        </>
      )}
    </section>
  );
}

/** Valid chart depths along the displayed trace, rounded out to whole feet. */
function traceRange(points: TracePoint[]): [number, number] | null {
  const v = points.map((p) => p.depth).filter((d): d is number => d != null);
  if (v.length < 2) return null;
  return [Math.floor(Math.min(...v)), Math.ceil(Math.max(...v))];
}

/** Chart depth under the boat along the recent track: breaks at gaps, depth grows downward. */
function TraceChart({ points }: { points: TracePoint[] }) {
  const W = 300, H = 120, L = 34;
  const valid = points.filter((p) => p.depth != null) as { ts: number; depth: number }[];
  if (valid.length < 2) return <p className="c2-fp__note">The trace fills in as you move over the chart.</p>;
  const lo = Math.floor(Math.min(...valid.map((p) => p.depth)) / 2) * 2;
  const hi = Math.ceil(Math.max(...valid.map((p) => p.depth)) / 2) * 2 || lo + 2;
  const t0 = points[0].ts, t1 = points[points.length - 1].ts || t0 + 1;
  const x = (ts: number) => L + ((ts - t0) / Math.max(1, t1 - t0)) * (W - L - 6);
  const y = (d: number) => 8 + ((d - lo) / Math.max(1, hi - lo)) * (H - 16);
  const segs: { ts: number; depth: number }[][] = [];
  let cur: { ts: number; depth: number }[] = [];
  for (const p of points) {
    if (p.depth == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(p as { ts: number; depth: number });
  }
  if (cur.length) segs.push(cur);
  const ticks = [lo, Math.round((lo + hi) / 2), hi];
  const last = valid[valid.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="c2-fp__chart" role="img" aria-label={`Chart depth along your recent track, ${lo} to ${hi} feet`}>
      <defs><linearGradient id="c2-fp-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2F7DB8" stopOpacity="0.75" /><stop offset="1" stopColor="#0B2236" stopOpacity="0.9" /></linearGradient></defs>
      {ticks.map((t) => (
        <g key={t}><line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="#1E2F40" strokeWidth="1" /><text x={0} y={y(t) + 4} fill="#A5B5C4" fontSize="11">{t} ft</text></g>
      ))}
      {segs.map((sg, i) => {
        const line = sg.map((p, j) => `${j ? "L" : "M"}${x(p.ts).toFixed(1)},${y(p.depth).toFixed(1)}`).join("");
        const area = sg.length > 1 ? `${line}L${x(sg[sg.length - 1].ts).toFixed(1)},${H}L${x(sg[0].ts).toFixed(1)},${H}Z` : "";
        return <g key={i}>{area && <path d={area} fill="url(#c2-fp-fill)" />}<path d={line} fill="none" stroke="#39BFFF" strokeWidth="2" vectorEffect="non-scaling-stroke" /></g>;
      })}
      <circle cx={x(last.ts)} cy={y(last.depth)} r="4.5" fill="#fff" />
    </svg>
  );
}

/** The live plan in the panel: active lure, first target and the switch cue (Pro). */
export function FishPlanRow() {
  const s = useSession();
  const { status } = useMemberStatus();
  const pro = !!status?.is_member;
  const fp = useFishPlan(s.id, s.identity?.lakeName || "", pro);
  const [lure, setLure] = useState(false);
  const [target, setTarget] = useState(false);
  if (!pro) return null;
  if (!fp.plan || fp.plan === "error") {
    if (fp.rows && fp.rows.length === 0) {
      return <button className="c2-fp__plan is-empty" onClick={() => setFishSheet("plan")}><span>No plan for this lake</span><span className="c2-fp__link">New plan</span></button>;
    }
    return null;
  }
  const a = activeSetup(fp.plan, fp.setup);
  const entry = targetFor(a.target);
  const icon = iconFor(a.target);
  const name = (LURE_CATALOG[a.lureId]?.display_name || a.lure).split(" (")[0];
  return (
    <div className="c2-fp__planwrap">
      <div className="c2-fp__plan">
        <button className="c2-fp__lure" onClick={() => setLure(true)} aria-label={`${name}. Open lure`}>
          {LURE_CATALOG[a.lureId] && <LureImage id={a.lureId} finish={a.color} size="small" tagClassName="c2-lure-example c2-fp__luretag" />}
        </button>
        <button className="c2-fp__plantext" onClick={() => setFishSheet("plan")}>
          <strong>{name}</strong>
          {a.target && <span>{cap(a.target)}</span>}
        </button>
        {icon && entry && <button className="c2-fp__target" onClick={() => setTarget(true)} aria-label={`${entry.name}. Open target`}><img src={icon} alt="" /></button>}
        <button className="c2-fp__chev" onClick={() => setFishSheet("plan")} aria-label="Open plan"><Chevron size={20} /></button>
      </div>
      {fp.setup === "pivot" ? (
        <p className="c2-fp__cue"><span>Using the pivot.</span> <button onClick={() => setSetup("primary")}>Use primary</button></p>
      ) : a.signal ? (
        <p className="c2-fp__cue"><button onClick={() => setFishSheet("plan")}>Pivot</button> if {a.signal.replace(/^if\s+/i, "")}</p>
      ) : null}
      {lure && LURE_CATALOG[a.lureId] && <Overlay><LureSheet lureId={a.lureId} onClose={() => setLure(false)} backLabel="Fish" plan={{ color: a.color }} /></Overlay>}
      {target && entry && <Overlay><TargetSheet targetId={entry.id} onClose={() => setTarget(false)} backLabel="Fish" slot={a.which === "secondary" ? "Pivot" : "Primary"} planLure={{ id: a.lureId, color: a.color }} /></Overlay>}
    </div>
  );
}
