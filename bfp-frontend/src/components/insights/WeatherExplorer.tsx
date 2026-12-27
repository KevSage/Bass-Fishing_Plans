// src/components/insights/WeatherExplorer.tsx
//
// Insights "Weather" view: a lens over the catch history. Pick conditions
// (air/water temp, pressure, wind, sky, lake) and see which catches, weights
// and lures match. Everything is descriptive: it shows what was LOGGED in
// those conditions, not what works best (no effort data yet), and says so.
//
// Missing values: a catch without a value for a dimension is only excluded
// once that dimension's filter is active, and the excluded count is shown.

import { useMemo, useState } from "react";
import { CatchEntry, LURE_OPTIONS } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------
export type RangeKey = "air" | "water" | "pressure" | "wind";

const HPA_TO_INHG = 0.02953;

const RANGE_DIMS: Record<
  RangeKey,
  { label: string; unit: string; step: number; digits: number; get: (e: CatchEntry) => number | undefined }
> = {
  air: { label: "Air temp", unit: "°F", step: 1, digits: 0, get: (e) => num(e.temp) },
  water: { label: "Water temp", unit: "°F", step: 1, digits: 0, get: (e) => num(e.waterTemp) },
  pressure: {
    label: "Pressure",
    unit: "inHg",
    step: 0.02,
    digits: 2,
    get: (e) => {
      const p = num(e.pressure);
      return p === undefined ? undefined : Math.round(p * HPA_TO_INHG * 100) / 100;
    },
  },
  wind: { label: "Wind", unit: "mph", step: 1, digits: 0, get: (e) => num(e.windSpeed) },
};
const RANGE_ORDER: RangeKey[] = ["air", "water", "pressure", "wind"];

function num(v: unknown): number | undefined {
  const n = typeof v === "string" ? parseFloat(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) && n !== 0 ? n : undefined;
}

/** OpenWeather "main" values and older free text -> a few sky buckets. */
export function skyBucket(raw?: string): string | undefined {
  const s = (raw || "").toLowerCase();
  if (!s) return undefined;
  if (/thunder|storm/.test(s)) return "Storms";
  if (/rain|drizzle|shower/.test(s)) return "Rain";
  if (/snow|sleet/.test(s)) return "Snow";
  if (/fog|mist|haze|smoke/.test(s)) return "Fog / Haze";
  if (/overcast|cloud/.test(s)) return "Cloudy";
  if (/clear|sun/.test(s)) return "Clear";
  return undefined;
}

const techniqueOf = (lure: string) =>
  LURE_OPTIONS.find((o) => o.value === lure)?.category || "Other";

// ---------------------------------------------------------------------------
// Filter state + derived population
// ---------------------------------------------------------------------------
export type WeatherFilters = {
  ranges: Partial<Record<RangeKey, [number, number]>>;
  sky: string | null;
  lake: string | null;
};
const EMPTY: WeatherFilters = { ranges: {}, sky: null, lake: null };

