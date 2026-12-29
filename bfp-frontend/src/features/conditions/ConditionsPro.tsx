// src/features/conditions/ConditionsPro.tsx
//
// Conditions Pro (Clarity 2.0, March scope): one scrolling page over the lake.
//   1. An illustrated scene for the current light and weather (illustration, never a view of
//      this lake), air temp, sky, feels-like, updated time, the activity estimate and one
//      plain takeaway; the hourly graph (Air · Wind · Rain · Pressure) with a touch/keyboard
//      cursor that shows the exact hour and value; water temperature (opens its source,
//      recent readings and what it means).
//   2. Wind and pressure, sky and light, rain, humidity, sun and moon, what it means for bass.
//   3. The 7-day outlook with activity estimates (today = the live estimate).
// Unknown readings are omitted, measured vs estimated is always labelled. Deferred by
// agreement: motion, Play day, range editing, similar-conditions history.

import { useMemo, useRef, useState } from "react";
import type { LakeHomeData } from "@/lib/lake-home-api";
import { Overlay } from "@/design/Overlay";
import { ActivityBadge } from "@/design/ActivityBadge";
import { Chevron, ChevronDown, Close } from "@/design/icons";
import { parseClock } from "@/features/plans/trip";
import {
  compass, inHg, moonName, sceneFor, sceneUrl, series, sunProgress, UNIT, waterMeaning, waterTrend,
  type Hour, type Metric,
} from "@/features/conditions/conditions-view";

const METRICS: { id: Metric; label: string }[] = [
  { id: "air", label: "Air" }, { id: "wind", label: "Wind" }, { id: "rain", label: "Rain" }, { id: "pressure", label: "Pressure" },
];

function lakeNowMinutes(offsetSec: number): number {
  const t = new Date(Date.now() + offsetSec * 1000);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
}

function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

