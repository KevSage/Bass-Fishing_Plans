// src/features/fish/CastGuide.tsx
//
// Cast Guide (Dec 31 2026, ChatGPT Fish boards 12, 13, 23, 24): distance and a clock direction to a
// saved spot. Straight line, never a route. The clock is the target's bearing minus the phone's
// heading (12 = where the top of the phone points, held along the bow), rounded to the nearest hour.
// With no usable heading the clock is dropped and distance stays (when GPS is good); with weak GPS
// distance, range and bearing are withheld. Distance works offline (lib/cast-guide is pure math).
// More than a mile from the spot it isn't a cast: the guide says how far away you are instead.

import { useState } from "react";
import type { Waypoint } from "@/lib/waypoints";
import { RANGE_LIMITS_YD, RANGE_PRESETS_YD, clockFor, guidance } from "@/lib/cast-guide";
import { startCompass, useHeading } from "@/lib/heading";
import type { LiveFix } from "@/components/waypoints/useLiveFix";
import { FishSheetFrame } from "./FishSheets";
import { Overlay } from "@/design/Overlay";
import { Close } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

export type GuideView = {
  has: boolean;                 // distance can be shown
  yards: string | null; unit: string;
  clock: number | null; relDeg: number | null;
  compass: string | null;
  inRange: boolean | null; beyondYd: number;
  status: string | null;        // GPS / preview notes
  short: string;                // one line for the pill when there's no distance
  headingOk: boolean;
};

/** Everything the guide shows, from the fix, target, cast range and heading. */
export function useGuide(target: Waypoint, fix: LiveFix | null, ageMs: number | null, denied: boolean, rangeYd: number): GuideView {
  const g = guidance(fix, ageMs, target, rangeYd);
  const { status: compass, heading } = useHeading();
  const headingOk = (compass === "on" || compass === "asking") && heading != null;
  const none = { has: false, yards: null, unit: "yd", clock: null, relDeg: null, compass: null, inRange: null, beyondYd: 0, headingOk } as const;
  if (g.state === "no_fix") return { ...none, status: denied ? "Location is off for Clarity" : "Waiting for GPS…", short: denied ? "Location off" : "Waiting for GPS" };
  // A fix this old may be a cast away from where you are now: no distance, range or direction until a
  // new one (ChatGPT's field check, Jan 1: "In range" was showing beside a 32-second-old fix).
  if (g.state === "stale" && !fix?.simulated) return { ...none, status: "Waiting for GPS", short: "Waiting for GPS" };
  if (g.state === "unusable") return { ...none, status: `GPS too weak to guide (±${Math.round(g.accM)} m)`, short: "GPS too weak" };
  if (g.state === "far") {
    const mi = g.miles < 10 ? g.miles.toFixed(1) : String(Math.round(g.miles));
    const from = fix?.preview ? "The preview spot is" : fix?.simulated ? "Your test position is" : "You're";
    return { ...none, status: `${from} ${mi} mi from this spot (${g.compass}). Cast Guide starts within a mile.`, short: `${mi} mi away` };
  }
  const c = headingOk ? clockFor(g.bearing, heading!) : null;
  const far = g.yards >= 1000;
  let status: string | null = null;
  if (g.state === "weak" && g.accYd != null) status = `GPS ±${g.accYd} yd`;
  if (fix?.simulated) status = fix.preview ? "Preview spot on the lake, not GPS" : "Test position, not GPS";
  return {
    has: true, yards: far ? (g.yards / 1760).toFixed(1) : String(Math.round(g.yards)), unit: far ? "mi" : "yd",
    clock: c?.clock ?? null, relDeg: c?.relDeg ?? null, compass: `${g.compass} · ${Math.round(g.bearing)}°`,
    inRange: g.inRange, beyondYd: g.beyondYd, status, short: "", headingOk,
  };
}

const rangeText = (v: GuideView, rangeYd: number) =>
  v.inRange == null ? null : v.inRange ? `In range · ${rangeYd} yd cast` : `${v.beyondYd} yd beyond your ${rangeYd} yd cast`;