export function useWeatherFilter(entries: CatchEntry[]) {
  const [filters, setFilters] = useState<WeatherFilters>(EMPTY);

  // Bounds come from the data actually present (all catches, not the scope),
  // so the sliders don't jump around as other filters change.
  const extents = useMemo(() => {
    const out: Partial<Record<RangeKey, { min: number; max: number; known: number }>> = {};
    RANGE_ORDER.forEach((k) => {
      const vals = entries.map(RANGE_DIMS[k].get).filter((v): v is number => v !== undefined);
      if (vals.length >= 2) {
        const step = RANGE_DIMS[k].step;
        out[k] = {
          min: Math.floor(Math.min(...vals) / step) * step,
          max: Math.ceil(Math.max(...vals) / step) * step,
          known: vals.length,
        };
      }
    });
    return out;
  }, [entries]);

  const result = useMemo(() => {
    let excludedUnknown = 0;
    const scoped = entries.filter((e) => {
      if (filters.lake && (e.lakeName || "Unknown Water") !== filters.lake) return false;
      for (const k of RANGE_ORDER) {
        const r = filters.ranges[k];
        if (!r) continue;
        const v = RANGE_DIMS[k].get(e);
        if (v === undefined) {
          excludedUnknown++;
          return false;
        }
        if (v < r[0] || v > r[1]) return false; // inclusive both ends
      }
      if (filters.sky) {
        const b = skyBucket(e.skyCondition);
        if (!b) {
          excludedUnknown++;
          return false;
        }
        if (b !== filters.sky) return false;
      }
      return true;
    });
    return { scoped, excludedUnknown };
  }, [entries, filters]);

  const isActive = !!filters.lake || !!filters.sky || Object.keys(filters.ranges).length > 0;
  return { filters, setFilters, extents, ...result, isActive, reset: () => setFilters(EMPTY) };
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
type Props = {
  entries: CatchEntry[];
  wf: ReturnType<typeof useWeatherFilter>;
  activeFilter: { type: string; value: string } | null;
  setActiveFilter: (f: { type: string; value: string } | null) => void;
};

export function WeatherExplorer({ entries, wf, activeFilter, setActiveFilter }: Props) {
  const { filters, setFilters, extents, scoped, excludedUnknown } = wf;
  const [breakdown, setBreakdown] = useState<"lure" | "tech">("lure");

  const withWeather = entries.filter((e) => num(e.temp) !== undefined).length;
  const withWater = extents.water?.known || 0;

  const lakes = useMemo(() => {
    const m: Record<string, number> = {};
    entries.forEach((e) => {
      const n = e.lakeName || "Unknown Water";
      m[n] = (m[n] || 0) + 1;
    });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [entries]);

  const skies = useMemo(() => {
    const m: Record<string, number> = {};
    entries.forEach((e) => {
      const b = skyBucket(e.skyCondition);
      if (b) m[b] = (m[b] || 0) + 1;
    });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [entries]);

  const summary = useMemo(() => {
    const weighed = scoped.filter((e) => Number(e.weight) > 0);
    const total = weighed.reduce((s, e) => s + Number(e.weight), 0);
    return {
      count: scoped.length,
      weighed: weighed.length,
      avg: weighed.length ? total / weighed.length : 0,
      max: weighed.length ? Math.max(...weighed.map((e) => Number(e.weight))) : 0,
      trips: new Set(scoped.map((e) => localDateKey(e.caughtAt))).size,
      lakes: new Set(scoped.map((e) => e.lakeName || "Unknown Water")).size,
    };
  }, [scoped]);

  const bars = useMemo(() => {
    const m: Record<string, number> = {};
    scoped.forEach((e) => {
      const key = breakdown === "lure" ? e.lure || "Unknown" : techniqueOf(e.lure);
      m[key] = (m[key] || 0) + 1;
    });
    return Object.entries(m)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [scoped, breakdown]);

  const setRange = (k: RangeKey, r: [number, number] | null) =>
    setFilters((f) => {
      const ranges = { ...f.ranges };
      if (r) ranges[k] = r;
      else delete ranges[k];
      return { ...f, ranges };
    });

  if (withWeather === 0) {
    return (
      <div className="wx-empty">
        No weather recorded on your catches yet. New catches get the weather at the
        time you caught them automatically.
      </div>
    );
  }

  return (
    <div className="wx">
      <div className="wx-scope">
        {withWeather} of {entries.length} catches have weather
        {withWater > 0 && ` · ${withWater} with measured water temp`}
      </div>

      {/* Lake + sky chips */}
      <div className="wx-row">
        <select
          className={`wx-select ${filters.lake ? "on" : ""}`}
          value={filters.lake || ""}
          onChange={(e) => setFilters((f) => ({ ...f, lake: e.target.value || null }))}
          aria-label="Lake"
        >
          <option value="">All lakes</option>
          {lakes.map(([n, c]) => (
            <option key={n} value={n}>
              {n} ({c})
            </option>
          ))}
        </select>
      </div>
      {skies.length > 0 && (
        <div className="wx-chips">
          {skies.map(([s, c]) => (
            <button
              key={s}
              className={`wx-chip ${filters.sky === s ? "on" : ""}`}
              onClick={() => setFilters((f) => ({ ...f, sky: f.sky === s ? null : s }))}
            >
              {s} <span className="wx-chip-n">{c}</span>
            </button>
          ))}
        </div>
      )}

      {/* Range sliders */}
      <div className="wx-ranges">
        {RANGE_ORDER.map((k) => {
          const ext = extents[k];
          if (!ext) return null;
          const dim = RANGE_DIMS[k];
          const r = filters.ranges[k] || [ext.min, ext.max];
          const fmt = (v: number) => v.toFixed(dim.digits);
          return (
            <div key={k} className={`wx-range ${filters.ranges[k] ? "on" : ""}`}>
              <div className="wx-range-head">
                <span>{dim.label}</span>
                <span className="wx-range-val">
                  {fmt(r[0])}–{fmt(r[1])} {dim.unit}
                  {filters.ranges[k] && (
                    <button className="wx-x" onClick={() => setRange(k, null)} aria-label={`Clear ${dim.label}`}>
                      ×
                    </button>
                  )}
                </span>
              </div>
              <DualRange
                min={ext.min}
                max={ext.max}
                step={dim.step}
                value={r}
                label={dim.label}
                onChange={(v) => setRange(k, v[0] <= ext.min && v[1] >= ext.max ? null : v)}
              />
            </div>
          );
        })}
      </div>

      {/* Summary */}
      <div className="wx-summary">
        <Stat v={summary.count} l="Catches" />
        <Stat v={summary.weighed ? summary.avg.toFixed(2) : "–"} l="Avg lbs" />
        <Stat v={summary.weighed ? summary.max.toFixed(1) : "–"} l="Biggest" />
        <Stat v={summary.trips} l="Trips" />
      </div>
      {excludedUnknown > 0 && (
        <div className="wx-note">{excludedUnknown} catches hidden: no value recorded for an active filter</div>
      )}

      {/* Breakdown */}
      {summary.count > 0 ? (
        <>
          <div className="wx-seg">
            <button className={breakdown === "lure" ? "on" : ""} onClick={() => setBreakdown("lure")}>
              Lures
            </button>
            <button className={breakdown === "tech" ? "on" : ""} onClick={() => setBreakdown("tech")}>
              Techniques
            </button>
          </div>
          <div className="wx-bars">
            {bars.map(([name, count]) => {
              const share = Math.round((count / summary.count) * 100);
              const on = activeFilter?.value === name;
              return (
                <button
                  key={name}
                  className={`wx-bar ${on ? "on" : ""}`}
                  onClick={() => setActiveFilter(on ? null : { type: breakdown, value: name })}
                >
                  <span className="wx-bar-name">{name}</span>
                  <span className="wx-bar-track">
                    <span className="wx-bar-fill" style={{ width: `${share}%` }} />
                  </span>
                  <span className="wx-bar-n">
                    {count} · {share}%
                  </span>
                </button>
              );
            })}
          </div>
          <div className="wx-foot">
            Share of catches you logged in these conditions, not a measure of what works best.
          </div>
        </>
      ) : (
        <div className="wx-empty">No catches match these conditions.</div>
      )}

      {wf.isActive && (
        <button className="wx-reset" onClick={wf.reset}>
          Clear conditions
        </button>
      )}

      <style>{WX_CSS}</style>
    </div>
  );
}

const Stat = ({ v, l }: { v: number | string; l: string }) => (
  <div className="wx-stat">
    <span className="wx-stat-v">{v}</span>
    <span className="wx-stat-l">{l}</span>
  </div>
);

/** Two overlaid native range inputs: touch-friendly, keyboard accessible. */
function DualRange({
  min,
  max,
  step,
  value,
  label,
  onChange,
}: {
  min: number;
  max: number;
  step: number;
  value: [number, number];
  label: string;
  onChange: (v: [number, number]) => void;
}) {
  const span = max - min || 1;
  const lo = ((value[0] - min) / span) * 100;
  const hi = ((value[1] - min) / span) * 100;
  return (
    <div className="wx-dual">
      <div className="wx-dual-track" />
      <div className="wx-dual-fill" style={{ left: `${lo}%`, width: `${hi - lo}%` }} />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value[0]}
        aria-label={`${label} minimum`}
        onChange={(e) => onChange([Math.min(Number(e.target.value), value[1]), value[1]])}
      />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value[1]}
        aria-label={`${label} maximum`}
        onChange={(e) => onChange([value[0], Math.max(Number(e.target.value), value[0])])}
      />
    </div>
  );
}

const WX_CSS = `
.wx { display: flex; flex-direction: column; gap: 14px; width: 100%; }
.wx-scope { font-size: 0.78rem; color: rgba(255,255,255,0.5); text-align: center; }
.wx-row { display: flex; gap: 8px; }
.wx-select { flex: 1; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: #fff; padding: 10px 12px; border-radius: 10px; font-size: 0.9rem; }
.wx-select.on { border-color: rgba(99,179,237,0.7); }
.wx-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.wx-chip { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: rgba(255,255,255,0.75); padding: 8px 14px; min-height: 36px; border-radius: 18px; font-size: 0.85rem; cursor: pointer; }
.wx-chip.on { background: rgba(74,144,226,0.25); border-color: rgba(99,179,237,0.8); color: #fff; }
.wx-chip-n { opacity: 0.55; margin-left: 4px; font-size: 0.75rem; }
.wx-ranges { display: flex; flex-direction: column; gap: 12px; }
.wx-range-head { display: flex; justify-content: space-between; font-size: 0.8rem; color: rgba(255,255,255,0.6); margin-bottom: 2px; }
.wx-range.on .wx-range-head { color: #fff; }
.wx-range-val { font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; gap: 6px; }
.wx-x { background: rgba(255,255,255,0.12); border: none; color: #fff; width: 22px; height: 22px; border-radius: 11px; cursor: pointer; line-height: 1; }
.wx-dual { position: relative; height: 32px; }
.wx-dual-track, .wx-dual-fill { position: absolute; top: 14px; height: 4px; border-radius: 2px; }
.wx-dual-track { left: 0; right: 0; background: rgba(255,255,255,0.12); }
.wx-dual-fill { background: #4A90E2; }
.wx-range:not(.on) .wx-dual-fill { background: rgba(255,255,255,0.3); }
.wx-dual input[type=range] { position: absolute; left: 0; width: 100%; top: 0; height: 32px; margin: 0; background: none; pointer-events: none; -webkit-appearance: none; appearance: none; }
.wx-dual input[type=range]::-webkit-slider-runnable-track { background: none; }
.wx-dual input[type=range]::-webkit-slider-thumb { pointer-events: auto; -webkit-appearance: none; width: 26px; height: 26px; border-radius: 50%; background: #fff; border: 2px solid #4A90E2; box-shadow: 0 1px 4px rgba(0,0,0,0.5); cursor: pointer; }
.wx-dual input[type=range]::-moz-range-thumb { pointer-events: auto; width: 24px; height: 24px; border-radius: 50%; background: #fff; border: 2px solid #4A90E2; cursor: pointer; }
.wx-summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; padding: 12px 0; border-top: 1px solid rgba(255,255,255,0.08); border-bottom: 1px solid rgba(255,255,255,0.08); }
.wx-stat { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.wx-stat-v { font-size: 1.3rem; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums; }
.wx-stat-l { font-size: 0.68rem; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 0.04em; }
.wx-note { font-size: 0.75rem; color: rgba(251,191,36,0.85); text-align: center; }
.wx-seg { display: flex; background: rgba(255,255,255,0.06); border-radius: 10px; padding: 3px; align-self: center; }
.wx-seg button { background: none; border: none; color: rgba(255,255,255,0.6); padding: 7px 16px; border-radius: 8px; font-size: 0.85rem; cursor: pointer; }
.wx-seg button.on { background: rgba(255,255,255,0.14); color: #fff; }
.wx-bars { display: flex; flex-direction: column; gap: 6px; }
.wx-bar { display: grid; grid-template-columns: minmax(0, 7.5rem) 1fr auto; align-items: center; gap: 10px; background: none; border: none; padding: 6px 0; color: inherit; font: inherit; cursor: pointer; text-align: left; }
.wx-bar-name { font-size: 0.82rem; color: rgba(255,255,255,0.85); text-transform: capitalize; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wx-bar-track { height: 10px; background: rgba(255,255,255,0.08); border-radius: 5px; overflow: hidden; }
.wx-bar-fill { display: block; height: 100%; background: linear-gradient(90deg, #4A90E2, #63B3ED); border-radius: 5px; min-width: 2px; }
.wx-bar.on .wx-bar-fill { background: linear-gradient(90deg, #FBBF24, #F59E0B); }
.wx-bar-n { font-size: 0.78rem; color: rgba(255,255,255,0.6); font-variant-numeric: tabular-nums; }
.wx-foot { font-size: 0.72rem; color: rgba(255,255,255,0.4); text-align: center; }
.wx-empty { font-size: 0.85rem; color: rgba(255,255,255,0.55); text-align: center; padding: 16px 8px; }
.wx-reset { align-self: center; background: transparent; border: 1px solid rgba(255,255,255,0.2); color: rgba(255,255,255,0.6); padding: 8px 20px; border-radius: 20px; font-size: 0.85rem; cursor: pointer; }
`;