export function ConditionsPro({ data, lakeName, onClose }: { data: LakeHomeData; lakeName: string; onClose: () => void }) {
  const w = data.weather || {};
  const a = data.activity;
  const offset = Number(w.timezone_offset ?? 0);
  const nowMin = lakeNowMinutes(offset);
  const sunrise = parseClock(w.sunriseTime), sunset = parseClock(w.sunsetTime);
  const scene = sceneFor({ nowMin, sunrise, sunset, sky: w.sky_condition, cloud: w.cloud_pct, wind: w.wind_mph,
    rainMm: w.precipitation_1h, visibilityMi: w.visibility_miles, tempF: w.temp_f });
  const src = w.water_temp_source || {};
  const measured = src.type === "usgs";
  const water = w.water_temp_f ?? w.estimated_water_temp_f;
  const [waterOpen, setWaterOpen] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const hourly = (data.hourly || []) as Hour[];
  const nextRain = hourly.slice(0, 12).reduce((m, h) => Math.max(m, h.pop || 0), 0);
  const rainIn = hourly.slice(0, 12).reduce((s, h) => s + (h.rain_mm || 0), 0) * 0.03937;
  const moon = moonName(data.daily?.[0] && (data.daily[0] as any).moon_phase);

  return (
    <Overlay>
      <div role="dialog" aria-label={`Conditions on ${lakeName}`} className="c2-cpro">
        <header className="c2-cpro__head">
          <button className="c2-icon-btn" onClick={onClose} aria-label="Close conditions"><Close /></button>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontWeight: 800, fontSize: 18 }}>Conditions</div>
            <div className="c2-caption">{lakeName}</div>
          </div>
          <span className="c2-pro-tag">PRO</span>
        </header>

        <div className="c2-cpro__scroll">
          <div className="c2-cpro__scene">
            <img src={sceneUrl(scene)} alt="" />
            <span className="c2-cpro__scene-note">Illustration</span>
          </div>

          <section className="c2-page c2-stack" style={{ gap: 16 }}>
            <div className="c2-row-between" style={{ alignItems: "flex-end", marginTop: -36 }}>
              <div className="c2-cpro__temp">{w.temp_f != null ? `${Math.round(w.temp_f)}°F` : "—"}</div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700 }}>{w.sky_condition || ""}{w.feels_like_f != null ? ` · Feels ${Math.round(w.feels_like_f)}°` : ""}</div>
                <div className="c2-caption">Updated {ago(data.as_of)}</div>
              </div>
            </div>
            <div className="c2-row-between">
              <ActivityBadge label={a.label} />
              <span className="c2-caption">Estimate · not measured fish activity</span>
            </div>
            <div>
              <div className="c2-micro" style={{ color: "var(--cyan)" }}>On the water</div>
              <p style={{ margin: "4px 0 0", lineHeight: 1.5 }}>{a.meaning}</p>
            </div>

            <div>
              <div className="c2-micro" style={{ marginBottom: 8 }}>Hourly forecast</div>
              {hourly.length ? <HourlyChart hourly={hourly} /> : <p className="c2-caption">No hourly forecast for this spot right now.</p>}
            </div>

            {water != null && (
              <button className="c2-list-row" onClick={() => setWaterOpen(true)}>
                <span className="c2-list-row__body">
                  <span className="c2-list-row__title" style={{ display: "block" }}>Water temperature</span>
                  <span className="c2-list-row__sub">{measured ? `Measured · ${src.site_name || "USGS gauge"}` : "Estimated from recent air temperatures"}
                    {waterTrend(data.water_trend || []) ? ` · ${waterTrend(data.water_trend || [])!.text}` : ""}</span>
                </span>
                <span style={{ fontWeight: 800, fontSize: 18 }}>{measured ? "" : "~"}{Math.round(water)}°F</span>
                <Chevron color="var(--muted)" />
              </button>
            )}

            <div>
              <div className="c2-micro" style={{ marginBottom: 8 }}>Wind & pressure</div>
              <div className="c2-cpro__instruments">
                <Compass deg={w.wind_deg} dirText={w.wind_direction} mph={w.wind_mph} gust={w.wind_gust_mph} />
                <PressureGauge mb={w.pressure_mb} trend={w.pressure_trend} />
              </div>
            </div>

            <div>
              {(w.sky_condition || w.cloud_pct != null) && (
                <Fact title="Sky & light" value={w.sky_condition || ""}
                  sub={[w.cloud_pct != null ? `${Math.round(w.cloud_pct)}% cloud` : null, w.uv_index != null ? `UV ${Math.round(w.uv_index)}` : null,
                    w.visibility_miles != null ? `Visibility ${Math.round(w.visibility_miles)} mi` : null].filter(Boolean).join(" · ")} />
              )}
              {hourly.length > 0 && (
                <Fact title="Rain" value={`${nextRain}% chance`} sub={rainIn >= 0.01 ? `About ${rainIn.toFixed(2)} in over the next 12 hours` : "No measurable rain forecast in the next 12 hours"} />
              )}
              {w.humidity != null && <Fact title="Humidity" value={`${Math.round(w.humidity)}%`} />}
            </div>

            {sunrise != null && sunset != null && (
              <div>
                <div className="c2-micro" style={{ marginBottom: 8 }}>Sun & moon</div>
                <SunArc nowMin={nowMin} sunrise={sunrise} sunset={sunset} rise={w.sunriseTime} set={w.sunsetTime} moon={moon} />
              </div>
            )}

            <div className="c2-card">
              <div className="c2-micro" style={{ color: "var(--cyan)", marginBottom: 4 }}>What it means for bass</div>
              <p style={{ margin: 0, lineHeight: 1.5 }}>{a.summary.split(" · ").slice(1).join(" · ") ? `${cap(a.summary.split(" · ").slice(1).join(" · "))}. ` : ""}{a.meaning}</p>
              {a.factors && a.factors.length > 0 && (
                <ul style={{ margin: "8px 0 0", paddingLeft: 18, color: "var(--muted)", lineHeight: 1.7 }}>
                  {a.factors.map((f) => <li key={f.factor}>{f.effect === "up" ? "▲" : f.effect === "down" ? "▼" : "■"} {f.factor}</li>)}
                </ul>
              )}
              <p className="c2-caption" style={{ marginTop: 8 }}>{a.basis}</p>
            </div>

            {data.daily && data.daily.length > 0 && (
              <div>
                <div className="c2-micro" style={{ marginBottom: 4 }}>7-day outlook</div>
                {data.daily.map((d, i) => {
                  const act = i === 0 ? a.label : d.activity?.label;
                  const label = i === 0 ? "Today" : new Date(`${d.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
                  const isOpen = day === d.date;
                  return (
                    <div key={d.date} className="c2-cpro__day">
                      <button className="c2-row-between" style={{ width: "100%", minHeight: 48 }} onClick={() => setDay(isOpen ? null : d.date)} aria-expanded={isOpen}>
                        <span style={{ width: 56, fontWeight: 700, textAlign: "left" }}>{label}</span>
                        <span className="c2-muted" style={{ flex: 1, textAlign: "left" }}>{d.description}</span>
                        <span style={{ width: 84, textAlign: "right", fontWeight: 600 }}>{d.low}° <span className="c2-muted">/</span> {d.high}°</span>
                        <span className={`c2-actdot c2-actdot--${(act || "").toLowerCase()}`} title={act || ""} />
                        <span style={{ width: 104, textAlign: "left", fontSize: 14 }}>{act || "—"}</span>
                        {isOpen ? <ChevronDown size={16} color="var(--muted)" /> : <Chevron size={16} color="var(--muted)" />}
                      </button>
                      {isOpen && (
                        <p className="c2-caption" style={{ margin: "0 0 10px", lineHeight: 1.5 }}>
                          {[d.wind != null ? `Wind ${d.wind} mph` : null, d.pop != null ? `${d.pop}% chance of rain` : null,
                            d.sunrise ? `Sunrise ${d.sunrise}` : null, d.sunset ? `sunset ${d.sunset}` : null].filter(Boolean).join(" · ")}.
                          {" "}{i === 0 ? "Today's activity is the live estimate." : "Activity is estimated from the forecast and season; water temperature isn't forecast."}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <p className="c2-caption" style={{ paddingBottom: 24 }}>Weather: OpenWeather. Measured water: USGS. Scenes are illustrations.</p>
          </section>
        </div>

        {waterOpen && water != null && (
          <div role="dialog" aria-label="Water temperature" className="c2-sheet-backdrop" onClick={() => setWaterOpen(false)}>
            <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="c2-row-between">
                <div className="c2-sheet__title" style={{ margin: 0 }}>Water temperature</div>
                <button className="c2-icon-btn" onClick={() => setWaterOpen(false)} aria-label="Close"><Close /></button>
              </div>
              <div className="c2-row-between" style={{ alignItems: "center", margin: "10px 0 4px" }}>
                <span style={{ fontSize: 40, fontWeight: 800 }}>{measured ? "" : "~"}{Math.round(water * 10) / 10}°F</span>
                <span className="c2-pro-tag" style={{ background: measured ? "var(--blue)" : "var(--surface-2)" }}>{measured ? "Measured" : "Estimated"}</span>
              </div>
              <p className="c2-caption" style={{ margin: 0 }}>
                {measured
                  ? `USGS gauge${src.site_name ? ` · ${src.site_name}` : ""}${src.distance_km != null ? ` · ${(src.distance_km * 0.621).toFixed(1)} mi away` : ""}${src.observed_at ? ` · ${new Date(src.observed_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}`
                  : "No gauge on this water: estimated from the last five days of air temperature."}
              </p>
              {measured && (data.water_trend?.length ?? 0) >= 2 && <TrendChart readings={data.water_trend!} />}
              <div className="c2-micro" style={{ marginTop: 14 }}>What it means for bass</div>
              <p style={{ margin: "4px 0 0", lineHeight: 1.5 }}>{waterMeaning(water, waterTrend(data.water_trend || [])?.delta ?? null)}</p>
            </div>
          </div>
        )}
      </div>
    </Overlay>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Fact({ title, value, sub }: { title: string; value: string; sub?: string }) {
  return (
    <div className="c2-row-between" style={{ padding: "12px 0", borderBottom: "1px solid var(--line)", gap: 12 }}>
      <span><span style={{ fontWeight: 700, display: "block" }}>{title}</span>{sub && <span className="c2-caption">{sub}</span>}</span>
      <span style={{ fontWeight: 700, textAlign: "right" }}>{value}</span>
    </div>
  );
}

/** One graph, four metrics, one cursor (touch, drag or arrow keys) showing the exact hour and value. */
function HourlyChart({ hourly }: { hourly: Hour[] }) {
  const [metric, setMetric] = useState<Metric>("air");
  const [i, setI] = useState(0);
  const pts = useMemo(() => series(hourly, metric, 24), [hourly, metric]);
  const svg = useRef<SVGSVGElement>(null);
  const W = 340, H = 150, PAD = 14;
  const vals = pts.map((p) => p.value).filter((v): v is number => v != null);
  const lo = metric === "rain" ? 0 : Math.min(...vals), hi = metric === "rain" ? 100 : Math.max(...vals);
  const span = hi - lo || 1;
  const x = (k: number) => PAD + (k * (W - 2 * PAD)) / Math.max(1, pts.length - 1);
  const y = (v: number) => H - 28 - ((v - lo) / span) * (H - 56);
  const pick = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return;
    const k = Math.round(((clientX - r.left) / r.width * W - PAD) / ((W - 2 * PAD) / Math.max(1, pts.length - 1)));
    setI(Math.max(0, Math.min(pts.length - 1, k)));
  };
  const line = pts.map((p, k) => (p.value == null ? null : `${x(k)},${y(p.value)}`)).filter(Boolean).join(" ");
  const cur = pts[i];
  return (
    <div>
      <div className="c2-seg" role="tablist" aria-label="Metric">
        {METRICS.map((m) => <button key={m.id} role="tab" aria-selected={metric === m.id} className={metric === m.id ? "is-on" : ""} onClick={() => setMetric(m.id)}>{m.label}</button>)}
      </div>
      <div className="c2-cpro__readout" aria-live="polite">
        <strong>{cur?.label}</strong> · {cur?.value != null ? `${cur.value}${metric === "pressure" ? " " : ""}${UNIT[metric]}` : "no data"}{cur?.extra ? ` · ${cur.extra}` : ""}
      </div>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="c2-cpro__chart" role="slider" tabIndex={0}
        aria-label={`Hourly ${metric}. Use arrow keys to move through the hours`} aria-valuemin={0} aria-valuemax={pts.length - 1} aria-valuenow={i}
        aria-valuetext={`${cur?.label}: ${cur?.value ?? "no data"} ${UNIT[metric]}`}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); pick(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons || e.pointerType !== "mouse") pick(e.clientX); }}
        onKeyDown={(e) => { if (e.key === "ArrowRight") setI((k) => Math.min(pts.length - 1, k + 1)); if (e.key === "ArrowLeft") setI((k) => Math.max(0, k - 1)); }}>
        {metric === "rain"
          ? pts.map((p, k) => p.value != null && <rect key={k} x={x(k) - 4} y={y(p.value)} width={8} height={H - 28 - y(p.value)} rx={2} fill="var(--cyan)" opacity={k === i ? 1 : 0.55} />)
          : <>
              <polyline points={`${x(0)},${H - 28} ${line} ${x(pts.length - 1)},${H - 28}`} fill="rgba(56,189,248,0.12)" stroke="none" />
              <polyline points={line} fill="none" stroke="var(--cyan)" strokeWidth={2.2} />
            </>}
        <line x1={x(i)} x2={x(i)} y1={8} y2={H - 26} stroke="var(--text)" strokeOpacity={0.5} strokeDasharray="3 3" />
        {cur?.value != null && metric !== "rain" && <circle cx={x(i)} cy={y(cur.value)} r={5} fill="var(--cyan)" stroke="var(--ink)" strokeWidth={2} />}
        {pts.map((p, k) => (k % 4 === 0 ? <text key={k} x={x(k)} y={H - 8} textAnchor="middle" fontSize={11} fill="rgba(238,242,247,0.6)">{k === 0 ? "Now" : p.label.replace(":00", "")}</text> : null))}
      </svg>
    </div>
  );
}

