// src/features/fish/FishNow.tsx
//
// Now, the Fish drawer's floor (Jan 1 2027, ChatGPT Fish and Waters boards 01–04, 11, 13):
//   collapsed   depth here, or the distance while guiding, and the next cast
//   middle      + the depth band, water, speed, wind and pressure, and the plan
//   expanded    + the chart along your track, and large readings
// A saved spot you're coming up on takes the lure row's place until you've passed it.
//
// Depth is a chart lookup in whole feet, never a sonar reading. Estimates carry ~. With weak GPS
// the depth, speed and guide all go at once: a wrong position is worse than none.

import type { ReactNode } from "react";
import type { TracePoint } from "@/lib/session/session-service";
import { useSession } from "@/lib/session/useSession";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { setMapTools } from "@/lib/map-tools";
import { setTarget } from "@/lib/waypoints";
import { LureImage } from "@/features/lures/LureImage";
import { iconFor } from "@/data/targets";
import { LURE_CATALOG } from "@/data/lures";
import { cap, firstCast } from "@/features/plans/plan-view";
import { Chevron, MapIcon, Pin } from "@/design/icons";
import { activeSetup, setSetup, useFishPlan } from "./fish-plan";
import { setFishSheet } from "./fish-ui";
import type { Nearby } from "./useNearbySpot";
import { tripOf } from "@/lib/spot-here";

export type NowDepth = {
  big: string; unit: string;
  label: string;                  // "Chart depth", "Last reading", "Loading chart"…
  source: string | null;          // "Your scans" / "Public chart"
  nearby: string | null;          // "11–13 ft nearby"
  note: string | null;            // "Estimated ±3–4 ft", "GPS ±18 m"
  tone: "ok" | "warn" | "muted";
};
/** lost: no new GPS fix for a while. */
export type NowState = "ok" | "weak" | "lost" | "nochart";
export type Reading = { label: string; short: string; value: string; shortValue: string; onTap?: () => void };
export type Band = { on: boolean; range: string; where: "in" | "shallower" | "deeper" | null };

/** The plan's active lure and first target, or why there isn't one. */
function useCast(devPro?: boolean) {
  const s = useSession();
  const { status } = useMemberStatus();
  const pro = !!status?.is_member || (import.meta.env.DEV && !!devPro);
  const fp = useFishPlan(tripOf(s).key, s.identity?.lakeName || "", pro);
  if (!pro || !fp.plan || fp.plan === "error") return { pro, fp, cast: null };
  const a = activeSetup(fp.plan, fp.setup);
  return { pro, fp, cast: { ...a, name: (LURE_CATALOG[a.lureId]?.display_name || a.lure).split(" (")[0],
    how: firstCast(a.which === "secondary" ? fp.plan.secondary : fp.plan.primary, a.target) } };
}

/** A lake without a chart (most of them): the next cast leads, and the missing chart is one quiet
 *  line further down (Kevin, Jan 1). Without a plan to show, the title says where you stand. */
export function NoChartHead({ devPro, fished }: { devPro?: boolean; fished?: boolean }) {
  const { cast } = useCast(devPro);
  if (!cast) return <div className="c2-fnow__state is-plain c2-fd__yieldlow"><strong>Ready to fish</strong><span className="is-quiet">{fished ? "Save a spot or log your catches." : "Save a spot or log your first fish."}</span></div>;
  return (
    <button className="c2-fnow__lead c2-fd__yieldlow" onClick={() => setFishSheet("plan")} aria-label={`Next cast: ${cast.name}${cast.target ? `, ${cast.target}` : ""}. Open the plan`}>
      {LURE_CATALOG[cast.lureId] && <span className="c2-fnow__lure"><LureImage id={cast.lureId} finish={cast.color} size="small" tagClassName="c2-lure-example c2-fnow__luretag" /></span>}
      <span><em className="c2-lib__eyebrow">Next cast</em><strong>{cast.name}</strong>{cast.target && <span>{cap(cast.target)}</span>}</span>
      <Chevron size={22} />
    </button>
  );
}
/** How to work it, under the leading cast; else the row that offers a plan. */
export function NoChartCast({ devPro }: { devPro?: boolean }) {
  const { cast } = useCast(devPro);
  if (!cast) return <CastRow card devPro={devPro} />;
  return cast.how ? <p className="c2-fnow__how c2-fd__yield">{cast.how}</p> : null;
}

