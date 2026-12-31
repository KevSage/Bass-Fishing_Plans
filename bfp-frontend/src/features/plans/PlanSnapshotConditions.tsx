// src/features/plans/PlanSnapshotConditions.tsx
//
// Conditions for a past plan, or one made before plans carried their lake (Dec 31 2026, Kevin:
// "clicking conditions on old plans often hangs and never displays historical conditions").
// These are the readings and forecast saved with the plan when it was made, labelled that way:
// never today's weather, never presented as measured. Estimated water carries ~.

import type { Plan } from "./plan-view";
import { FishSheetFrame } from "@/features/fish/FishSheets";

const inHg = (mb: number) => (mb * 0.02953).toFixed(2);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const cap = (s?: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

export function PlanSnapshotConditions({ plan, name, onClose, note }: { plan: Plan; name: string; onClose: () => void; note?: string | null }) {
  const c: Record<string, any> = plan.conditions || {};
  const air = num(c.temp_f);
  const lo = num(c.temp_low), hi = num(c.temp_high);
  const wind = num(c.wind_mph) ?? num(c.wind_speed);
  const gust = num(c.wind_gust_mph);
  const water = num(c.water_temp_f) ?? num(c.estimated_water_temp_f);
  const measured = num(c.water_temp_f) != null && c.water_temp_source?.type === "usgs";
  const sky = c.sky_condition || c.cloud_cover || null;
  const tiles: { label: string; value: string; sub?: string }[] = [];
  if (air != null || sky) tiles.push({ label: "Air", value: air != null ? `${Math.round(air)}°F` : "–", sub: [cap(sky), lo != null && hi != null ? `${Math.round(lo)}–${Math.round(hi)}°F` : null].filter(Boolean).join(" · ") });
  if (wind != null) tiles.push({ label: "Wind", value: `${c.wind_direction ? `${c.wind_direction} ` : ""}${Math.round(wind)} mph`, sub: gust != null && gust > wind + 3 ? `Gusts ${Math.round(gust)}` : undefined });
  if (num(c.pressure_mb) != null) tiles.push({ label: "Pressure", value: `${inHg(c.pressure_mb)} inHg`, sub: c.pressure_trend ? cap(String(c.pressure_trend).replace(/\s*\(.*\)/, "")) : undefined });
  if (water != null) tiles.push({ label: "Water", value: `${measured ? "" : "~"}${Math.round(water)}°F`, sub: measured ? "Measured, USGS gauge" : "Estimated" });
  if (c.sunriseTime || c.sunsetTime) tiles.push({ label: "Sun", value: c.sunriseTime || "–", sub: c.sunsetTime ? `Sunset ${c.sunsetTime}` : undefined });
  if (num(c.humidity) != null) tiles.push({ label: "Humidity", value: `${Math.round(c.humidity)}%`, sub: num(c.uv_index) != null ? `UV ${c.uv_index}` : undefined });
  else if (num(c.uv_index) != null) tiles.push({ label: "UV index", value: String(c.uv_index) });
  const hours: { time: string; temp: number; wind: number; pop: number; description?: string }[] = Array.isArray(c.hourly_forecast) ? c.hourly_forecast : [];
  const insights = c.weather_card_insights ? Object.values(c.weather_card_insights).filter((x): x is string => typeof x === "string" && !!x) : [];
  const when = c.trip_date ? new Date(`${String(c.trip_date).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : null;

  return (
    <FishSheetFrame title="Conditions" onClose={onClose} tall label={`Conditions for ${name}`}>
      <p className="c2-fsheet__meta">{[name, when].filter(Boolean).join(" · ")}. Saved with the plan when it was made: the forecast for that day, not measured weather.</p>
      {note && <p className="c2-fsheet__meta" style={{ color: "var(--amber)" }}>{note}</p>}
      {c.forecast_rating?.rating && (
        <div className="c2-detail__plan">
          <div className="c2-detail__planlabel">Activity forecast · {c.forecast_rating.rating}</div>
          {c.forecast_rating.explanation && <p>{c.forecast_rating.explanation}</p>}
        </div>
      )}
      {tiles.length > 0 ? (
        <div className="c2-fend__grid">
          {tiles.map((t) => <div key={t.label}><span>{t.label}</span><strong>{t.value}</strong>{t.sub && <span>{t.sub}</span>}</div>)}
        </div>
      ) : <p className="c2-fsheet__meta">This plan didn't save its conditions.</p>}
      {hours.length > 0 && (
        <>
          <div className="c2-lib__eyebrow">Hourly forecast at plan time</div>
          <div className="c2-snaphours">
            {hours.slice(0, 12).map((h, i) => (
              <div key={i}><span>{h.time}</span><strong>{Math.round(h.temp)}°</strong><span>{Math.round(h.wind)} mph</span>{h.pop > 0 && <span>{Math.round(h.pop * (h.pop <= 1 ? 100 : 1))}%</span>}</div>
            ))}
          </div>
        </>
      )}
      {insights.length > 0 && <div className="c2-fsheet__rows">{insights.map((t, i) => <p key={i} className="c2-fsheet__meta" style={{ margin: "4px 0" }}>{t}</p>)}</div>}
    </FishSheetFrame>
  );
}
