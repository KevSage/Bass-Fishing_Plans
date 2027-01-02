// src/features/insights/SimilarDays.tsx
//
// Similar days (Pro) and the one-day check (Dec 31 2026, ChatGPT recap boards 09–16, 20).
// Matches past catches on this lake by season and the sky recorded at catch time; counts and
// rows only, no rankings or suggestions beyond the qualifying finding. Below the pattern
// thresholds it shows raw catches. Other lakes appear only when the angler asks, grouped by lake.

import { lbOz } from "@/lib/weight";
import { useMemo, useState } from "react";
import type { CatchEntry } from "@/components/CatchLog";
import type { Ctx, SimilarQuery } from "./ctx";
import { ProNote, ShareBars, SubHead, dateOf, lureId, photoOf } from "./parts";
import { LureImage } from "@/features/lures/LureImage";
import { LureSheet } from "@/features/lures/LureSheet";
import { Overlay } from "@/design/Overlay";
import { FishSheetFrame } from "@/features/fish/FishSheets";
import { lureDisplayName } from "@/data/lures";
import { localDateKey } from "@/lib/catch-dates";
import { MIN_GROUP, MIN_GROUP_OUTINGS, MIN_VIEW, MIN_VIEW_OUTINGS, groups, shares, weightOf } from "@/lib/insights/engine";
import { SEASON_NAMES } from "@/lib/insights/journey";
import { busiestOuting, otherLakes, similarDays, withoutOutings } from "@/lib/insights/similar";
import { clockText } from "@/lib/insights/trips";
import { CalendarCheck, Camera, Chevron } from "@/design/icons";

const SKIES = ["Cloudy", "Clear", "Rain", "Storms", "Fog / Haze", "Snow"];
const dayLong = (k: string) => dateOf(k).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const dayShort = (k: string) => dateOf(k).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const skyText = (s: SimilarQuery["sky"]) => (s === "any" ? "Any sky" : s && s.length ? s.join(" or ") : "Sky not set");
const AIR = [null, [30, 49], [50, 59], [60, 69], [70, 79], [80, 100]] as ([number, number] | null)[];
const WIND = [null, [0, 4], [5, 9], [10, 14], [15, 40]] as ([number, number] | null)[];
const band = (b: [number, number] | null | undefined, u: string) => (b ? `${b[0]}–${b[1]} ${u}` : "Any");

/** Whether one good trip is behind a pattern: "3 of those 31 came on Mar 1.", with View and Exclude.
 *  With a trip already excluded it shows the Undo bar, unless the page has its own (`banner`). */
export function OneDayCheck({ ctx, group, banner }: { ctx: Ctx; group: CatchEntry[]; banner?: boolean }) {
  if (ctx.excluded && !banner) {
    return (
      <div className="c2-oneday is-off">
        <div className="c2-row-between"><strong>{ctx.excluded.label} excluded</strong><button onClick={ctx.restore}>Undo</button></div>
        <span>Set aside for this view only. Journal still has every catch.</span>
      </div>
    );
  }
  const b = busiestOuting(group, ctx.outingOf);
  if (!b) return null;
  const trip = ctx.tripOf(b.catches[0]);
  const day = dayShort(localDateKey(b.catches[0].caughtAt));
  const sameDay = trip && trip.start_local ? ` (${clockText(trip.start_local)})` : "";
  return (
    <div className="c2-ov__card c2-pt__fact">
      <div className="c2-pt__facthead"><CalendarCheck />One-day check</div>
      <strong>{b.count === b.of ? `All ${b.of} came on ${day}${sameDay}.` : `${b.count} of those ${b.of} came on ${day}${sameDay}.`}</strong>
      <p>{b.ties ? `${b.ties === 1 ? "Another trip" : `${b.ties} other trips`} matched it.` : b.count === b.of ? "One trip is behind all of them." : "That was the most from any one trip."}</p>
      {(trip || b.count < b.of || ctx.excluded) && (
        <div className="c2-pt__acts is-ruled">
          {trip ? <button onClick={() => ctx.push({ kind: "trip", id: trip.id })}>View trip <Chevron size={15} /></button> : <span />}
          {ctx.excluded ? <button onClick={ctx.restore}>Restore {ctx.excluded.label.replace(/ trip$/, "")}</button>
            : b.count < b.of && <button onClick={() => ctx.exclude(b.key, `${day} trip`)}>Exclude this trip</button>}
        </div>
      )}
    </div>
  );
}

