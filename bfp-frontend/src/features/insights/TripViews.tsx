// src/features/insights/TripViews.tsx
//
// Trips (Dec 31 2026, ChatGPT recap boards 01–04, 18). Free: Journal's trip list, the session recap
// (route segments, numbered catch pins, recorded time, distance, timed weather, plan opened), the
// grouped recap (pins only, never a route or hours), and Plan & catches (fish after the plan opened,
// sorted by primary, pivot, other or unknown: counts only, no verdict). Pro: comparisons across trips.

import { bestFive, inches } from "@/lib/bag";
import { useEffect, useMemo, useState } from "react";
import type { Ctx } from "./ctx";
import { ProNote, SectionHead, Strip, SubHead, dateOf, lureId } from "./parts";
import { LureImage } from "@/features/lures/LureImage";
import { lureDisplayName } from "@/data/lures";
import { routeMapUrl } from "@/lib/static-map";
import { inRange } from "@/lib/insights/engine";
import {
  catchClock, clockText, fetchPlanComparisons, fetchTrip, hm, type PlanClass, type PlanComparisons, type TripCatch, type TripDetail, type TripSummary,
} from "@/lib/insights/trips";
import { Camera, Chevron, ChevronDown, Plus } from "@/design/icons";

const longDay = (d: string) => dateOf(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const lb = (w: number) => `${Math.round(w * 10) / 10} lb`;
const MapIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" /><path d="M9 4v14M15 6v14" /></svg>
);
const tripLakeKey = (t: { lake_key: string | null; lake_name: string | null }) => (t.lake_key || t.lake_name || "").trim().toLowerCase();

// ---------------------------------------------------------------- Journal → Trips (01)