/** The casting clock: hours around the edge, an arrow to the target's hour (amber). */
export function ClockDial({ relDeg, clock, size = 220 }: { relDeg: number | null; clock: number | null; size?: number }) {
  const c = 100, r = 88;
  const pt = (deg: number, rad: number) => [c + rad * Math.sin((deg * Math.PI) / 180), c - rad * Math.cos((deg * Math.PI) / 180)];
  const tip = relDeg != null ? pt(relDeg, 56) : null;
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} className="c2-fdial" role="img" aria-label={clock ? `${clock} o'clock` : "Casting clock"}>
      <circle cx={c} cy={c} r={r + 8} fill="#0B1826" stroke="#2A4560" strokeWidth="2" />
      {Array.from({ length: 60 }, (_, i) => {
        const [x1, y1] = pt(i * 6, r + 4), [x2, y2] = pt(i * 6, i % 5 ? r : r - 6);
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#5D7A94" strokeWidth={i % 5 ? 1 : 2} />;
      })}
      {Array.from({ length: 12 }, (_, i) => {
        const h = i === 0 ? 12 : i;
        const [x, y] = pt(i * 30, r - 20);
        return <text key={h} x={x} y={y + 5} textAnchor="middle" fontSize="15" fontWeight="700" fill={clock === h ? "#F5B83D" : "#E7EEF5"}>{h}</text>;
      })}
      {tip && (
        <>
          <line x1={c} y1={c} x2={tip[0]} y2={tip[1]} stroke="#F5B83D" strokeWidth="4" strokeLinecap="round" />
          <path d={`M${pt(relDeg!, 64).join(",")} L${pt(relDeg! - 9, 48).join(",")} L${pt(relDeg! + 9, 48).join(",")} Z`} fill="#F5B83D" />
        </>
      )}
      <circle cx={c} cy={c} r="9" fill="#39BFFF" stroke="#fff" strokeWidth="3" />
    </svg>
  );
}

