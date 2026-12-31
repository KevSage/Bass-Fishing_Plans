// src/components/waypoints/CastGuideFocus.tsx
//
// Cast Guide full screen: for when you only want the casting picture. A casting
// clock with the boat in the middle, your cast ring and the target placed at its
// direction and distance; big yards + clock; target depth; in range; wind,
// water, pressure and GPS quality. Clock (phone compass) or north-up.
//
// Same numbers as the Cast Guide card (lib/cast-guide); the dial is a picture of
// them, never a route.

import { PinIcon } from "./pin-glyphs";
import { useMemo, useState } from "react";
import type { Waypoint } from "@/lib/waypoints";
import type { DepthModel } from "@/lib/depth-maps";
import { RANGE_LIMITS_YD, RANGE_PRESETS_YD, clockFor, guidance } from "@/lib/cast-guide";
import { startCompass, stopCompass, useHeading } from "@/lib/heading";
import { currentWind, useLiveWeather } from "@/lib/live-weather";
import { profileAlong, targetDepth } from "@/lib/depth-profile";
import { useDepthBand } from "@/lib/depth-band";
import { CATEGORY_COLOR } from "./waypoint-layers";
import ProfileChart from "./ProfileChart";
import type { LiveFix } from "./useLiveFix";

const TEAL = "#3ecfa8";
const AMBER = "#ffb020";
const inHg = (mb: number) => (mb * 0.02953).toFixed(2);
const trendArrow = (t: string | null | undefined) => (!t ? "" : /fall/i.test(t) ? "↓" : /ris/i.test(t) ? "↑" : "→");

type Props = {
  target: Waypoint; fix: LiveFix | null; ageMs: number | null; denied: boolean; rangeYd: number; chart: DepthModel | null;
  onRange: (yd: number) => void; onClose: () => void; onStop: () => void;
};