function Compass({ deg, dirText, mph, gust }: { deg?: number | null; dirText?: string | null; mph?: number | null; gust?: number | null }) {
  const dir = compass(deg) || (dirText ? String(dirText).toUpperCase() : null);
  // No degrees? Point the arrow from the 8-point text direction when we have it
  const pts: Record<string, number> = { N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5, S: 180,
    SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5 };
  if (deg == null && dir && pts[dir] != null) deg = pts[dir];
  return (
    <div className="c2-cpro__inst">
      <svg viewBox="0 0 120 120" width="100%" aria-hidden>
        <circle cx="60" cy="60" r="54" fill="none" stroke="var(--line-strong)" strokeWidth="2" />
        {["N", "E", "S", "W"].map((l, k) => (
          <text key={l} x={60 + 44 * Math.sin((k * Math.PI) / 2)} y={64 - 44 * Math.cos((k * Math.PI) / 2)} textAnchor="middle" fontSize="11" fill="rgba(238,242,247,0.7)" fontWeight="700">{l}</text>
        ))}
        {deg != null && (
          // Arrow points where the wind blows TO (from `deg`)
          <g transform={`rotate(${(deg + 180) % 360} 60 60)`}><path d="M60 22 L67 40 L60 35 L53 40 Z" fill="var(--cyan)" /></g>
        )}
        <text x="60" y="66" textAnchor="middle" fontSize="18" fontWeight="800" fill="var(--text)">{mph != null ? `${Math.round(mph)}` : "—"}</text>
        <text x="60" y="80" textAnchor="middle" fontSize="10" fill="rgba(238,242,247,0.6)">mph</text>
      </svg>
      <div className="c2-caption" style={{ textAlign: "center" }}>{[dir ? `From the ${dir}` : null, gust ? `gusts ${Math.round(gust)} mph` : null].filter(Boolean).join(" · ") || "Wind"}</div>
    </div>
  );
}