function CatchList({ ctx, catches }: { ctx: Ctx; catches: CatchEntry[] }) {
  const days = useMemo(() => {
    const m = new Map<string, CatchEntry[]>();
    for (const e of [...catches].sort((a, b) => b.caughtAt.localeCompare(a.caughtAt))) { const k = localDateKey(e.caughtAt); m.set(k, [...(m.get(k) || []), e]); }
    return [...m.entries()];
  }, [catches]);
  return (
    <>
      {days.map(([k, es]) => (
        <section key={k}>
          <div className="c2-row-between c2-sim__day"><strong>{dayLong(k)}</strong><span>{es.length} fish</span></div>
          {es.map((e) => (
            <button key={e.id} className="c2-trips__catch" onClick={() => ctx.openCatch(e)}>
              <span className="c2-trips__cthumb">{photoOf(e) ? <img src={photoOf(e)!} alt="" loading="lazy" /> : <Camera size={20} />}</span>
              <span className="c2-trips__text"><strong>{e.lure ? lureDisplayName(e.lure) : "No lure logged"}</strong></span>
              <span className="c2-trips__fish">{weightOf(e) != null ? lbOz(weightOf(e)!) : "No weight"}</span>
              <Chevron size={18} color="var(--muted)" />
            </button>
          ))}
        </section>
      ))}
    </>
  );
}

