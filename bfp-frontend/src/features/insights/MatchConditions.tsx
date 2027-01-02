// src/features/insights/MatchConditions.tsx
//
// Match conditions (Pro; Dec 31 2026, ChatGPT stats boards 16–18, 25), replacing the old Weather
// explorer. Filters start inactive even though the sliders show the full extent; moving one turns
// it on. AND across fields, OR within sky, inclusive ranges. A draft shows a live count and is
// committed with Show; Back from the filters discards the draft. Missing values exclude a catch only
// for an active field, with per-field counts and the unique total (never a sum of overlapping sets).
// Water temperature on a catch is only ever measured (a USGS gauge); there are no estimates.

import { lbOz } from "@/lib/weight";
import { useMemo, useState } from "react";
import type { Ctx } from "./ctx";
import { CatchWall, ProNote, ShareBars, Strip, SubHead, photoOf, shortDate } from "./parts";
import { OneDayCheck } from "./SimilarDays";
import {
  NO_CONDITIONS, RANGE_FIELDS, extent, isActive, matchConditions, shares, skyOf, techniqueCounts, totals, weightOf,
  type Conditions, type RangeField,
} from "@/lib/insights/engine";
import { lureDisplayName } from "@/data/lures";
import { Camera, Chevron } from "@/design/icons";

const fmt = (v: number, d: number) => v.toFixed(d);

function DualRange({ min, max, step, value, onChange, label }: {
  min: number; max: number; step: number; value: [number, number]; onChange: (v: [number, number]) => void; label: string;
}) {
  const span = max - min || 1;
  const a = ((value[0] - min) / span) * 100, b = ((value[1] - min) / span) * 100;
  return (
    <div className="c2-ins__range" style={{ ["--a" as any]: `${a}%`, ["--b" as any]: `${b}%` }}>
      <span className="c2-ins__rangetrack" aria-hidden />
      <input type="range" min={min} max={max} step={step} value={value[0]} aria-label={`${label} minimum`}
        onChange={(e) => onChange([Math.min(Number(e.target.value), value[1]), value[1]])} />
      <input type="range" min={min} max={max} step={step} value={value[1]} aria-label={`${label} maximum`}
        onChange={(e) => onChange([value[0], Math.max(Number(e.target.value), value[0])])} />
    </div>
  );
}