/** Compact guide outside Fish mode (boards 12, 24): the map still moves above it. */
export function GuideSheet({ target, v, rangeYd, onFocus, onStop, onClose, onRange }: {
  target: Waypoint; v: GuideView; rangeYd: number; onFocus: () => void; onStop: () => void; onClose: () => void; onRange: () => void;
}) {
  return (
    <div className="c2 c2-fguide" role="dialog" aria-label={`Cast Guide to ${target.name}`}>
      <div className="c2-fsheet__handle" aria-hidden />
      <div className="c2-fsheet__head">
        <h2>{target.name}</h2>
        <button className="c2-fsheet__x" onClick={onClose} aria-label="Hide Cast Guide"><Close size={22} /></button>
      </div>
      <div className="c2-fguide__body">
        {v.headingOk && v.has && <ClockDial relDeg={v.relDeg} clock={v.clock} size={150} />}
        <div className="c2-fguide__nums">
          <div className="c2-fbig"><strong>{v.has ? v.yards : "—"}</strong><span>{v.unit}</span></div>
          {v.has && v.headingOk && v.clock && <div className="c2-fguide__clock">{v.clock} o'clock</div>}
          {v.has && !v.headingOk && <button className="c2-fguide__chip" onClick={onRange}>{rangeText(v, rangeYd)}</button>}
          {v.has && v.headingOk && <button className="c2-fguide__range" onClick={onRange}>{rangeText(v, rangeYd)}</button>}
        </div>
      </div>
      {v.has && !v.headingOk && (
        <div className="c2-detail__plan">
          <div className="c2-detail__planlabel">Heading unavailable</div>
          <p>Align the phone with your bow. The clock returns when the heading stabilizes. <button className="c2-fguide__link" onClick={() => void startCompass()}>Turn on compass</button></p>
        </div>
      )}
      {v.status && <p className="c2-fsheet__meta">{v.status}</p>}
      <button className="c2-btn c2-ins__primary" onClick={v.headingOk ? onFocus : onClose}>{v.headingOk ? "Focus view" : "Back to map"}</button>
      <button className="c2-btn c2-ins__secondary" onClick={onStop}>Stop guiding</button>
    </div>
  );
}

/** The guide at the top of Fish mode's drawer (Jan 1 2027, boards 04a–d): distance first, then the
 *  spot, the clock when the phone is lined up with the bow, and the cast range. Over another tab it's
 *  one compact line that goes back to Now. Stop guide is on the line below (FishNow). */
export function GuideNow({ target, v, rangeYd, line, onOpen, onFocus, onRange }: {
  target: Waypoint; v: GuideView; rangeYd: number; line: boolean; onOpen: () => void; onFocus: () => void; onRange: () => void;
}) {
  const clock = v.has && v.headingOk && v.clock ? `${v.clock} o'clock` : null;
  if (line) {
    return (
      <button className="c2-fnow__guideline" onClick={onOpen} aria-label={`Cast Guide to ${target.name}. Back to Now`}>
        {v.has && <strong>{v.yards} {v.unit}</strong>}<span>{target.name}{clock ? ` · ${clock}` : v.has ? "" : ` · ${v.short}`}</span>
        {v.inRange != null && v.has && <em className={v.inRange ? "is-in" : ""}>{v.inRange ? "In range" : `${v.beyondYd} yd beyond`}</em>}
      </button>
    );
  }
  return (
    <div className="c2-fnow__guide">
      {v.has && <div className="c2-fnow__big"><strong>{v.yards}</strong><span>{v.unit}</span></div>}
      <div className="c2-fnow__guidetext">
        <strong>{target.name}{clock ? ` · ${clock}` : ""}</strong>
        {v.has && v.inRange != null ? <button className={v.inRange ? "is-in" : "is-out"} onClick={onRange}>{v.inRange ? "In range" : "Out of range"} · {rangeYd} yd cast</button> : <span>{v.has ? null : v.status || v.short}</span>}
        {v.has && !v.headingOk && v.unit === "yd" && <button className="is-quiet" onClick={() => void startCompass()}>Line up with your bow</button>}
        {v.has && v.status && <span>{v.status}</span>}
      </div>
      {clock && v.relDeg != null && (
        <button className="c2-fnow__dial" onClick={onFocus} aria-label="Large clock view">
          <svg viewBox="0 0 48 48" width="52" height="52" aria-hidden>
            <circle cx="24" cy="24" r="22" fill="#0B1826" stroke="#2A4560" strokeWidth="2" />
            <path d="M24 2v5" stroke="#5D7A94" strokeWidth="2" />
            <g transform={`rotate(${Math.round(v.relDeg)} 24 24)`}><path d="M24 24V13" stroke="#F5B83D" strokeWidth="3" strokeLinecap="round" /><path d="M24 7l5 8h-10z" fill="#F5B83D" /></g>
            <circle cx="24" cy="24" r="3.5" fill="#39BFFF" stroke="#fff" strokeWidth="1.5" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** Minimised guide: a pill under the top bar that reopens it; × stops guiding. */
export function GuidePill({ target, v, onOpen, onStop }: { target: Waypoint; v: GuideView; onOpen: () => void; onStop: () => void }) {
  return (
    <div className="c2 c2-fguidepill">
      <button className="c2-fguidepill__open" onClick={onOpen} aria-label={`Cast Guide to ${target.name}`}>
        <strong>{target.name}</strong><span>{v.has ? `${v.yards} ${v.unit}${v.clock && v.headingOk ? ` · ${v.clock} o'clock` : ""}` : v.short}</span>
      </button>
      <button className="c2-fguidepill__x" onClick={onStop} aria-label="Stop guiding"><Close size={20} /></button>
    </div>
  );
}

/** Focus view (board 13): the dial, big yards and clock, nothing else. */
export function GuideFocus({ target, v, rangeYd, offline, onRange, onBack }: {
  target: Waypoint; v: GuideView; rangeYd: number; offline: boolean; onRange: () => void; onBack: () => void;
}) {
  return (
    <Overlay>
      <div className="c2 c2-ffocus" role="dialog" aria-label={`Cast Guide to ${target.name}, full screen`}>
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <div className="c2-lib__kicker">Cast Guide{offline ? " · Offline" : ""}</div>
          <h1 className="c2-lib__title">{target.name}</h1>
        </header>
        <p className="c2-ffocus__hint">{v.headingOk ? "12 o'clock is straight over your bow" : "Hold the phone along your bow for clock directions"}</p>
        {v.headingOk && v.has && <div className="c2-ffocus__dial"><ClockDial relDeg={v.relDeg} clock={v.clock} size={300} /></div>}
        <div className="c2-ffocus__nums">
          <div className="c2-fbig is-huge"><strong>{v.has ? v.yards : "—"}</strong><span>{v.unit}</span></div>
          {v.has && v.headingOk && v.clock && <div className="c2-ffocus__clock">{v.clock} o'clock</div>}
          {v.has && !v.headingOk && <div className="c2-ffocus__compass">{v.compass}</div>}
          {v.has && v.inRange != null && <div className={`c2-ffocus__range${v.inRange ? "" : " is-out"}`}>{rangeText(v, rangeYd)}</div>}
          {v.status && <p className="c2-fsheet__meta">{v.status}</p>}
        </div>
        <button className="c2-btn c2-ins__secondary" onClick={onRange}>Change cast distance</button>
        <button className="c2-btn c2-ins__primary" onClick={onBack}>Back to map</button>
      </div>
    </Overlay>
  );
}

/** Cast distance (board 23): presets or a custom number; the clock still points at the spot. */
export function RangeSheet({ target, v, rangeYd, onUse, onClose }: { target: Waypoint; v: GuideView; rangeYd: number; onUse: (yd: number) => void; onClose: () => void }) {
  const presets = RANGE_PRESETS_YD as readonly number[];
  const [pick, setPick] = useState<number>(rangeYd);
  const [custom, setCustom] = useState(!presets.includes(rangeYd));
  const [txt, setTxt] = useState(String(rangeYd));
  const yd = custom ? Number(txt) : pick;
  const valid = Number.isFinite(yd) && yd >= RANGE_LIMITS_YD.min && yd <= RANGE_LIMITS_YD.max;
  const dist = v.has && v.unit === "yd" && v.yards ? Number(v.yards) : null;
  return (
    <FishSheetFrame title="Cast distance" onClose={onClose}>
      <p className="c2-fsheet__meta">Choose a range for this setup. The clock still points to your saved spot.</p>
      <div className="c2-frange">
        {presets.map((p) => <button key={p} className={!custom && pick === p ? "is-on" : ""} onClick={() => { setCustom(false); setPick(p); }}>{p} yd{!custom && pick === p ? " ✓" : ""}</button>)}
        {custom
          ? <input autoFocus inputMode="numeric" value={txt} onChange={(e) => setTxt(e.target.value.replace(/[^0-9]/g, ""))} aria-label="Custom cast distance in yards" />
          : <button onClick={() => setCustom(true)}>Custom</button>}
      </div>
      {dist != null && valid && (
        <div className="c2-detail__plan">
          <div className="c2-detail__planlabel">{target.name} · {dist} yd</div>
          <p>{dist <= yd ? `Inside your ${yd} yd range by ${Math.max(0, yd - dist)} yd.` : `${dist - yd} yd beyond your ${yd} yd range.`}</p>
        </div>
      )}
      {!valid && <p className="c2-fsheet__note" style={{ color: "var(--amber)" }}>Use {RANGE_LIMITS_YD.min}–{RANGE_LIMITS_YD.max} yd.</p>}
      <button className="c2-btn c2-ins__primary" disabled={!valid} onClick={() => onUse(yd)}>Use {valid ? yd : "–"} yd</button>
    </FishSheetFrame>
  );
}