export function TripsView({ ctx, trips, error }: { ctx: Ctx; trips: TripSummary[] | null; error: boolean }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const list = useMemo(() => (trips || []).filter((t) => (!ctx.lake || tripLakeKey(t) === ctx.lake || (t.lake_name || "").trim().toLowerCase() === ctx.lakeName.trim().toLowerCase()) && inRange(t.date, ctx.range)), [trips, ctx.lake, ctx.range, ctx.lakeName]);
  const days = useMemo(() => {
    const m = new Map<string, TripSummary[]>();
    for (const t of list) m.set(t.date, [...(m.get(t.date) || []), t]);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [list]);
  if (!trips) return <p className="c2-fsheet__meta" style={{ marginTop: 16 }}>Loading your trips…</p>;
  if (error && !trips.length) return <p className="c2-fsheet__meta" style={{ marginTop: 16 }}>Couldn't load trips. Check your signal; your catches are still here.</p>;
  return (
    <>
      {days.length === 0 && <p className="c2-fsheet__meta" style={{ marginTop: 16 }}>No trips in this view.</p>}
      {days.map(([day, ts]) => {
        const fish = ts.reduce((a, t) => a + t.catch_count, 0);
        const weighed = ts.reduce((a, t) => a + (t.total_weight_lb || 0), 0);
        const open = !closed.has(day);
        return (
          <section key={day} className="c2-trips__day">
            <button className="c2-trips__dayhead" onClick={() => setClosed((c) => { const n = new Set(c); n.has(day) ? n.delete(day) : n.add(day); return n; })} aria-expanded={open}>
              <strong>{longDay(day)} {ts.length > 1 && <ChevronDown size={16} style={{ transform: open ? "rotate(180deg)" : undefined }} />}</strong>
              <span>{[ts.length > 1 ? `${ts.length} trips` : "1 trip", `${fish} fish`, weighed > 0 ? lb(weighed) : null].filter(Boolean).join(" · ")}</span>
            </button>
            {(open || ts.length === 1) && (
              <div className={ts.length > 1 ? "c2-trips__group" : ""}>
                {ts.map((t) => (
                  <button key={t.id} className="c2-trips__row" onClick={() => ctx.push({ kind: "trip", id: t.id })}>
                    <span className="c2-trips__thumb">{t.cover_photo_url ? <img src={t.cover_photo_url} alt="" loading="lazy" /> : <MapIcon />}</span>
                    <span className="c2-trips__text">
                      <strong>{t.lake_name || "Unnamed water"}</strong>
                      <span>{t.kind === "session" ? [clockText(t.start_local), hm(t.recorded_s)].filter(Boolean).join(" · ") : "Grouped from catches"}</span>
                    </span>
                    <span className="c2-trips__fish">{t.catch_count} fish</span>
                    <Chevron size={18} color="var(--muted)" />
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })}
      <button className="c2-btn c2-ins__secondary" style={{ marginTop: 16 }} onClick={ctx.logCatch}><Plus size={18} /> Log a catch</button>
    </>
  );
}

// ---------------------------------------------------------------- recaps (02, 04)

function useTripDetail(id: string) {
  const [state, setState] = useState<{ trip: TripDetail | null; status: "loading" | "ok" | "missing" | "error" }>({ trip: null, status: "loading" });
  useEffect(() => {
    let live = true;
    fetchTrip(id).then((t) => live && setState({ trip: t, status: t ? "ok" : "missing" })).catch(() => live && setState({ trip: null, status: "error" }));
    return () => { live = false; };
  }, [id]);
  return state;
}

function numbered(trip: TripDetail): (TripCatch & { n: number })[] {
  return [...trip.catches].sort((a, b) => `${a.date}T${a.time || "12:00"}`.localeCompare(`${b.date}T${b.time || "12:00"}`)).map((c, i) => ({ ...c, n: i + 1 }));
}

function CatchRows({ ctx, rows, tags }: { ctx: Ctx; rows: (TripCatch & { n: number })[]; tags?: Record<string, PlanClass> }) {
  const byId = useMemo(() => new Map(ctx.entries.map((e) => [e.id, e])), [ctx.entries]);
  return (
    <div className="c2-trips__catches">
      {rows.map((c) => {
        const e = byId.get(c.id);
        const tag = tags?.[c.id];
        return (
          <button key={c.id} className="c2-trips__catch" onClick={() => e && ctx.openCatch(e)} disabled={!e}>
            <span className="c2-trips__n">{c.n}</span>
            <span className="c2-trips__cthumb">{c.photo_url ? <img src={c.photo_url} alt="" loading="lazy" /> : <Camera size={20} />}</span>
            <span className="c2-trips__text"><strong>{c.lure ? lureDisplayName(c.lure) : "No lure logged"}</strong>
              <span>{[catchClock(c), tag && tag !== "before" ? ({ primary: "Primary", pivot: "Pivot", other: "Other lure", unknown: "Unknown lure", no_plan_snapshot: "Plan unavailable" } as Record<string, string>)[tag] : tag === "before" ? "Before the plan opened" : null].filter(Boolean).join(" · ")}</span></span>
            <span className="c2-trips__fish">{c.weight ? lb(c.weight) : "No weight"}</span>
            {e && <Chevron size={18} color="var(--muted)" />}
          </button>
        );
      })}
    </div>
  );
}

function RecapMap({ trip, rows }: { trip: TripDetail; rows: (TripCatch & { n: number })[] }) {
  const pins = rows.filter((c) => c.lat != null && c.lng != null).map((c) => ({ lat: c.lat!, lng: c.lng!, n: c.n }));
  const url = routeMapUrl({ segments: trip.segments, pins });
  if (!url) return <p className="c2-fsheet__meta">{trip.kind === "session" ? "No route was recorded for this trip." : "No saved catch locations."}</p>;
  return (
    <div className="c2-trips__map">
      <img src={url} alt={trip.segments.length ? "Your recorded route and catches" : "Where your catches were logged"} />
      <span>{trip.segments.length ? "GPS route" : "Catch pins"}</span>
    </div>
  );
}

export function TripRecap({ ctx, id }: { ctx: Ctx; id: string }) {
  const { trip, status } = useTripDetail(id);
  if (!trip) {
    return (
      <>
        <SubHead back="Journal" onBack={ctx.back} kicker="Trip" title="Trip recap" />
        <p className="c2-fsheet__meta" style={{ marginTop: 16 }}>{status === "loading" ? "Loading this trip…" : status === "missing" ? "This trip isn't on the server yet. Trips recorded on this phone appear after they sync." : "Couldn't load this trip. Check your signal."}</p>
      </>
    );
  }
  const rows = numbered(trip);
  const lake = trip.lake_name || "Unnamed water";
  const ws = rows.map((c) => c.weight || 0).filter((w) => w > 0);
  const biggest = ws.length ? Math.max(...ws) : null;
  if (trip.kind === "inferred") {
    return (
      <>
        <SubHead back="Journal" onBack={ctx.back} kicker={`${longDay(trip.date)} · Grouped from catches`} title={lake} />
        <RecapMap trip={trip} rows={rows} />
        <div className="c2-detail__plan">
          <div className="c2-detail__planlabel">{rows.length === 1 ? "One catch, one outing" : `${rows.length} catches, one outing`}</div>
          <p>These catches were logged on the same lake within six hours. Start a trip in Fish to record time and a route.</p>
        </div>
        <Strip items={[
          { value: String(rows.length), label: rows.length === 1 ? "Catch" : "Catches" },
          { value: bestFive(rows, "weight") ?? bestFive(rows, "length") ?? "No sizes", label: ws.length > 5 ? "Best five" : "Bag" },
          { value: biggest ? lb(biggest) : "–", label: "Biggest" },
        ]} />
        <CatchRows ctx={ctx} rows={rows} />
      </>
    );
  }
  const snap = trip.conditions[0];
  const window = [clockText(trip.start_local), trip.elapsed_s && trip.start_local ? clockText(addSeconds(trip.start_local, trip.elapsed_s)) : null].filter(Boolean).join("–");
  const open = trip.plan_opens[0];
  const after = trip.plan_use ? rows.filter((c) => trip.plan_use!.by_catch[c.id] && trip.plan_use!.by_catch[c.id] !== "before").length : 0;
  return (
    <>
      <SubHead back="Journal" onBack={ctx.back} kicker={`${longDay(trip.date)} · Fish mode`} title={lake} />
      <div className="c2-row-between c2-fsheet__meta" style={{ marginTop: 6 }}><span>{window}</span><span className="c2-trips__saved">✓ Saved</span></div>
      <RecapMap trip={trip} rows={rows} />
      <Strip items={[
        { value: hm(trip.recorded_s) || "–", label: "Active" },
        { value: trip.distance_m != null ? `${(trip.distance_m / 1609.34).toFixed(1)} mi` : "–", label: "Distance" },
        { value: String(rows.length), label: rows.length === 1 ? "Catch" : "Catches" },
      ]} />
      <p className="c2-fsheet__meta">{[trip.elapsed_s ? `${hm(trip.elapsed_s)} elapsed` : null, trip.pauses ? `${trip.pauses} ${trip.pauses === 1 ? "pause" : "pauses"}` : "No pauses"].filter(Boolean).join(" · ")}</p>
      {snap && (
        <>
          <h2 className="c2-detail__h2" style={{ marginTop: 16 }}>Conditions</h2>
          <div className="c2-row-between">
            <strong className="c2-trips__cond">{[snap.sky_condition ? cap(snap.sky_condition) : null, snap.temp_f != null ? `${Math.round(snap.temp_f)}°F` : null].filter(Boolean).join(" · ") || "Weather"}</strong>
            <span className="c2-fsheet__meta" style={{ margin: 0 }}>{[snap.wind_now_mph != null ? `${snap.wind_now_direction ? `${snap.wind_now_direction} ` : ""}${Math.round(snap.wind_now_mph)} mph` : null, clockText(snap.at_local)].filter(Boolean).join(" · ")}</span>
          </div>
          <p className="c2-fsheet__meta">Trip weather snapshot · {snap.water_temp_f != null ? `Water ${Math.round(snap.water_temp_f)}°F, measured` : "No water reading"}</p>
        </>
      )}
      {open && (
        <>
          <div className="c2-lib__eyebrow">Plan opened{open.at_local ? ` · ${clockText(open.at_local)}` : ""}</div>
          <button className="c2-trips__plan" onClick={() => ctx.push({ kind: "tripplan", id })}>
            {open.primary && <span className="c2-trips__planimg"><LureImage id={lureId(open.primary)} size="small" /></span>}
            <span className="c2-trips__text"><strong>{open.primary ? lureDisplayName(open.primary) : "Plan"}</strong><span>{open.primary ? `Primary${open.pivot ? ` · ${lureDisplayName(open.pivot)} pivot` : ""}` : "The plan couldn't be found"}</span></span>
            <Chevron size={18} color="var(--muted)" />
          </button>
          <button className="c2-fsheet__row" onClick={() => ctx.push({ kind: "tripplan", id })}>
            <span className="c2-fsheet__rowtext"><strong>Catches after opening</strong></span><span className="c2-fsheet__value">{after} fish</span><Chevron size={18} color="var(--muted)" />
          </button>
        </>
      )}
      {rows.length > 0 && (
        <>
          <SectionHead title={`${rows.length} ${rows.length === 1 ? "catch" : "catches"}`} />
          {rows.length > 1 && (bestFive(rows, "weight") || bestFive(rows, "length")) && (
            <p className="c2-fsheet__meta">Best five: {[bestFive(rows, "weight"), bestFive(rows, "length")].filter(Boolean).join(" · ")}</p>
          )}
          <CatchRows ctx={ctx} rows={rows} />
        </>
      )}
      {rows.length === 0 && <p className="c2-fsheet__note">No fish logged. Your fishing time still counts toward fish per hour.</p>}
    </>
  );
}

function addSeconds(local: string, s: number) {
  const d = new Date(`${local}:00Z`);
  return new Date(d.getTime() + s * 1000).toISOString().slice(0, 16);
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- Plan & catches (03)

export function PlanCatches({ ctx, id }: { ctx: Ctx; id: string }) {
  const { trip } = useTripDetail(id);
  if (!trip || !trip.plan_use) return <><SubHead back="Trip recap" onBack={ctx.back} kicker="Trip" title="Plan & catches" /><p className="c2-fsheet__meta">Loading…</p></>;
  const rows = numbered(trip);
  const use = trip.plan_use;
  const open = trip.plan_opens[0];
  const counted = rows.filter((c) => use.by_catch[c.id] && use.by_catch[c.id] !== "before");
  const ws = counted.map((c) => c.weight || 0).filter((w) => w > 0);
  const species = Object.keys(trip.species || {})[0] || "bass";
  const longest = rows.map((c) => c.length || 0).filter((x) => x > 0);
  return (
    <>
      <SubHead back="Trip recap" onBack={ctx.back} kicker={`${trip.lake_name || "Trip"} · ${dateOf(trip.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`} title="Plan & catches" />
      {open && (
        <button className="c2-trips__plan" onClick={() => open.token && ctx.go(`/plan?token=${open.token}&owner=1`)} disabled={!open.token}>
          {open.primary && <span className="c2-trips__planimg"><LureImage id={lureId(open.primary)} size="small" /></span>}
          <span className="c2-trips__text"><strong>{open.primary ? lureDisplayName(open.primary) : "Plan"}</strong><span>Plan opened{open.at_local ? ` at ${clockText(open.at_local)}` : ""}</span></span>
          {open.token && <Chevron size={18} color="var(--muted)" />}
        </button>
      )}
      <Strip items={[
        { value: String(use.primary), label: "Primary" }, { value: String(use.pivot), label: "Pivot" },
        { value: String(use.other), label: "Other" }, { value: String(use.unknown), label: "Unknown" },
      ]} />
      <p className="c2-fsheet__meta">Based on the lure logged after the plan opened. Time on each lure is unknown.{use.before ? ` ${use.before} caught before the plan opened ${use.before === 1 ? "isn't" : "aren't"} counted.` : ""}{use.no_plan_snapshot ? ` ${use.no_plan_snapshot} couldn't be compared: that plan wasn't found.` : ""}</p>
      <SectionHead title={`${counted.length} ${species} bass`} link={ws.length ? `${lb(ws.reduce((a, b) => a + b, 0))} · ${ws.length} weighed` : undefined} onLink={ws.length ? () => {} : undefined} />
      <CatchRows ctx={ctx} rows={rows} tags={use.by_catch} />
      <p className="c2-fsheet__meta">{[["primary", "Primary"], ["pivot", "Pivot"], ["other", "Other"], ["unknown", "Unknown"]].filter(([k]) => (use as any)[k]).map(([k, l]) => `${(use as any)[k]} ${l}`).join(" · ")}</p>
      <button className="c2-fsheet__row" onClick={() => ctx.push({ kind: "comparisons" })}>
        <span className="c2-acct-row__icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M5 20V11M10 20V5M15 20v-8M20 20v-5" /></svg></span>
        <span className="c2-fsheet__rowtext"><strong>Compare across trips</strong></span>{!ctx.isPro && <span className="c2-fsheet__value">Pro</span>}<Chevron size={18} color="var(--muted)" />
      </button>
      {(trip.biggest || longest.length > 0) && <p className="c2-fsheet__meta">{[trip.biggest ? `Biggest ${lb(trip.biggest.weight)}` : null, longest.length ? `Longest ${inches(Math.max(...longest))}` : null].filter(Boolean).join(" · ")}</p>}
    </>
  );
}

// ---------------------------------------------------------------- comparisons (18, Pro)

export function PlanComparisonsPage({ ctx }: { ctx: Ctx }) {
  const [data, setData] = useState<PlanComparisons | null>(null);
  const [err, setErr] = useState(false);
  const lakeKey = ctx.lake && ctx.lake.includes(":") ? ctx.lake : null;
  useEffect(() => {
    if (!ctx.isPro) return;
    let live = true;
    fetchPlanComparisons(lakeKey).then((d) => live && setData(d)).catch(() => live && setErr(true));
    return () => { live = false; };
  }, [ctx.isPro, lakeKey]);
  const head = <SubHead back="Back" onBack={ctx.back} kicker="Across trips · Pro" title="Plan comparisons" scope={ctx.scopeBar} />;
  if (!ctx.isPro) return <>{head}<ProNote title="Plan comparisons are Pro" body="See, across your trips, how many fish came on the plan's primary, its pivot or another lure. Your trip recaps stay free." onUpgrade={ctx.upgrade} /></>;
  if (!data) return <>{head}<p className="c2-fsheet__meta">{err ? "Couldn't load comparisons. Check your signal." : "Loading…"}</p></>;
  const trips = data.trips.filter((t) => inRange(t.date, ctx.range));
  const sum = (k: PlanClass) => trips.reduce((a, t) => a + (t.counts[k] || 0), 0);
  const rows = [["primary", "Primary"], ["pivot", "Pivot"], ["other", "Other lure"], ["unknown", "Unknown lure"]] as [PlanClass, string][];
  const total = rows.reduce((a, [k]) => a + sum(k), 0);
  const max = Math.max(1, ...rows.map(([k]) => sum(k)));
  const before = sum("before");
  return (
    <>
      {head}
      {trips.length === 0 ? <p className="c2-fsheet__meta" style={{ marginTop: 16 }}>No trips with a plan opened in this view. Open your plan from Fish mode during a trip to compare later.</p> : (
        <>
          <h2 className="c2-ins__headline" style={{ marginTop: 18 }}>{total} {total === 1 ? "catch" : "catches"} after opening a plan</h2>
          <p className="c2-fsheet__meta">{trips.length} {trips.length === 1 ? "trip" : "trips"} with a plan opened{trips.filter((t) => t.catch_count === 0).length ? ` · ${trips.filter((t) => t.catch_count === 0).length} with no fish` : ""}</p>
          <div className="c2-ins__bars">
            {rows.map(([k, l]) => (
              <div key={k} className="c2-ins__bar">
                <span className="c2-ins__barlabel"><span>{l}</span><strong>{sum(k)} fish</strong></span>
                <span className="c2-ins__bartrack">{sum(k) > 0 && <i style={{ width: `${(sum(k) / max) * 100}%` }} />}</span>
              </div>
            ))}
          </div>
          <p className="c2-ins__caveat">Compared with the last plan opened before each catch.{before ? ` ${before} ${before === 1 ? "catch" : "catches"} before a plan opened ${before === 1 ? "is" : "are"} left out.` : ""} Counts show what you logged. Time spent on each lure is unknown.</p>
          <SectionHead title="Trips" />
          <div className="c2-fsheet__rows">
            {trips.map((t) => (
              <button key={t.id} className="c2-fsheet__row" onClick={() => ctx.push({ kind: "trip", id: t.id })}>
                <span className="c2-fsheet__rowtext"><strong>{longDay(t.date)} · {t.lake_name || "Unnamed water"}</strong>
                  <span>{rows.filter(([k]) => t.counts[k]).map(([k, l]) => `${t.counts[k]} ${l.split(" ")[0]}`).join(" · ") || "No fish after opening"}</span></span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