export function MatchConditions({ ctx, cond, setCond }: { ctx: Ctx; cond: Conditions; setCond: (c: Conditions) => void }) {
  const [editing, setEditing] = useState(!isActive(cond));
  const [draft, setDraft] = useState<Conditions>(cond);
  const [tab, setTab] = useState<"lures" | "techniques">("lures");
  const scoped = ctx.analysis;   // the one-day check can set an outing aside

  const ext = useMemo(() => Object.fromEntries(RANGE_FIELDS.map((f) => [f.key, extent(scoped, f.key)])) as Record<RangeField, [number, number] | null>, [scoped]);
  const skies = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of scoped) { const s = skyOf(e.skyCondition); if (s) m.set(s, (m.get(s) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [scoped]);
  const withWeather = scoped.filter((e) => e.temp != null || e.windSpeed != null || e.pressure != null || e.skyCondition).length;
  const measured = scoped.filter((e) => e.waterTemp != null).length;
  const live = matchConditions(scoped, draft);
  const res = matchConditions(scoped, cond);

  if (!ctx.isPro) {
    return (
      <>
        <SubHead back="Patterns" onBack={ctx.back} kicker="Patterns · Pro" title="Match conditions" scope={ctx.scopeBar} />
        <ProNote title="Match conditions is Pro" body="Pick the sky, air and water temperature, pressure and wind, and see which of your catches came in those conditions." onUpgrade={ctx.upgrade} />
      </>
    );
  }

  const summary = (c: Conditions) => [
    ...(c.sky.length ? [c.sky.join(" or ")] : []),
    ...RANGE_FIELDS.filter((f) => c.ranges[f.key]).map((f) => `${f.key === "water" ? "Water " : f.key === "air" ? "Air " : ""}${fmt(c.ranges[f.key]![0], f.digits)}–${fmt(c.ranges[f.key]![1], f.digits)}${f.unit === "°F" ? "°F" : ` ${f.unit}`}`),
  ];
  const missingLine = (r: ReturnType<typeof matchConditions>) => {
    const parts = Object.entries(r.missing).map(([k, n]) => `${n} missing ${k === "sky" ? "sky" : RANGE_FIELDS.find((f) => f.key === k)!.label.toLowerCase()}`);
    return parts.length ? `${parts.join(" · ")}${parts.length > 1 ? ` · ${r.excluded} catches excluded in all` : ""}` : null;
  };

  if (editing) {
    return (
      <>
        <SubHead back="Patterns" onBack={() => (isActive(cond) ? setEditing(false) : ctx.back())} kicker="Patterns · Pro" title="Match conditions" scope={ctx.scopeBar} />
        <p className="c2-ins__meta" style={{ marginTop: 10 }}>
          {withWeather} of {scoped.length} catches have weather · water: {measured} measured, {scoped.length - measured} without a reading
        </p>
        {skies.length > 0 && (
          <>
            <div className="c2-lib__eyebrow">Sky</div>
            <div className="c2-lib__chips">
              {skies.map(([s, n]) => {
                const on = draft.sky.includes(s);
                return <button key={s} className={`c2-lib__chip${on ? " is-on" : ""}`} aria-pressed={on}
                  onClick={() => setDraft({ ...draft, sky: on ? draft.sky.filter((x) => x !== s) : [...draft.sky, s] })}>{s} {n}</button>;
              })}
            </div>
          </>
        )}
        {RANGE_FIELDS.map((f) => {
          const e = ext[f.key];
          if (!e) return null;
          const v = draft.ranges[f.key] ?? e;
          const on = !!draft.ranges[f.key];
          return (
            <div key={f.key} className={`c2-ins__field${on ? " is-on" : ""}`}>
              <div className="c2-row-between">
                <span>{f.label}</span>
                <span className="c2-ins__fieldval">{fmt(v[0], f.digits)}–{fmt(v[1], f.digits)} {f.unit}
                  {on && <button onClick={() => { const r = { ...draft.ranges }; delete r[f.key]; setDraft({ ...draft, ranges: r }); }} aria-label={`Clear ${f.label}`}>×</button>}</span>
              </div>
              {e[0] === e[1] ? <p className="c2-ins__meta">Only one value recorded.</p> : (
                <DualRange label={f.label} min={e[0]} max={e[1]} step={f.step} value={v}
                  onChange={(nv) => setDraft({ ...draft, ranges: { ...draft.ranges, [f.key]: nv } })} />
              )}
            </div>
          );
        })}
        {missingLine(live) && <p className="c2-ins__meta">{missingLine(live)}</p>}
        <div className="c2-ins__matchbar">
          <button className="c2-btn c2-ins__secondary" onClick={() => setDraft(NO_CONDITIONS)} disabled={!isActive(draft)}>Reset</button>
          <button className="c2-btn c2-ins__primary" disabled={!isActive(draft) || live.matches.length === 0}
            onClick={() => { setCond(draft); setEditing(false); window.scrollTo(0, 0); }}>
            {!isActive(draft) ? "Choose a condition" : live.matches.length === 0 ? "No matches" : `Show ${live.matches.length} ${live.matches.length === 1 ? "catch" : "catches"}`}
          </button>
        </div>
      </>
    );
  }

  const m = res.matches;
  const t = totals(m);
  const biggest = Math.max(0, ...m.map((e) => weightOf(e) ?? 0));
  const lureRows = shares(m, "lure").slice(0, 6);
  const techRows = techniqueCounts(m);
  const techTotal = techRows.reduce((s, r) => s + r.count, 0);
  const topLure = lureRows[0];
  const topOutings = topLure ? new Set(topLure.catches.map(ctx.outingOf)).size : 0;
  const findingOk = !!topLure && m.length >= 10 && t.outings >= 3 && topLure.count >= 5 && topOutings >= 3;
  return (
    <>
      <SubHead back="Patterns" onBack={ctx.back} kicker="Match conditions" title={`${m.length} ${m.length === 1 ? "match" : "matches"}`} scope={ctx.scopeBar} />
      <div className="c2-ins__condrow">
        <span>{summary(cond).join(" · ")}</span>
        <button onClick={() => { setDraft(cond); setEditing(true); }}>Edit filters</button>
      </div>
      {res.excluded > 0 && <p className="c2-ins__meta">{res.excluded} excluded for missing values</p>}
      {m.length === 0 ? (
        <div className="c2-lib__empty"><h2>No catches match</h2><p>Widen a range or remove a condition.</p>
          <button className="c2-btn c2-ins__secondary" onClick={() => { setDraft(cond); setEditing(true); }}>Edit filters</button>
          <button className="c2-btn c2-ins__secondary" onClick={() => { setCond(NO_CONDITIONS); setDraft(NO_CONDITIONS); setEditing(true); }}>Reset</button></div>
      ) : (
        <>
          <Strip items={[
            { value: String(t.fish), label: "Fish" },
            { value: t.avgLb != null ? lbOz(t.avgLb) : "–", label: "Average" },
            { value: biggest ? lbOz(biggest) : "–", label: "Biggest" },
            { value: String(t.outings), label: t.unit === "trip" ? "Trips" : "Days" },
          ]} />
          <p className="c2-ins__meta">{t.weighed} of {t.fish} fish weighed</p>
          {findingOk && <h2 className="c2-ins__headline" style={{ fontSize: "var(--fs-title2)" }}>{topLure!.count} of {m.length} fish were logged on {/^[aeiou]/i.test(topLure!.label) ? "an" : "a"} {topLure!.label.toLowerCase()} across {topOutings} trips.</h2>}
          {findingOk ? <OneDayCheck ctx={ctx} group={topLure!.catches} /> : ctx.excluded && <OneDayCheck ctx={ctx} group={[]} />}
          <div className="c2-seg c2-ins__seg" role="tablist">
            <button role="tab" aria-selected={tab === "lures"} className={tab === "lures" ? "is-on" : ""} onClick={() => setTab("lures")}>Lures</button>
            <button role="tab" aria-selected={tab === "techniques"} className={tab === "techniques" ? "is-on" : ""} onClick={() => setTab("techniques")}>Techniques</button>
          </div>
          {tab === "lures"
            ? <ShareBars lures rows={lureRows.map((g) => ({ key: g.key, label: g.label, count: g.count, share: g.share, lure: g.key }))} />
            : <ShareBars rows={techRows.map((r) => ({ key: r.key, label: r.label, count: r.count, share: techTotal ? r.count / techTotal : 0 }))} />}
          <p className="c2-ins__caveat">Share of catches you logged in these conditions, not a measure of what works best.</p>
          <h2 className="c2-detail__h2" style={{ marginTop: 18 }}>Matching catches</h2>
          <div className="c2-ins__matchlist">
            {[...m].sort((a, b) => (weightOf(b) ?? 0) - (weightOf(a) ?? 0)).slice(0, 5).map((e) => (
              <button key={e.id} className="c2-ins__matchrow" onClick={() => ctx.openCatch(e)}>
                <span className="c2-ins__matchthumb">{photoOf(e) ? <img src={photoOf(e)!} alt="" /> : <Camera size={22} />}</span>
                <span className="c2-ins__matchtext">
                  <strong>{weightOf(e) != null ? `${lbOz(weightOf(e)!)} · ` : ""}{shortDate(e)}</strong>
                  <span>{e.lure ? lureDisplayName(e.lure) : "No lure logged"}</span>
                  <span>{[e.waterTemp != null ? `${Math.round(e.waterTemp)}°F water` : e.temp != null ? `${Math.round(e.temp)}°F air` : null,
                    e.windSpeed != null ? `${e.windDir ? `${e.windDir} ` : ""}${Math.round(e.windSpeed)} mph` : null].filter(Boolean).join(" · ")}</span>
                </span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
          </div>
          <CatchWall catches={m} title={`All ${m.length}`} onOpen={ctx.openCatch}
            onJournal={() => ctx.openJournal({ label: summary(cond).join(" · "), ids: m.map((e) => e.id) })} />
        </>
      )}
    </>
  );
}