export default function CastGuideFocus(p: Props) {
  const g = guidance(p.fix, p.ageMs, p.target, p.rangeYd);
  const { status: compass, heading } = useHeading();
  const clockOn = compass === "on" || compass === "asking";
  const [view, setView] = useState<"clock" | "profile">("clock");
  const [custom, setCustom] = useState(false);
  const band = useDepthBand();
  const depth = targetDepth(p.target, p.chart);
  const has = g.state === "ok" || g.state === "weak" || g.state === "stale";
  const wxAt = p.fix ?? p.target;
  const { weather } = useLiveWeather(wxAt.lat, wxAt.lng);
  const w = weather?.data;
  const wind = currentWind(w);
  const waterT = w ? (w.water_temp_f ?? w.estimated_water_temp_f ?? null) : null;

  // Angles on the dial, clockwise from the top: the bow in clock mode, north otherwise.
  const useClock = clockOn && heading != null;
  const targetAngle = has ? (useClock ? clockFor(g.bearing, heading!).relDeg : g.bearing) : null;
  const windFromAngle = wind.deg != null ? (useClock ? (((wind.deg - heading!) % 360) + 360) % 360 : wind.deg) : null;

  let big = "--", unit = "yd", dir = "", status = "";
  if (g.state === "no_fix") status = p.denied ? "Location is off for Clarity" : "Waiting for GPS…";
  else if (g.state === "unusable") status = `GPS too weak to guide (±${Math.round(g.accM)} m)`;
  else {
    if (g.yards >= 1000) {
      big = (g.yards / 1760).toFixed(1);
      unit = "mi";
    } else big = String(Math.round(g.yards));
    dir = useClock ? `${clockFor(g.bearing, heading!).clock} o'clock` : `${g.compass} · ${Math.round(g.bearing)}°`;
    if (g.state === "weak" && g.accYd != null) status = `GPS ±${g.accYd} yd`;
    if (g.state === "stale") status = `Last GPS fix ${g.ageS} s ago`;
    if (p.fix?.simulated) status = p.fix.preview ? "Preview spot on the lake, not GPS" : "Test position, not GPS";
  }
  const clockNote = compass === "denied" ? "Compass not allowed for Clarity"
    : compass === "unavailable" ? "No compass on this device"
      : clockOn && heading == null ? "Starting compass…" : "";

  const profile = useMemo(
    () => (view === "profile" && p.chart && p.fix && has ? profileAlong(p.chart, p.fix, p.target, 60) : null),
    [view, p.chart, p.fix?.lat, p.fix?.lng, p.target.lat, p.target.lng, has],
  );

  const windText = wind.mph != null
    ? `${Math.round(wind.mph)}${wind.gust ? `–${Math.round(wind.gust)}` : ""}`
    : "--";
  const windFrom = wind.deg != null
    ? (useClock ? `from ${clockFor(wind.deg, heading!).clock} o'clock` : `from ${wind.dir || `${Math.round(wind.deg)}°`}`)
    : wind.dir ? `from ${wind.dir}` : "";

  return (
    <div style={st.wrap} role="dialog" aria-label="Cast Guide full screen">
      <div style={st.head}>
        <button style={st.headBtn} onClick={p.onClose} aria-label="Back to map">‹ Map</button>
        <div style={st.headTitle}>
          <PinIcon category={p.target.category} color={CATEGORY_COLOR[p.target.category] || CATEGORY_COLOR.other} size={20} />
          <span style={st.ellipsis}>{p.target.name}</span>
        </div>
        <button style={st.headBtn} onClick={p.onStop}>Stop</button>
      </div>

      <div style={st.seg}>
        {(["clock", "profile"] as const).map((v) => (
          <button key={v} style={{ ...st.segBtn, ...(view === v ? st.segOn : {}) }} onClick={() => setView(v)}>
            {v === "clock" ? "Casting clock" : "Profile"}
          </button>
        ))}
      </div>

      <div style={st.visual}>
        {view === "clock" ? (
          <Dial targetAngle={targetAngle} yards={has ? g.yards : null} rangeYd={p.rangeYd} clock={useClock}
            inRange={has && "inRange" in g ? g.inRange : null} windFromAngle={windFromAngle} />
        ) : profile ? (
          <div style={{ width: "100%" }}>
            <ProfileChart pts={profile} band={band.on ? band : null} rangeYd={p.rangeYd} />
            <div style={st.fine}>Bottom from your chart along the cast. Not your lure's depth.</div>
          </div>
        ) : (
          <div style={st.empty}>{!p.chart ? "No depth chart covers this spot yet." : "Waiting for a good GPS fix…"}</div>
        )}
      </div>

      <div style={{ ...st.big, color: g.state === "ok" ? "#fff" : has ? "#ffd88a" : "rgba(255,255,255,0.4)" }}>
        {big}{big !== "--" && <span style={st.bigUnit}> {unit}</span>}
      </div>
      {dir && <div style={st.dir}>{dir}</div>}
      <div style={st.facts}>
        {depth && <span>Target depth <b style={{ color: "#fff" }}>{Math.round(depth.ft)} ft</b></span>}
        {depth && has && <span style={{ color: "rgba(255,255,255,0.25)" }}>|</span>}
        {has && "inRange" in g && (
          <span style={{ color: g.inRange ? TEAL : AMBER, fontWeight: 800 }}>
            {g.inRange ? "In range" : `${g.beyondYd} yd beyond your cast`}
          </span>
        )}
      </div>
      {(status || clockNote) && <div style={st.status}>{[status, clockNote].filter(Boolean).join(" · ")}</div>}

      <div style={st.tiles}>
        <Tile label="Wind" value={windText} unit="mph" sub={windFrom} />
        <Tile label="Water" value={waterT != null ? `${Math.round(waterT)}°` : "--"} sub={w?.water_temp_source?.type === "usgs" ? "measured" : waterT != null ? "estimated" : ""} />
        <Tile label="Pressure" value={w?.pressure_mb ? `${inHg(w.pressure_mb)}${trendArrow(w?.pressure_trend)}` : "--"} sub={w?.pressure_trend || ""} />
        <Tile label="GPS" value={p.fix?.simulated ? "Test" : p.fix?.acc != null ? `±${Math.round(p.fix.acc * 1.0936)}` : "--"}
          unit={p.fix?.simulated || p.fix?.acc == null ? "" : "yd"} sub={g.state === "stale" ? "stale" : g.state === "weak" ? "weak" : p.fix ? "ok" : ""} />
      </div>

      <div style={st.controls}>
        <div style={st.chips}>
          <span style={st.chipLabel}>Cast</span>
          {RANGE_PRESETS_YD.map((yd) => (
            <button key={yd} style={{ ...st.chip, ...(p.rangeYd === yd && !custom ? st.chipOn : {}) }}
              onClick={() => { setCustom(false); p.onRange(yd); }}>{yd}</button>
          ))}
          {custom ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <button style={st.step} onClick={() => p.onRange(p.rangeYd - 5)} disabled={p.rangeYd <= RANGE_LIMITS_YD.min} aria-label="Shorter cast">−</button>
              <span style={{ fontWeight: 800, minWidth: 26, textAlign: "center" }}>{p.rangeYd}</span>
              <button style={st.step} onClick={() => p.onRange(p.rangeYd + 5)} disabled={p.rangeYd >= RANGE_LIMITS_YD.max} aria-label="Longer cast">+</button>
            </span>
          ) : (
            <button style={{ ...st.chip, ...(!(RANGE_PRESETS_YD as readonly number[]).includes(p.rangeYd) ? st.chipOn : {}) }}
              onClick={() => setCustom(true)}>{(RANGE_PRESETS_YD as readonly number[]).includes(p.rangeYd) ? "Custom" : p.rangeYd}</button>
          )}
          <button style={{ ...st.chip, marginLeft: "auto", ...(clockOn ? st.chipOn : {}) }}
            onClick={() => (clockOn ? stopCompass() : void startCompass())} aria-pressed={clockOn}>Clock {clockOn ? "on" : "off"}</button>
        </div>
        <div style={st.fine}>
          Straight line, not a route. {useClock ? "12 o'clock = where the top of your phone points." : "North is up. Turn Clock on to point the dial at your bow."}
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div style={st.tile}>
      <span style={st.tileLabel}>{label}</span>
      <span style={st.tileValue}>{value}{unit && value !== "--" && <span style={st.tileUnit}> {unit}</span>}</span>
      <span style={st.tileSub}>{sub || " "}</span>
    </div>
  );
}

