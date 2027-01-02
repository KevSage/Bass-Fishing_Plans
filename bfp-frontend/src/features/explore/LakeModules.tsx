// src/features/explore/LakeModules.tsx
//
// Lake Home modules (Slice 3), shared by every preset:
//   Conditions — sky + air, water (gauge or estimate), wind, pressure. Opens the
//                Today sheet: the activity outlook (an estimate, labelled so) and
//                where each reading comes from.
//   Tie This On — one rule-based lure (of three ranked) with colour, depth and
//                 retrieve, and a conditions-only sentence; opens the Library profile.
//                 No AI, no plan credit.
//   From your history — catches logged on this water (free), which lures the last
//                 few came on (Pro: analysis), recent catch photos.
// Counts describe what was logged, never catch rates or effectiveness.

import { lbOz } from "@/lib/weight";
import { LureImage } from "@/features/lures/LureImage";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LURE_CATALOG } from "@/data/lures";
import { rememberPick } from "@/lib/pick-memory";
import type { LakeHomeData, QuickPick } from "@/lib/lake-home-api";
import type { CatchEntry } from "@/components/CatchLog";
import { Camera, Chevron, Clock, Close, Drop, Gauge, Pin, SkyIcon, Swap, Wind } from "@/design/icons";

function age(iso?: string): string {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 2 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export const dirOf = (deg?: number) => (deg == null ? "" : DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8]);
const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const article = (s: string) => (/^[aeiou]/i.test(s) ? "an" : "a");

/** Short sky word for the conditions strip (OpenWeather "main" + cloud cover). */
export function skyWord(sky?: string, cloud?: number): string {
  const s = (sky || "").toLowerCase();
  if (/thunder|storm/.test(s)) return "Storms";
  if (/drizzle/.test(s)) return "Drizzle";
  if (/rain|shower/.test(s)) return "Rain";
  if (/snow/.test(s)) return "Snow";
  if (/fog|mist/.test(s)) return "Fog";
  if (/haze|smoke/.test(s)) return "Haze";
  if (/clear/.test(s)) return "Clear";
  if (cloud != null) return cloud >= 85 ? "Overcast" : cloud >= 40 ? "Cloudy" : "Few clouds";
  return s ? sentenceCase(s) : "Air";
}

const inHg = (mb: number) => (mb * 0.02953).toFixed(2);
const trendArrow = (t?: string) => {
  const s = String(t || "").toLowerCase();
  return s.includes("falling") ? "↓" : s.includes("rising") ? "↑" : "";
};

// ---------------------------------------------------------------- conditions
export function ConditionsStrip({ data, loading, error, onMore }: {
  data: LakeHomeData | null; loading: boolean; error: boolean; onMore: () => void;
}) {
  if (!data) {
    return <div className="c2-cond c2-cond--empty">
      <span className="c2-muted">{loading ? "Today's conditions…" : error ? "Conditions unavailable right now" : ""}</span>
    </div>;
  }
  const w = data.weather;
  const water = w.water_temp_f ?? w.estimated_water_temp_f;
  const measured = w.water_temp_source?.type === "usgs";
  const cells = [
    w.temp_f != null && { key: "air", icon: <SkyIcon sky={w.sky_condition} cloud={w.cloud_pct} size={17} />,
      label: skyWord(w.sky_condition, w.cloud_pct), value: <>{Math.round(w.temp_f)}°F</> },
    water != null && { key: "water", icon: <Drop size={16} />, label: "Water",
      value: <>{measured ? "" : "~"}{Math.round(water)}°F{!measured && <small> est</small>}</> },
    w.wind_mph != null && { key: "wind", icon: <Wind size={17} color="#7DD3FC" />, label: "Wind",
      value: <>{Math.round(w.wind_mph)}<small> mph</small></> },
    w.pressure_mb != null && { key: "pressure", icon: <Gauge size={16} color="#7DD3FC" />,
      label: `Pressure${trendArrow(w.pressure_trend) ? ` ${trendArrow(w.pressure_trend)}` : ""}`,
      value: <>{inHg(w.pressure_mb)}<small> inHg</small></> },
  ].filter(Boolean) as { key: string; icon: JSX.Element; label: string; value: JSX.Element }[];
  const spoken = [
    w.temp_f != null && `${skyWord(w.sky_condition, w.cloud_pct)}, ${Math.round(w.temp_f)} degrees`,
    water != null && `water ${Math.round(water)} degrees, ${measured ? "measured by a gauge" : "estimated"}`,
    w.wind_mph != null && `wind ${Math.round(w.wind_mph)} miles per hour`,
    w.pressure_mb != null && `pressure ${inHg(w.pressure_mb)} inches, ${String(w.pressure_trend || "steady").split(" (")[0]}`,
  ].filter(Boolean).join("; ");
  return (
    <button className="c2-cond" onClick={onMore} aria-label={`Today's conditions: ${spoken}. Details`}>
      {cells.map((c) => (
        <span key={c.key} className="c2-cond__cell">
          <span className="c2-cond__label">{c.icon}<span>{c.label}</span></span>
          <span className="c2-cond__value">{c.value}</span>
        </span>
      ))}
      <Chevron size={18} color="var(--muted)" />
    </button>
  );
}