function PressureGauge({ mb, trend }: { mb?: number | null; trend?: string | null }) {
  if (mb == null) return <div className="c2-cpro__inst c2-caption">Pressure unavailable</div>;
  const v = inHg(mb);
  const f = Math.max(0, Math.min(1, (v - 29.4) / (30.6 - 29.4)));     // 29.4–30.6 inHg arc
  const ang = -120 + 240 * f;
  return (
    <div className="c2-cpro__inst">
      <svg viewBox="0 0 120 120" width="100%" aria-hidden>
        <path d="M 22 92 A 48 48 0 1 1 98 92" fill="none" stroke="var(--line-strong)" strokeWidth="8" strokeLinecap="round" />
        <g transform={`rotate(${ang} 60 60)`}><line x1="60" y1="60" x2="60" y2="20" stroke="var(--text)" strokeWidth="3" strokeLinecap="round" /></g>
        <circle cx="60" cy="60" r="5" fill="var(--text)" />
        <text x="60" y="88" textAnchor="middle" fontSize="15" fontWeight="800" fill="var(--text)">{v.toFixed(2)}</text>
        <text x="60" y="101" textAnchor="middle" fontSize="10" fill="rgba(238,242,247,0.6)">inHg</text>
      </svg>
      <div className="c2-caption" style={{ textAlign: "center" }}>{String(trend || "Steady").split(" (")[0]}</div>
    </div>
  );
}