// ------------------------------------------------------------------ dial
function Dial(p: {
  targetAngle: number | null; yards: number | null; rangeYd: number; clock: boolean; inRange: boolean | null; windFromAngle: number | null;
}) {
  const S = 300, C = S / 2, R = 118;
  const maxYd = Math.max(p.rangeYd, p.yards ?? 0) * 1.15;
  const rOf = (yd: number) => Math.min(R, (yd / maxYd) * R);
  const pt = (deg: number, r: number) => [C + r * Math.sin((deg * Math.PI) / 180), C - r * Math.cos((deg * Math.PI) / 180)] as const;
  const ringR = rOf(p.rangeYd);
  const color = p.inRange == null ? "rgba(255,255,255,0.5)" : p.inRange ? TEAL : AMBER;
  const labels = p.clock
    ? Array.from({ length: 12 }, (_, i) => ({ deg: i * 30, text: String(i === 0 ? 12 : i) }))
    : [{ deg: 0, text: "N" }, { deg: 90, text: "E" }, { deg: 180, text: "S" }, { deg: 270, text: "W" }];

  // Highlighted wedge: the clock hour (±15°) the target sits in.
  const wedge = (() => {
    if (p.targetAngle == null) return null;
    const a = p.clock ? Math.round(p.targetAngle / 30) * 30 : p.targetAngle;
    const [x1, y1] = pt(a - 15, R), [x2, y2] = pt(a + 15, R);
    return `M${C},${C} L${x1},${y1} A${R},${R} 0 0 1 ${x2},${y2} Z`;
  })();
  const tgt = p.targetAngle != null && p.yards != null ? pt(p.targetAngle, rOf(p.yards)) : null;
  const beyond = p.yards != null && p.yards > maxYd / 1.15 + 0.01;

  return (
    <svg viewBox={`0 0 ${S} ${S}`} style={{ width: "100%", maxWidth: 420, maxHeight: "44vh", display: "block", margin: "0 auto" }} role="img"
      aria-label={p.clock ? "Casting clock: 12 is your bow" : "Casting dial, north up"}>
      <circle cx={C} cy={C} r={R} fill="rgba(79,179,255,0.06)" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
      {wedge && <path d={wedge} fill={p.inRange ? "rgba(62,207,168,0.16)" : "rgba(255,176,32,0.14)"} />}
      {Array.from({ length: 12 }, (_, i) => {
        const [x1, y1] = pt(i * 30, R - 7), [x2, y2] = pt(i * 30, R);
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(255,255,255,0.35)" strokeWidth="2" />;
      })}
      {labels.map((l) => {
        const [x, y] = pt(l.deg, R + 17);
        return <text key={l.text} x={x} y={y + 5} textAnchor="middle" fill={l.text === "12" || l.text === "N" ? "#fff" : "rgba(255,255,255,0.6)"}
          fontSize="14" fontWeight={l.text === "12" || l.text === "N" ? 800 : 600}>{l.text}</text>;
      })}
      <circle cx={C} cy={C} r={ringR} fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="1.5" strokeDasharray="5 5" />
      <text x={C + ringR * 0.72 + 4} y={C - ringR * 0.72 - 4} fill="rgba(255,255,255,0.75)" fontSize="11" fontWeight="700">{p.rangeYd} yd</text>
      {p.windFromAngle != null && (() => {
        const [x, y] = pt(p.windFromAngle, R - 20);
        return (
          <g transform={`translate(${x} ${y}) rotate(${p.windFromAngle + 180})`}>
            <path d="M0,-9 L6,5 L0,1 L-6,5 Z" fill="#7cc4ff" opacity="0.9" />
          </g>
        );
      })()}
      {tgt && <line x1={C} y1={C} x2={tgt[0]} y2={tgt[1]} stroke={color} strokeWidth="3" strokeLinecap="round" />}
      {tgt && <circle cx={tgt[0]} cy={tgt[1]} r="8" fill={color} stroke="#0a0e15" strokeWidth="3" />}
      {tgt && beyond && <text x={tgt[0]} y={tgt[1] - 13} textAnchor="middle" fill={AMBER} fontSize="10.5" fontWeight="700">farther</text>}
      {/* Boat: bow up in clock mode; a plain marker north-up. */}
      {p.clock
        ? <path d={`M${C},${C - 14} L${C + 8},${C + 10} L${C},${C + 5} L${C - 8},${C + 10} Z`} fill="#fff" stroke="#0a0e15" strokeWidth="1.5" />
        : <circle cx={C} cy={C} r="7" fill="#fff" stroke="#0a0e15" strokeWidth="2" />}
    </svg>
  );
}