/** The first line. While guiding, the Cast Guide's own line is above it and depth steps back. */
export function NowHead({ state, depth, guiding, devPro, fished }: { state: NowState; depth: NowDepth; guiding: boolean; devPro?: boolean; /** Something is logged on this trip. */ fished?: boolean }) {
  if (guiding) {
    return (
      <div className="c2-fnow__chartrow">
        <span>{state === "weak" || state === "lost" ? "Depth on hold" : state === "nochart" ? "No depth chart here" : depth.unit ? `Chart ${depth.big} ft${depth.source ? ` · ${depth.source}` : ""}` : depth.label}</span>
        <button onClick={() => { setMapTools({ focus: false }); void setTarget(null); }}>Stop guide</button>
      </div>
    );
  }
  if (state === "weak") return <div className="c2-fnow__state is-warn"><Signal /><strong>Position uncertain</strong></div>;
  if (state === "lost") return <div className="c2-fnow__state is-warn"><Signal /><strong>Waiting for GPS</strong></div>;
  if (state === "nochart") return <NoChartHead devPro={devPro} fished={fished} />;
  if (!depth.unit) return <div className="c2-fnow__state is-plain"><strong>{depth.big === "Dry" ? "Dry at today's lake level" : depth.label}</strong>{depth.source && <span>{depth.source}</span>}</div>;
  const tone = depth.tone === "warn" ? " is-warn" : depth.tone === "muted" ? " is-muted" : "";
  return (
    <div className="c2-fnow__depth">
      <div className={`c2-fnow__big${tone}`}><strong>{depth.big}</strong>{depth.unit && <span>{depth.unit}</span>}</div>
      <div className="c2-fnow__src"><strong>{depth.label}</strong>{depth.source && <span>{depth.source}</span>}</div>
    </div>
  );
}

const Signal = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="2" /><path d="M7.8 16.2a6 6 0 010-8.4M16.2 7.8a6 6 0 010 8.4M4.9 19.1a10 10 0 010-14.2M19.1 4.9a10 10 0 010 14.2" />
  </svg>
);

export function NowBody(p: {
  expanded: boolean; state: NowState; guiding: boolean; preview: boolean; previewHint: boolean; noChartText: string;
  depth: NowDepth; band: Band | null; readings: Reading[]; trace: TracePoint[]; notes: string[]; offline: string | null;
  cast: ReactNode; /** No chart: how to work the cast that leads. */ lead?: ReactNode; onClosePreview: () => void;
}) {
  const range = [p.depth.nearby, p.depth.note].filter(Boolean).join(" · ");
  return (
    <>
      {p.preview && p.previewHint && (
        <div className="c2-fnow__hint"><Hand /><div><strong>Press and hold to stand there</strong><span>Tap the water to read its depth</span></div></div>
      )}
      {(p.state === "weak" || p.state === "lost") && <p className="c2-fnow__copy">Depth here and Cast Guide are paused.<span>{p.band ? "Tap the map to check a charted point." : "They come back with a better fix."}</span></p>}
      {p.state === "nochart" && !p.guiding && p.lead}
      {p.state === "ok" && !p.guiding && (
        <div className="c2-lib__eyebrow c2-fnow__at">{p.preview ? "At the preview spot" : "At your position"}{range && <span> · {range}</span>}</div>
      )}
      {p.band && (
        <button className={`c2-fnow__band${p.band.on ? " is-on" : ""}`} onClick={() => setFishSheet("band")}>
          <i aria-hidden /><strong>Depth band</strong>
          <span>{p.band.on ? p.band.range : "Off"}{p.band.on && p.band.where && p.state === "ok" && <small>{p.band.where === "in" ? "you're on it" : p.band.where === "shallower" ? "it's deeper" : "it's shallower"}</small>}</span>
        </button>
      )}
      {p.expanded && p.state === "ok" && !p.preview && (
        <div className="c2-fnow__trace">
          <div className="c2-row-between"><span className="c2-lib__eyebrow">Chart along track</span><span>Last 2 min</span></div>
          <TraceChart points={p.trace} />
        </div>
      )}
      <div className={`c2-fnow__reads${p.expanded ? " is-big" : ""}`}>
        {p.readings.map((r) => (
          <button key={r.label} onClick={r.onTap} disabled={!r.onTap}>
            <span>{p.expanded ? r.label : r.short}</span><strong>{p.expanded ? r.value : r.shortValue}</strong>
          </button>
        ))}
      </div>
      {p.state === "nochart" && !p.guiding && <p className="c2-fsheet__meta c2-fnow__nochart"><MapIcon size={18} />{p.noChartText}</p>}
      {p.offline && <p className="c2-fsheet__meta c2-fnow__offline">{p.offline}</p>}
      <div data-fd-middle>
        <div className="c2-fd__yield">{p.cast}</div>
        {p.preview && <button className="c2-btn c2-fsoft" onClick={p.onClosePreview}>Close preview</button>}
      </div>
      {p.expanded && p.notes.map((n) => <p key={n} className="c2-fsheet__meta">{n}</p>)}
    </>
  );
}

const Hand = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M8 12V5.5a1.5 1.5 0 013 0V11M11 10V4a1.5 1.5 0 013 0v7M14 10.5V6a1.5 1.5 0 013 0v8c0 4-2.2 7-6 7-3 0-4.6-1.6-6-4l-1.9-3.4a1.5 1.5 0 012.6-1.5L8 14" />
  </svg>
);

const PlanIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 4v1.5H9zM8.5 10.5h.01M11.5 10.5h4M8.5 14h.01M11.5 14h4M8.5 17.5h.01M11.5 17.5h4" />
  </svg>
);

/** A saved spot within reach, in the lure row's place. */
export function NearbyRow({ n, line }: { n: Nearby; line?: boolean }) {
  return (
    <div className={`c2-fnow__near${line ? " is-line c2-fd__yield" : ""}`} role="status">
      <Pin size={line ? 20 : 26} color="var(--f-accent)" />
      <div><strong>{n.name}</strong><span>{n.yd} yd · {n.reason}</span></div>
      <button onClick={() => setMapTools({ guideTo: { id: n.id, n: Date.now() } })}>Guide me</button>
    </div>
  );
}

/** The next cast: the plan's active lure and first target (Pro). The whole row opens the plan. */
export function CastRow({ compact, cue, card, devPro }: { compact?: boolean; cue?: boolean; /** No plan: as a card of its own (13c4). */ card?: boolean; devPro?: boolean }) {
  const { pro, fp } = useCast(devPro);
  if (!pro) return null;
  if (!fp.plan || fp.plan === "error") {
    if (fp.row) return null;     // the plan is still loading
    if (!fp.rows && !fp.error) return null;
    return <button className={`c2-fnow__cast is-empty${compact ? " is-compact" : ""}${card ? " is-card" : ""}`} onClick={() => setFishSheet("plan")}>{card && <PlanIcon />}<strong>{fp.rows?.length ? "No plan for today" : "No plan selected"}</strong><span>Choose plan</span><Chevron size={20} /></button>;
  }
  const a = activeSetup(fp.plan, fp.setup);
  const icon = iconFor(a.target);
  const name = (LURE_CATALOG[a.lureId]?.display_name || a.lure).split(" (")[0];
  const pic = LURE_CATALOG[a.lureId] && <span className="c2-fnow__lure"><LureImage id={a.lureId} finish={a.color} size="small" tagClassName="c2-lure-example c2-fnow__luretag" /></span>;
  return (
    <>
      <button className={`c2-fnow__cast${compact ? " is-compact" : ""}`} onClick={() => setFishSheet("plan")} aria-label={`${name}${a.target ? `, ${a.target}` : ""}. Open the plan`}>
        {pic}
        {compact ? <strong>{[name, a.target ? cap(a.target) : null].filter(Boolean).join(" · ")}</strong>
          : <span className="c2-fnow__casttext"><strong>{name}</strong>{a.target && <span>{cap(a.target)}</span>}</span>}
        {!compact && icon && <img src={icon} alt="" />}
        <Chevron size={20} />
      </button>
      {cue && fp.setup === "pivot" && <p className="c2-fnow__cue">Using the pivot. <button onClick={() => setSetup("primary")}>Use primary</button></p>}
      {cue && fp.setup !== "pivot" && a.signal && <p className="c2-fnow__cue">Pivot if {a.signal.replace(/^if\s+/i, "")}</p>}
    </>
  );
}

/** Chart depth under the boat along the recent track: breaks at gaps, depth grows downward. */
function TraceChart({ points }: { points: TracePoint[] }) {
  const W = 300, H = 120, L = 34;
  const valid = points.filter((p) => p.depth != null) as { ts: number; depth: number }[];
  if (valid.length < 2) return <p className="c2-fsheet__meta">The trace fills in as you move over the chart.</p>;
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
    <svg viewBox={`0 0 ${W} ${H}`} className="c2-fnow__chart" role="img" aria-label={`Chart depth along your recent track, ${lo} to ${hi} feet`}>
      <defs><linearGradient id="c2-fnow-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2F7DB8" stopOpacity="0.75" /><stop offset="1" stopColor="#0B2236" stopOpacity="0.9" /></linearGradient></defs>
      {ticks.map((t) => (
        <g key={t}><line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="#1E2F40" strokeWidth="1" /><text x={0} y={y(t) + 4} fill="#A5B5C4" fontSize="11">{t} ft</text></g>
      ))}
      {segs.map((sg, i) => {
        const line = sg.map((p, j) => `${j ? "L" : "M"}${x(p.ts).toFixed(1)},${y(p.depth).toFixed(1)}`).join("");
        const area = sg.length > 1 ? `${line}L${x(sg[sg.length - 1].ts).toFixed(1)},${H}L${x(sg[0].ts).toFixed(1)},${H}Z` : "";
        return <g key={i}>{area && <path d={area} fill="url(#c2-fnow-fill)" />}<path d={line} fill="none" stroke="#39BFFF" strokeWidth="2" vectorEffect="non-scaling-stroke" /></g>;
      })}
      <circle cx={x(last.ts)} cy={y(last.depth)} r="4.5" fill="#fff" />
    </svg>
  );
}