function SunArc({ nowMin, sunrise, sunset, rise, set, moon }: { nowMin: number; sunrise: number; sunset: number; rise: string; set: string; moon: string | null }) {
  const p = sunProgress(nowMin, sunrise, sunset);
  const ang = p == null ? null : Math.PI * (1 - p);
  return (
    <div className="c2-card">
      <svg viewBox="0 0 300 120" width="100%" aria-hidden>
        <path d="M 30 105 A 120 90 0 0 1 270 105" fill="none" stroke="var(--amber)" strokeWidth="2" strokeDasharray="5 6" opacity="0.8" />
        {ang != null && <circle cx={150 + 120 * Math.cos(ang)} cy={105 - 90 * Math.sin(ang)} r="9" fill="var(--amber)" />}
      </svg>
      <div className="c2-row-between" style={{ marginTop: -6 }}>
        <span><span className="c2-caption" style={{ display: "block" }}>Sunrise</span><strong>{rise}</strong></span>
        {moon && <span className="c2-muted" style={{ alignSelf: "flex-end" }}>{moon}</span>}
        <span style={{ textAlign: "right" }}><span className="c2-caption" style={{ display: "block" }}>Sunset</span><strong>{set}</strong></span>
      </div>
    </div>
  );
}

function TrendChart({ readings }: { readings: { at: string; water_temp_f: number }[] }) {
  const W = 300, H = 90;
  const v = readings.map((r) => r.water_temp_f);
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = readings.map((r, k) => `${10 + (k * (W - 20)) / Math.max(1, readings.length - 1)},${H - 18 - ((r.water_temp_f - lo) / span) * (H - 34)}`).join(" ");
  const t = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const trend = waterTrend(readings);
  return (
    <div style={{ marginTop: 12 }}>
      <div className="c2-micro">Last {trend?.hours ?? 4} hours</div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" aria-hidden>
        <polyline points={pts} fill="none" stroke="var(--cyan)" strokeWidth="2.2" />
        <text x="10" y={H - 2} fontSize="10" fill="rgba(238,242,247,0.6)">{t(readings[0].at)}</text>
        <text x={W - 10} y={H - 2} fontSize="10" textAnchor="end" fill="rgba(238,242,247,0.6)">{t(readings[readings.length - 1].at)}</text>
      </svg>
      {trend && <div className="c2-caption">{trend.text}</div>}
    </div>
  );
}