/** Today: the activity outlook and (Pro) what's driving it, then where each reading comes from.
 *  Opened from the hero badge and from the conditions strip. */
/** What each reading means for bass: short, general, no claims about this lake. */
const EXPLAIN: Record<string, string> = {
  Air: "Air temperature warms or cools the water over days. Today's air alone doesn't set the bite.",
  Water: "Bass feed by water temperature: below about 55°F they move and feed less, and slower baits work better. The 60s and 70s are their most active range.",
  Wind: "Wind breaks up the surface light and pushes baitfish. Wind-blown banks and points often fish better; strong wind makes boat control harder.",
  Pressure: "Falling pressure ahead of a front often turns fish on. High, steady pressure after a front often slows them down.",
  Sun: "Low light around sunrise and sunset is often the best window, especially in clear water.",
};

/** Conditions (the weather strip and the activity badge open it): today's outlook, every
 *  reading with its source and what it means, and the hour-by-hour forecast for Pro. */
export function TodaySheet({ data, onClose }: { data: LakeHomeData; onClose: () => void }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const a = data.activity;
  const w = data.weather;
  const src = w.water_temp_source;
  const measured = src?.type === "usgs";
  const water = w.water_temp_f ?? w.estimated_water_temp_f;
  const rows = [
    w.temp_f != null && ["Air", `${Math.round(w.temp_f)}°F · ${skyWord(w.sky_condition, w.cloud_pct)}`],
    water != null && ["Water", measured
      ? `${Math.round(water)}°F · measured${src?.site_name ? ` at ${src.site_name}` : " by a USGS gauge"}`
      : `~${Math.round(water)}°F · estimated from recent air temperatures`],
    w.wind_mph != null && ["Wind", `${Math.round(w.wind_mph)} mph${w.wind_deg != null ? ` from the ${dirOf(w.wind_deg)}` : ""}${w.wind_gust_mph ? ` · gusts ${Math.round(w.wind_gust_mph)}` : ""}`],
    w.pressure_mb != null && ["Pressure", `${inHg(w.pressure_mb)} inHg · ${String(w.pressure_trend || "steady").split(" (")[0].toLowerCase()}`],
    w.humidity != null && ["Humidity", `${Math.round(w.humidity)}%`],
    (w.sunriseTime || w.sunsetTime) && ["Sun", [w.sunriseTime && `Rise ${w.sunriseTime}`, w.sunsetTime && `set ${w.sunsetTime}`].filter(Boolean).join(" · ")],
  ].filter(Boolean) as [string, string][];
  return (
    <div role="dialog" aria-label="Conditions" className="c2-sheet-backdrop" onClick={onClose}>
      <div className="c2-sheet c2-sheet--tall" onClick={(e) => e.stopPropagation()}>
        <div className="c2-row-between" style={{ marginBottom: 4 }}>
          <div className="c2-sheet__title" style={{ margin: 0 }}>{a.label} <span className="c2-muted" style={{ fontWeight: 600, fontSize: 15 }}>{a.score}/10</span></div>
          <button className="c2-icon-btn" onClick={onClose} aria-label="Close conditions"><Close /></button>
        </div>
        <p className="c2-muted" style={{ marginBottom: 8 }}>{a.summary.split(" · ").slice(1).join(" · ")}</p>
        <p style={{ lineHeight: 1.45, marginBottom: 10 }}>{a.meaning}</p>
        {a.factors ? (
          <ul style={{ paddingLeft: 18, color: "var(--muted)", lineHeight: 1.45, margin: "0 0 10px" }}>
            {a.factors.map((f) => <li key={f.factor}>{f.effect === "up" ? "▲" : f.effect === "down" ? "▼" : "■"} {f.factor}</li>)}
          </ul>
        ) : (
          <button className="c2-link" onClick={() => navigate("/upgrade")}>See what's driving it · Clarity Pro</button>
        )}
        <p className="c2-caption" style={{ marginBottom: 14 }}>{a.basis}</p>

        <div className="c2-micro" style={{ marginBottom: 6 }}>Next 12 hours</div>
        {data.hourly && data.hourly.length ? (
          <div className="c2-hours" data-swipe>
            {data.hourly.slice(0, 12).map((h) => (
              <div key={h.time} className="c2-hours__cell">
                <span className="c2-caption">{h.time.replace(":00 ", " ")}</span>
                <span style={{ fontWeight: 700, fontSize: 17 }}>{h.temp}°</span>
                <span className="c2-caption">{h.wind} mph</span>
                <span className="c2-caption" style={{ color: h.pop >= 40 ? "var(--cyan)" : undefined }}>{h.pop ? `${h.pop}% rain` : "dry"}</span>
              </div>
            ))}
          </div>
        ) : data.hourly_locked ? (
          <button className="c2-link" style={{ marginBottom: 12 }} onClick={() => navigate("/upgrade")}>Hour by hour, wind and rain · Clarity Pro</button>
        ) : (
          <p className="c2-caption" style={{ marginBottom: 12 }}>No hourly forecast for this spot right now.</p>
        )}

        <div className="c2-micro" style={{ margin: "12px 0 4px" }}>Right now</div>
        {rows.map(([k, v]) => (
          <div key={k} style={{ borderBottom: "1px solid var(--line)" }}>
            <button className="c2-row-between" style={{ width: "100%", padding: "10px 0", textAlign: "left" }}
              onClick={() => EXPLAIN[k] && setOpen(open === k ? null : k)} aria-expanded={EXPLAIN[k] ? open === k : undefined}>
              <span className="c2-muted">{k}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{v}</span>
            </button>
            {open === k && <p className="c2-caption" style={{ margin: "-2px 0 10px", lineHeight: 1.45 }}>{EXPLAIN[k]}</p>}
          </div>
        ))}
        <p className="c2-caption" style={{ marginTop: 10 }}>Updated {age(data.as_of)}. Tap a reading for what it means. Weather: OpenWeather; measured water: USGS.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tie this on
/** "Chartreuse/black · 1–12 ft" */
export function pickLine(p: QuickPick): string {
  const d = Array.isArray(p.depth_ft) && p.depth_ft.length === 2 ? `${p.depth_ft[0]}–${p.depth_ft[1]} ft` : null;
  return [p.colors?.[0] && sentenceCase(p.colors[0]), d].filter(Boolean).join(" · ");
}

/** One lure to tie on today. The engine ranks three; the swap button steps through them
 *  without another request. The sentence is about conditions only: the Lake Home knows
 *  the weather and season, not what's under the water. */
export function TieThisOnBlock({ data, onOpen, lakeKey }: { data: LakeHomeData | null; onOpen: (lureId: string) => void; lakeKey?: string | null }) {
  const picks = useMemo(() => data?.picks?.slice(0, 3) ?? [], [data]);
  const ids = picks.map((p) => p.lure_id).join(",");
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [ids]);
  // The pick changes only when the conditions behind it do; say so when that happens today
  const [note, setNote] = useState<string | null>(null);
  const top = picks[0]?.lure_id;
  useEffect(() => {
    if (!lakeKey || !top || !data?.conditions) { setNote(null); return; }
    setNote(rememberPick(lakeKey, top, data.conditions));
  }, [lakeKey, top, data?.conditions]);
  if (!picks.length) return null;
  const p = picks[i % picks.length];
  const lure = LURE_CATALOG[p.lure_id];
  const name = lure?.display_name?.split(" (")[0] || sentenceCase(p.lure);
  const open = () => onOpen(p.lure_id);
  return (
    <section aria-label="Tie this on" className="c2-stack" style={{ gap: 8 }}>
      <div className="c2-tie">
        <button className="c2-tie__open" onClick={open} aria-label={`Tie this on: ${name}. ${pickLine(p)}. ${p.retrieve || ""}. Lure details`}>
          <LureImage key={`${p.lure_id}-img`} id={p.lure_id} finish={p.colors?.[0]} className="c2-tie__img" tagClassName="c2-lure-example c2-lure-example--tie" />
          <span className="c2-tie__fade" />
          <span key={`${p.lure_id}-body`} className="c2-tie__body">
            <span className="c2-tie__eyebrow">Tie this on</span>
            <span className="c2-tie__name">{name}</span>
            {pickLine(p) && <span className="c2-tie__line">{pickLine(p)}</span>}
            {p.retrieve && <span className="c2-tie__line">{p.retrieve}</span>}
          </span>
        </button>
        {picks.length > 1 && (
          <button className="c2-tie__swap" onClick={() => setI((i + 1) % picks.length)}
            aria-label={`Another option (${(i + 1) % picks.length + 1} of ${picks.length})`}>
            <Swap size={24} />
          </button>
        )}
      </div>
      {(p.summary || p.why) && <p className="c2-caption" aria-live="polite" style={{ lineHeight: 1.45 }}>{p.summary || p.why}</p>}
      {note && i === 0 && <p className="c2-caption c2-tie__note" role="status">{note}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- your history on this water
export function catchesForWater(entries: CatchEntry[], lakeKey: string | null, name: string): CatchEntry[] {
  const n = name.trim().toLowerCase();
  return entries.filter((e) => e.source !== "demo" &&
    ((lakeKey && e.lakeKey === lakeKey) || (!e.lakeKey && (e.lakeName || "").trim().toLowerCase() === n)));
}

const newestFirst = (list: CatchEntry[]) => [...list].sort((a, b) => (b.caughtAt || "").localeCompare(a.caughtAt || ""));

/** The history line. Free: how many were logged. Pro (analysis): which lure the last few
 *  came on, counted over those last few catches, so it describes what was logged, not odds. */
/** Recent catches here with a known lure, newest first (the evidence a history line needs). */
export function withLure(catches: CatchEntry[]): CatchEntry[] {
  return newestFirst(catches.filter((c) => (c.lure || "").trim()));
}

export const HISTORY_MIN = 5;

/** "3 of your last 5 catches here came on a jig." Only with at least five recent catches
 *  here with a known lure, and only for Pro (pattern analysis). Otherwise null: one
 *  insight when it's supported, nothing when it isn't. */
export function historyLine(catches: CatchEntry[], pro: boolean, last = HISTORY_MIN): string | null {
  if (!pro) return null;
  const recent = withLure(catches).slice(0, last);
  if (recent.length < HISTORY_MIN) return null;
  const counts = new Map<string, number>();
  for (const c of recent) {
    const l = c.lure!.trim().toLowerCase();
    counts.set(l, (counts.get(l) || 0) + 1);
  }
  const [lure, k] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const m = recent.length;
  if (k === 1) return `Your last ${m} catches here came on ${m} different lures.`;
  return `${k} of your last ${m} catches here came on ${article(lure)} ${lure}.`;
}

/** One personal insight, only when the evidence supports it (see historyLine). */
export function InsightRow({ catches, pro, onOpen }: { catches: CatchEntry[]; pro: boolean; onOpen: () => void }) {
  const navigate = useNavigate();
  const line = useMemo(() => historyLine(catches, pro), [catches, pro]);
  if (line) {
    return (
      <button className="c2-list-row" onClick={onOpen} aria-label={`From your history: ${line} See these catches`}>
        <Clock size={30} color="var(--blue)" />
        <span className="c2-list-row__body">
          <span className="c2-micro" style={{ color: "var(--blue)", display: "block" }}>From your history</span>
          <span className="c2-hist__text">{line}</span>
        </span>
        <Chevron color="var(--muted)" />
      </button>
    );
  }
  if (!pro && withLure(catches).length >= HISTORY_MIN) {
    return (
      <button className="c2-link" style={{ textAlign: "left", minHeight: 36 }} onClick={() => navigate("/upgrade")}>
        See what your catches here have in common · Clarity Pro
      </button>
    );
  }
  return null;
}

/** The angler's own catches on this water: photos when there are some, a count when they're
 *  text-only, Import catches when there are none. Never placeholder media. */
export function CatchesBlock({ catches, onViewAll, onImport }: { catches: CatchEntry[]; onViewAll: () => void; onImport: () => void }) {
  const photos = useMemo(() => newestFirst(catches.filter((c) => c.imageData || c.photoUrl)).slice(0, 3), [catches]);
  if (!catches.length) {
    return (
      <button className="c2-list-row" onClick={onImport}>
        <Camera size={26} color="var(--blue)" />
        <span className="c2-list-row__body">
          <span className="c2-list-row__title" style={{ display: "block" }}>Import catches</span>
          <span className="c2-list-row__sub">Add photos of fish you've caught here</span>
        </span>
        <Chevron color="var(--muted)" />
      </button>
    );
  }
  return (
    <div className="c2-stack" style={{ gap: 10 }}>
      <button className="c2-row-between" style={{ width: "100%", minHeight: 40 }} onClick={onViewAll}
        aria-label={`Your catches here: ${catches.length}. View all`}>
        <span className="c2-list-row__title">Your catches{photos.length ? "" : ` · ${catches.length}`}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 2, color: "var(--blue)", fontWeight: 600 }}>View all <Chevron size={16} /></span>
      </button>
      {photos.length > 0 && (
        <div className="c2-tiles" data-swipe>
          {photos.map((c) => (
            <button key={c.id} className="c2-tile__img" style={{ aspectRatio: "1 / 1.05", position: "relative" }} onClick={onViewAll}
              aria-label={`Catch${c.weight ? `, ${lbOz(Number(c.weight))}` : ""}${c.caughtAt ? `, ${new Date(c.caughtAt).toLocaleDateString()}` : ""}`}>
              <img src={c.imageData || c.photoUrl} alt="" />
              <span className="c2-tile__tag">
                {c.weight ? `${lbOz(Number(c.weight))} · ` : ""}{c.caughtAt ? new Date(c.caughtAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Last row of the lake drawer: saved waypoints here (opens them on the map), or Save a waypoint. */
export function WaypointsRow({ count, onOpen, onSave }: { count: number; onOpen: () => void; onSave: () => void }) {
  return (
    <button className="c2-list-row" onClick={count ? onOpen : onSave}>
      <Pin size={26} color="var(--blue)" />
      <span className="c2-list-row__body">
        <span className="c2-list-row__title" style={{ display: "block" }}>{count ? "Saved waypoints" : "Save a waypoint"}</span>
        {!count && <span className="c2-list-row__sub">Mark a spot to come back to</span>}
      </span>
      {count > 0 && <span style={{ fontWeight: 700 }}>{count}</span>}
      <Chevron color="var(--muted)" />
    </button>
  );
}