const st: Record<string, React.CSSProperties> = {
  wrap: {
    position: "fixed", inset: 0, zIndex: 1500, background: "#0a0e15", color: "#eef2f7", display: "flex", flexDirection: "column",
    padding: "calc(env(safe-area-inset-top, 0px) + 8px) 16px calc(env(safe-area-inset-bottom, 0px) + 10px)", overflowY: "auto",
  },
  head: { display: "flex", alignItems: "center", gap: 10 },
  headBtn: { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)", color: "#eef2f7", borderRadius: 12, padding: "8px 12px", fontSize: 15, fontWeight: 700, flex: "none" },
  headTitle: { flex: 1, minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontWeight: 800, fontSize: 17 },
  ellipsis: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  dot: { width: 10, height: 10, borderRadius: 5, display: "inline-block", flex: "none" },
  seg: { display: "flex", background: "rgba(255,255,255,0.06)", borderRadius: 12, padding: 3, marginTop: 10, alignSelf: "center" },
  segBtn: { background: "none", border: "none", color: "rgba(255,255,255,0.6)", padding: "6px 14px", borderRadius: 9, fontSize: 13, fontWeight: 700 },
  segOn: { background: "rgba(62,207,168,0.22)", color: "#fff" },
  visual: { marginTop: 8, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 160 },
  empty: { fontSize: 15, color: "rgba(255,255,255,0.55)", padding: 30, textAlign: "center" },
  big: { fontSize: 76, fontWeight: 800, lineHeight: 1, letterSpacing: -2, textAlign: "center", fontVariantNumeric: "tabular-nums", marginTop: 4 },
  bigUnit: { fontSize: 34, letterSpacing: 0, color: "rgba(255,255,255,0.85)" },
  dir: { fontSize: 28, fontWeight: 800, textAlign: "center", marginTop: 2 },
  facts: { display: "flex", justifyContent: "center", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 16, color: "rgba(255,255,255,0.75)", marginTop: 6 },
  status: { fontSize: 13, color: "#ffd88a", textAlign: "center", marginTop: 4 },
  tiles: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginTop: 12 },
  tile: { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 12, padding: "7px 4px", display: "flex", flexDirection: "column", alignItems: "center", minWidth: 0 },
  tileLabel: { fontSize: 11, color: "rgba(255,255,255,0.5)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em" },
  tileValue: { fontSize: 17, fontWeight: 800, fontVariantNumeric: "tabular-nums", lineHeight: 1.3, whiteSpace: "nowrap" },
  tileUnit: { fontSize: 11, fontWeight: 600, color: "rgba(255,255,255,0.6)" },
  tileSub: { fontSize: 11, color: "rgba(255,255,255,0.5)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" },
  controls: { marginTop: "auto", paddingTop: 12 },
  chips: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  chipLabel: { fontSize: 11, color: "rgba(255,255,255,0.5)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginRight: 2 },
  chip: { background: "rgba(255,255,255,0.06)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 999, padding: "8px 13px", fontSize: 15, fontWeight: 700 },
  chipOn: { background: "rgba(62,207,168,0.2)", border: `1px solid ${TEAL}`, color: "#c9f5e8" },
  step: { width: 34, height: 34, borderRadius: 10, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.06)", color: "#eef2f7", fontSize: 17, padding: 0 },
  fine: { fontSize: 11, color: "rgba(255,255,255,0.4)", marginTop: 8, textAlign: "center" },
};