export function SimilarDaysPage({ ctx, query, onQuery }: { ctx: Ctx; query: SimilarQuery; onQuery: (q: SimilarQuery) => void }) {
  const [refine, setRefine] = useState(false);
  const [list, setList] = useState(false);
  const [others, setOthers] = useState(false);
  const [lure, setLure] = useState<string | null>(null);
  const back = query.from === "plan" ? "Plan" : query.from === "explore" ? "Explore" : "Insights";
  const pool = useMemo(() => withoutOutings(ctx.entries, ctx.excluded ? new Set([ctx.excluded.key]) : new Set(), ctx.outingOf), [ctx.entries, ctx.excluded, ctx.outingOf]);
  const r = useMemo(() => similarDays(pool, query, ctx.outingOf), [pool, query, ctx.outingOf]);
  const head = <SubHead back={back} onBack={ctx.back} kicker={`${query.lakeName || "Choose a lake"} · Pro`} title={list ? `${r.matches.length} catches` : "Similar days"} />;

  if (!ctx.isPro) {
    return (
      <>
        {head}
        <ProNote title="Similar days · Pro" body="Revisit your catches in conditions like these: compare past catches here by season and sky. Your trip history stays free." onUpgrade={ctx.upgrade} />
      </>
    );
  }

  const queryLine = (
    <div className="c2-row-between c2-sim__query">
      <span><strong>{query.label}</strong><span>{query.season} · {skyText(query.sky)}</span></span>
      <button onClick={() => setRefine(true)}>Refine</button>
    </div>
  );
  const refineSheet = refine && <RefineSheet ctx={ctx} query={query} onApply={(q) => { onQuery(q); setRefine(false); }} onClose={() => setRefine(false)} />;

  // Sky unknown: ask, or Any sky
  if (query.sky == null) {
    return (
      <>
        {head}{queryLine}
        <p className="c2-fsheet__meta">Which sky? Similar days matches the sky recorded when each fish was caught.</p>
        <div className="c2-lib__chips">
          {SKIES.map((s) => <button key={s} className="c2-lib__chip" onClick={() => onQuery({ ...query, sky: [s] })}>{s}</button>)}
          <button className="c2-lib__chip" onClick={() => onQuery({ ...query, sky: "any" })}>Any sky</button>
        </div>
        {refineSheet}
      </>
    );
  }

  if (list) {
    return (
      <>
        <SubHead back="Similar days" onBack={() => setList(false)} kicker={`${query.lakeName} · ${r.outings} ${r.outings === 1 ? "trip" : "trips"}`} title={`${r.matches.length} ${r.matches.length === 1 ? "catch" : "catches"}`} />
        <CatchList ctx={ctx} catches={r.matches} />
      </>
    );
  }

  // No history on this lake (board 14)
  if (r.lakeCatches.length === 0) {
    const og = others ? otherLakes(pool, query, ctx.outingOf) : [];
    return (
      <>
        {head}{queryLine}
        <h2 className="c2-ins__headline" style={{ marginTop: 16 }}>No catches logged at {query.lakeName || "this lake"}</h2>
        {query.from === "plan" && <p className="c2-fsheet__meta">Your plan still uses the forecast for this lake.</p>}
        {!others ? (
          ctx.entries.length ? (
            <div className="c2-detail__plan">
              <div className="c2-detail__planlabel">Other lakes only</div>
              <p><strong>Same season and sky.</strong> Browse your {query.season.split(" ")[0].toLowerCase()} catches with {skyText(query.sky).toLowerCase()} elsewhere. Results stay grouped by lake.</p>
              <button className="c2-btn c2-ins__secondary" style={{ marginTop: 10 }} onClick={() => setOthers(true)}>Browse other lakes</button>
            </div>
          ) : <p className="c2-fsheet__meta">Log a catch to start your history. Similar days needs catches to compare.</p>
        ) : og.length === 0 ? <p className="c2-fsheet__meta">No catches on other lakes match either.</p> : (
          <>
            <div className="c2-lib__eyebrow">Other lakes</div>
            {og.map((g) => (
              <button key={g.key} className="c2-fsheet__row" onClick={() => onQuery({ ...query, lake: g.key, lakeName: g.name })}>
                <span className="c2-fsheet__rowtext"><strong>{g.name}</strong><span>{g.result.matches.length} fish on {g.result.outings} {g.result.outings === 1 ? "trip" : "trips"}</span></span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
          </>
        )}
        <button className="c2-btn c2-ins__primary" onClick={ctx.back}>Back to {back.toLowerCase()}</button>
        {refineSheet}
      </>
    );
  }

  if (r.matches.length === 0) {
    return (
      <>
        {head}{queryLine}
        <h2 className="c2-ins__headline" style={{ marginTop: 16 }}>No catches match these filters</h2>
        <p className="c2-fsheet__meta">{r.lakeCatches.length} catches at {query.lakeName}, {r.inSeason.length} in {query.season}{r.missingSky ? `, ${r.missingSky} without a sky recorded` : ""}.</p>
        <button className="c2-btn c2-ins__secondary" onClick={() => setRefine(true)}>Refine match</button>
        {refineSheet}
      </>
    );
  }

  const enough = r.matches.length >= MIN_VIEW && r.outings >= MIN_VIEW_OUTINGS;
  const lures = shares(r.matches, "lure");
  const topGroup = groups(r.matches, "lure", "day").sort((a, b) => b.count - a.count)[0];
  const topOutings = topGroup ? new Set(topGroup.catches.map(ctx.outingOf)).size : 0;
  const qualifies = enough && topGroup && topGroup.count >= MIN_GROUP && topOutings >= MIN_GROUP_OUTINGS;

  if (!enough) {
    return (
      <>
        {head}{queryLine}
        <h2 className="c2-ins__headline" style={{ marginTop: 16 }}>{r.matches.length} {r.matches.length === 1 ? "catch" : "catches"} on {r.outings} {r.outings === 1 ? "trip" : "trips"}</h2>
        <p className="c2-fsheet__meta">Log more trips here to see your patterns.</p>
        <CatchList ctx={ctx} catches={r.matches} />
        <button className="c2-btn c2-ins__secondary" onClick={() => setRefine(true)}>Refine match</button>
        <p className="c2-fsheet__meta">Patterns start at {MIN_VIEW} matching catches across at least {MIN_VIEW_OUTINGS} trips.</p>
        {ctx.excluded && <OneDayCheck ctx={ctx} group={[]} />}
        {refineSheet}
      </>
    );
  }

  return (
    <>
      {head}{queryLine}
      <h2 className="c2-ins__headline" style={{ marginTop: 16 }}>
        {qualifies ? `${topGroup!.count} of ${r.matches.length} fish were logged on ${/^[aeiou]/i.test(topGroup!.label) ? "an" : "a"} ${topGroup!.label.toLowerCase()} across ${topOutings} trips.` : `${r.matches.length} fish on ${r.outings} trips`}
      </h2>
      {qualifies ? <OneDayCheck ctx={ctx} group={topGroup!.catches} /> : ctx.excluded && <OneDayCheck ctx={ctx} group={[]} />}
      <ShareBars lures rows={lures.slice(0, 4).map((g) => ({ key: g.key, label: g.label, count: g.count, share: g.share, lure: g.key }))} />
      <p className="c2-ins__caveat">Counts show what you logged. Time spent on each lure is unknown.</p>
      {qualifies && <button className="c2-btn c2-ins__primary" onClick={() => setLure(topGroup!.key)}>Open {topGroup!.label.toLowerCase()} setup</button>}
      <button className="c2-fsheet__row" onClick={() => setList(true)}>
        <span className="c2-fsheet__rowtext"><strong>{r.matches.length} matching catches</strong></span><span className="c2-fsheet__value">{r.outings} trips</span><Chevron size={18} color="var(--muted)" />
      </button>
      {lure && <Overlay><LureSheet lureId={lureId(lure)} onClose={() => setLure(null)} backLabel="Similar days" /></Overlay>}
      {refineSheet}
    </>
  );
}

function RefineSheet({ ctx, query, onApply, onClose }: { ctx: Ctx; query: SimilarQuery; onApply: (q: SimilarQuery) => void; onClose: () => void }) {
  const [d, setD] = useState<SimilarQuery>(query);
  const [pick, setPick] = useState<null | "lake" | "season" | "air" | "wind">(null);
  const r = similarDays(ctx.entries, d, ctx.outingOf);
  const lakes = useMemo(() => {
    const m = new Map<string, { key: string; name: string; n: number }>();
    for (const e of ctx.entries) { const k = (e.lakeKey || e.lakeName || "").trim().toLowerCase(); if (!k) continue; const o = m.get(k) || { key: k, name: e.lakeName, n: 0 }; o.n++; m.set(k, o); }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [ctx.entries]);
  const toggleSky = (s: string) => {
    const cur = Array.isArray(d.sky) ? d.sky : [];
    const next = cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s];
    setD({ ...d, sky: next.length ? next : "any" });
  };
  const skies = SKIES.filter((s) => r.skyCounts[s] || (Array.isArray(d.sky) && d.sky.includes(s)));
  const parts = [`${r.inSeason.length} in season`];
  if (Array.isArray(d.sky)) parts.push(`Of those, ${Object.entries(r.skyCounts).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(", ")}${r.missingSky ? ` and ${r.missingSky} with no sky recorded` : ""}`);
  return (
    <FishSheetFrame title="Refine" onClose={onClose} tall>
      <p className="c2-fsheet__meta">{d.label}</p>
      <div className="c2-fsheet__rows">
        <button className="c2-fsheet__row" onClick={() => setPick("lake")}><span className="c2-fsheet__rowtext"><strong>Lake</strong></span><span className="c2-fsheet__value">{d.lakeName || "Choose"}</span><Chevron size={18} color="var(--muted)" /></button>
        <button className="c2-fsheet__row" onClick={() => setPick("season")}><span className="c2-fsheet__rowtext"><strong>Season</strong></span><span className="c2-fsheet__value">{d.season}</span><Chevron size={18} color="var(--muted)" /></button>
      </div>
      <div className="c2-lib__eyebrow">Sky at catch time</div>
      <div className="c2-lib__chips">
        {(skies.length ? skies : SKIES.slice(0, 3)).map((s) => <button key={s} className={`c2-lib__chip${Array.isArray(d.sky) && d.sky.includes(s) ? " is-on" : ""}`} onClick={() => toggleSky(s)}>{s}</button>)}
        <button className={`c2-lib__chip${d.sky === "any" ? " is-on" : ""}`} onClick={() => setD({ ...d, sky: "any" })}>Any sky</button>
      </div>
      <div className="c2-fsheet__rows">
        <button className="c2-fsheet__row" onClick={() => setPick("air")}><span className="c2-fsheet__rowtext"><strong>Air temperature</strong></span><span className="c2-fsheet__value">{band(d.air, "°F")}</span><Chevron size={18} color="var(--muted)" /></button>
        <button className="c2-fsheet__row" onClick={() => setPick("wind")}><span className="c2-fsheet__rowtext"><strong>Wind speed</strong></span><span className="c2-fsheet__value">{band(d.wind, "mph")}</span><Chevron size={18} color="var(--muted)" /></button>
      </div>
      <div className="c2-detail__plan">
        <div className="c2-detail__planlabel">{r.matches.length} of {r.lakeCatches.length} catches</div>
        <p>{parts.join(". ")}.{d.air && r.missingAir ? ` ${r.missingAir} without an air temperature.` : ""}{d.wind && r.missingWind ? ` ${r.missingWind} without wind.` : ""}</p>
      </div>
      {r.matches.length > 0 && <p className="c2-fsheet__meta">Of the {r.matches.length} matches, {r.historical} use historical weather{r.manual ? ` and ${r.manual} use weather entered by you` : ""}.</p>}
      <button className="c2-btn c2-ins__primary" disabled={!d.lakeName} onClick={() => onApply(d)}>Show {r.matches.length} {r.matches.length === 1 ? "catch" : "catches"} · {r.outings} {r.outings === 1 ? "trip" : "trips"}</button>
      {pick && (
        <div className="c2-sheet-backdrop" role="dialog" aria-label="Choose" onClick={() => setPick(null)} style={{ zIndex: 3200 }}>
          <div className="c2-sheet c2-ins__picker" onClick={(e) => e.stopPropagation()}>
            <div className="c2-lib__sheethandle" aria-hidden />
            {pick === "lake" && lakes.map((l) => <button key={l.key} className={`c2-ins__pick${d.lake === l.key ? " is-on" : ""}`} onClick={() => { setD({ ...d, lake: l.key, lakeName: l.name }); setPick(null); }}><span>{l.name}</span><small>{l.n} catches</small></button>)}
            {pick === "season" && SEASON_NAMES.map((n) => <button key={n} className={`c2-ins__pick${d.season === n ? " is-on" : ""}`} onClick={() => { setD({ ...d, season: n }); setPick(null); }}><span>{n}</span></button>)}
            {pick === "air" && AIR.map((b, i) => <button key={i} className="c2-ins__pick" onClick={() => { setD({ ...d, air: b }); setPick(null); }}><span>{band(b, "°F")}</span></button>)}
            {pick === "wind" && WIND.map((b, i) => <button key={i} className="c2-ins__pick" onClick={() => { setD({ ...d, wind: b }); setPick(null); }}><span>{band(b, "mph")}</span></button>)}
          </div>
        </div>
      )}
    </FishSheetFrame>
  );
}
