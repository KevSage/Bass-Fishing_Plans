// src/pages/InsightsHome.tsx
//
// Insights (Dec 30 2026 redesign, ChatGPT screens 13–18; Dec 31 stats + Journey boards 01–27).
//   Overview  a plain-words finding when the history supports it (Pro), then Your numbers, the
//             Journey card, Records, Lakes, catch rate and trip history, and the latest catches.
//   Patterns  (Pro) a grouped chooser and one dimension at a time, plus Match conditions.
//   Journal   personal best, then every catch by month (with or without a photo).
// Sub-pages (numbers, lakes, a lake, records, best day, match conditions, journey, trips) open on a
// stack; Back restores the page and scroll. Lake and date filters apply everywhere. History and
// Journey are free; analysis is Pro (Kevin, Dec 31: "keep Journey free, sell the next decision").

import { lbOz, lbOzTotal } from "@/lib/weight";
import { inches, lengthOf, longest, sizeText } from "@/lib/bag";
import { MediaBadge } from "@/features/highlights/CatchMedia";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  useCatchLog, CatchDetailView, CatchFormView, CatchLogModal, type ActiveLake, type CatchEntry,
} from "@/components/CatchLog";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { useNewShell } from "@/hooks/useNewShell";
import { hideSharedHeader, mapHome } from "@/lib/shell-nav";
import { openFishSheet } from "@/lib/session/start-flow";
import { localDateKey } from "@/lib/catch-dates";
import { lureDisplayName } from "@/data/lures";
import { LureImage } from "@/features/lures/LureImage";
import { useFishSessions } from "@/lib/insights/sessions";
import {
  DATE_RANGES, NO_CONDITIONS, bestDay, lakeOptions, lakeStats, leadFinding, outingUnit, countOutings, personalBest,
  readiness, scope, speciesRecords, totals, tripSummary, unitWord, weightOf, type Conditions, type DateRange, type Dim,
} from "@/lib/insights/engine";
import { nextMilestone, seasonOf, storyIn } from "@/lib/insights/journey";
import { dayOuting, withoutOutings } from "@/lib/insights/similar";
import { tripOfCatch, useTrips } from "@/lib/insights/trips";
import { PlanCatches, PlanComparisonsPage, TripRecap, TripsView } from "@/features/insights/TripViews";
import { OneDayCheck, SimilarDaysPage } from "@/features/insights/SimilarDays";
import type { Ctx, JournalFilter, SimilarQuery, Sub } from "@/features/insights/ctx";
import { CatchWall, ScopeBar, SectionHead, Strip, longDate, lureId as toLureId } from "@/features/insights/parts";
import { BestDayPage, LakePage, LakesPage, NumbersPage, RecordsPage } from "@/features/insights/StatsPages";
import { PatternsView } from "@/features/insights/PatternsView";
import { MatchConditions } from "@/features/insights/MatchConditions";
import { JourneyPage } from "@/features/insights/JourneyPage";
import { LureSheet } from "@/features/lures/LureSheet";
import { Overlay } from "@/design/Overlay";
import { Camera, Chevron, ChevronDown, Clock, Close, Pin, Plus, Star } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

type Tab = "overview" | "patterns" | "journal";

const BarsIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M5 20V11M10 20V5M15 20v-8M20 20v-5" /></svg>
);
const ClipIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h4" />
  </svg>
);

const monthLabel = (e: CatchEntry) => {
  const [y, m] = localDateKey(e.caughtAt).split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
};
const shortDate = (e: CatchEntry) => {
  const [y, m, d] = localDateKey(e.caughtAt).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
const photoOf = (e: CatchEntry) => e.coverSrc || e.photoUrl || e.imageData || e.videoPoster || null;
const speciesLabel = (s?: string) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/ Bass$/, "") : "Bass");

function Row({ icon, label, value, onClick }: { icon: React.ReactNode; label: string; value?: string; onClick?: () => void }) {
  return (
    <button className="c2-acct-row" onClick={onClick} disabled={!onClick}>
      <span className="c2-acct-row__icon">{icon}</span>
      <span className="c2-acct-row__label">{label}</span>
      {value && <span className="c2-acct-row__value">{value}</span>}
      {onClick && <Chevron size={18} color="var(--muted)" />}
    </button>
  );
}

/** A small sheet of choices (lake, dates). */
function Picker<T extends string | null>({ title, options, value, onPick, onClose }: {
  title: string; options: { id: T; label: string; sub?: string }[]; value: T; onPick: (v: T) => void; onClose: () => void;
}) {
  return (
    <div className="c2-sheet-backdrop" role="dialog" aria-label={title} onClick={onClose}>
      <div className="c2-sheet c2-ins__picker" onClick={(e) => e.stopPropagation()}>
        <div className="c2-lib__sheethandle" aria-hidden />
        <h2 className="c2-lib__sheettitle">{title}</h2>
        <div role="radiogroup" aria-label={title}>
          {options.map((o) => (
            <button key={String(o.id)} role="radio" aria-checked={o.id === value} className={`c2-ins__pick${o.id === value ? " is-on" : ""}`}
              onClick={() => { onPick(o.id); onClose(); }}>
              <span>{o.label}</span>{o.sub && <small>{o.sub}</small>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** dev: developme/** dev: development only (/dev/insights), demo catches and trips without a server. */
export function InsightsHome({ dev }: { dev?: { entries: CatchEntry[]; sessions: import("@/lib/insights/engine").SessionRow[] } } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const shell = useNewShell();
  const member = useMemberStatus();
  const isPro = !!dev || !!member.isActive;
  const virtualLake = useMemo<ActiveLake>(() => ({ id: "upload-session", name: "Photo Upload", lat: 0, lng: 0 }), []);
  const catchLog = useCatchLog(virtualLake, { disableListView: true });
  const { isLoading, updateCatch, deleteCatch } = catchLog;
  const entries = dev ? dev.entries : catchLog.entries;
  const fetched = useFishSessions();
  const sessions = dev ? dev.sessions : fetched.sessions;

  const fromLake = (location.state as { lake?: string } | null)?.lake;
  const [tab, setTab] = useState<Tab>(fromLake ? "journal" : "overview");
  const navState = location.state as { similar?: SimilarQuery; trip?: string } | null;
  const [stack, setStack] = useState<Sub[]>(() => (location.pathname === "/journey" ? [{ kind: "journey" }]
    : navState?.similar ? [{ kind: "similar", query: navState.similar }] : navState?.trip ? [{ kind: "trip", id: navState.trip }] : []));
  const [journalMode, setJournalMode] = useState<"catches" | "trips">("catches");
  const [excluded, setExcluded] = useState<{ key: string; label: string } | null>(null);
  const { trips, error: tripsError } = useTrips();
  const tripMap = useMemo(() => tripOfCatch(trips), [trips]);
  const outingOf = useMemo(() => (e: CatchEntry) => tripMap.get(e.id)?.id ?? dayOuting(e), [tripMap]);
  const scrolls = useRef<number[]>([]);
  const [lake, setLake] = useState<string | null>(null);
  const [range, setRange] = useState<DateRange>("all");
  const [picker, setPicker] = useState<"lake" | "dates" | null>(null);
  const [dim, setDim] = useState<Dim | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [cond, setCond] = useState<Conditions>(NO_CONDITIONS);
  const [jFilter, setJFilter] = useState<JournalFilter>(null);
  const [jCount, setJCount] = useState(24);
  const [viewing, setViewing] = useState<CatchEntry | null>(null);
  const [editing, setEditing] = useState(false);
  const [lureOpen, setLureOpen] = useState<string | null>(null);

  useEffect(() => (shell ? hideSharedHeader() : undefined), [shell]);
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  const lakes = useMemo(() => lakeOptions(entries), [entries]);
  // Explore's "View all" for a lake opens its catches
  useEffect(() => {
    if (!fromLake || !lakes.length) return;
    const hit = lakes.find((l) => l.name.trim().toLowerCase() === fromLake.trim().toLowerCase());
    if (hit) setLake(hit.key);
  }, [fromLake, lakes]);

  const scoped = useMemo(() => scope(entries, lake, range), [entries, lake, range]);
  // The one-day check sets an outing aside for analysis only (Journal, numbers and records keep it)
  const analysis = useMemo(() => withoutOutings(scoped, excluded ? new Set([excluded.key]) : new Set(), outingOf), [scoped, excluded, outingOf]);
  const unit = outingUnit(analysis);
  const outings = countOutings(analysis, unit);
  const ready = readiness(analysis);
  const finding = useMemo(() => (ready.ok ? leadFinding(analysis) : null), [analysis, ready.ok]);
  const tripInfo = useMemo(() => tripSummary(sessions, entries, lake, range), [sessions, entries, lake, range]);
  const pb = personalBest(scoped);
  const long = useMemo(() => longest(scoped), [scoped]);
  const lakeName = lake ? lakes.find((l) => l.key === lake)?.name || "Lake" : "All lakes";
  const rangeLabel = DATE_RANGES.find((r) => r.id === range)!.label;
  const logCatch = () => catchLog.showForm();

  // ---------------------------------------------------------------- navigation
  const push = (sub: Sub) => {
    scrolls.current.push(window.scrollY);
    if (sub.kind === "lake") setLake(sub.key);
    setStack((st) => [...st, sub]);
    window.scrollTo(0, 0);
  };
  const back = () => {
    const top = stack[stack.length - 1];
    if (stack.length === 1 && (navState?.similar || navState?.trip) && (top?.kind === "similar" || top?.kind === "trip")) { navigate(-1); return; }
    if (top?.kind === "lake") setLake(top.prevLake);
    setStack((st) => st.slice(0, -1));
    const y = scrolls.current.pop() ?? 0;
    requestAnimationFrame(() => window.scrollTo(0, y));
  };
  const toTab = (t: Tab) => { setStack([]); scrolls.current = []; setTab(t); };
  const openPatterns = (d: Dim, key: string | null = null) => { setDim(d); setSel(key); toTab("patterns"); };
  const openJournal = (f: JournalFilter) => { setJFilter(f); setJCount(24); toTab("journal"); };
  const scopeBar = entries.length > 0 ? <ScopeBar lakeName={lakeName} rangeLabel={rangeLabel} onLake={() => setPicker("lake")} onDates={() => setPicker("dates")} /> : null;
  const ctx: Ctx = {
    entries, scoped, sessions, lake, range, lakeName, rangeLabel, unit, isPro, scopeBar, push, back,
    openCatch: setViewing, openJournal, openPatterns, openLure: setLureOpen, logCatch, upgrade: () => navigate("/upgrade"),
    go: (path) => navigate(path), outingOf, tripOf: (e) => tripMap.get(e.id), analysis, excluded,
    exclude: (key, label) => setExcluded({ key, label }), restore: () => setExcluded(null),
  };
  const similarFromOverview = (): SimilarQuery => ({
    lake, lakeName: lake ? lakeName : (lakeStats(scoped)[0]?.name || ""), season: seasonOf(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)).name,
    sky: null, label: "Today", from: "insights",
  });

  // ---------------------------------------------------------------- header + filters
  const head = (
    <>
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-lib__kicker">Your fishing log</div>
        <h1 className="c2-lib__title">Insights</h1>
        {entries.length > 0 && <button className="c2-ins__add" onClick={logCatch} aria-label="Add a past catch from a photo or video"><Plus size={18} /> Add</button>}
      </header>
      <div className="c2-tabs c2-lib__tabs" role="tablist" aria-label="Insights">
        {(["overview", "patterns", "journal"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""}
            onClick={() => { toTab(t); if (t !== "journal") setJFilter(null); }}>{t.charAt(0).toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      {scopeBar}
    </>
  );

  // Past catches: a photo or a video from the library (its time, place and weather come with it)
  const addPast = (
    <button className="c2-ins__addpast" onClick={logCatch}>
      <span className="c2-ins__addicon"><Plus size={22} /></span>
      <span><strong>Add a past catch</strong><span>From a photo or video in your library</span></span>
      <Chevron size={18} color="var(--muted)" />
    </button>
  );

  // ---------------------------------------------------------------- overview
  const emptyAll = (
    <div className="c2-ins__first">
      <Camera size={52} color="var(--lib-accent)" />
      <h2>Your journal starts here</h2>
      <p>Add catches from your photos and videos, or start a trip with Fish.</p>
      <button className="c2-btn c2-ins__primary" onClick={logCatch}><Plus size={18} /> Add a past catch</button>
      <button className="c2-btn c2-ins__secondary" onClick={() => openFishSheet(null)}>Start a trip</button>
      <div className="c2-detail__plan c2-ins__why">
        <div className="c2-detail__planlabel">Why log a trip?</div>
        <p>Even on a day without a bite, your time on the water helps calculate fish per hour.</p>
      </div>
      <button className="c2-ins__journeycard" style={{ marginTop: 18 }} onClick={() => push({ kind: "journey" })}>
        <span className="c2-ins__journeythumb"><Star size={26} /></span>
        <span className="c2-ins__journeytext"><span className="c2-lib__eyebrow">Journey</span><strong>First Cast</strong><span>Your first milestone: log one fish</span></span>
        <Chevron size={18} color="var(--muted)" />
      </button>
    </div>
  );

  const t = totals(scoped);
  const recs = speciesRecords(scoped).filter((r) => r.catch);
  const day = bestDay(scoped);
  const lakeList = lakeStats(scoped);
  const latest = useMemo(() => storyIn(entries, lake, range)[0] ?? null, [entries, lake, range]);
  const next = useMemo(() => nextMilestone(entries), [entries]);

  const journeyCard = (
    <button className="c2-ins__journeycard" onClick={() => push({ kind: "journey" })}>
      <span className="c2-ins__journeythumb">
        {latest && photoOf(latest.catch) ? <img src={photoOf(latest.catch)!} alt="" />
          : latest?.catch.lure ? <LureImage id={toLureId(latest.catch.lure)} size="small" /> : <Star size={26} />}
      </span>
      <span className="c2-ins__journeytext">
        <span className="c2-lib__eyebrow">Journey{lake ? " · this lake" : ""}</span>
        <strong>{latest ? latest.milestones[0].title : next ? next.title : "Your journey"}</strong>
        <span>{latest ? `${longDate(latest.catch)} · ${latest.milestones[0].detail || "View your story"}` : next?.detail ?? "View your milestones"}</span>
      </span>
      <Chevron size={18} color="var(--muted)" />
    </button>
  );

  const overview = entries.length === 0 ? emptyAll : scoped.length === 0 ? (
    <div className="c2-lib__empty"><h2>No catches here yet</h2><p>Nothing logged for {lake ? `${lakeName} in this range` : "these dates"}.</p>
      <button className="c2-btn c2-ins__secondary" onClick={() => { setLake(null); setRange("all"); }}>Show all catches</button></div>
  ) : (
    <>
      {finding && isPro ? (
        <section className="c2-ins__finding">
          <div className="c2-lib__eyebrow">{scoped.length} fish · {outings} {unitWord(unit, outings)}</div>
          <h2 className="c2-ins__headline">{finding.headline}</h2>
          {finding.support && <p className="c2-detail__p">{finding.support}</p>}
          <div className="c2-ins__findrow">
            {finding.lure && <span className="c2-ins__findlure"><LureImage id={finding.lure.key} finish={finding.lure.color} size="small" /></span>}
            <button className="c2-ins__seepatterns" onClick={() => openPatterns(finding.dim, finding.group.key)}>See patterns <Chevron size={15} /></button>
          </div>
          <OneDayCheck ctx={ctx} group={finding.group.catches} />
        </section>
      ) : (
        <section className="c2-ins__finding">
          <h2 className="c2-ins__headline">
            {scoped.length === 1 ? "Your first catch." : `${scoped.length} catches across ${outings} ${unitWord(unit, outings)}.`}
          </h2>
          {!isPro ? null : !ready.ok ? (
            <p className="c2-detail__p">Patterns need at least 10 catches across 3 {unitWord(unit, 3)} in this view.
              {ready.needCatches > 0 ? ` Log ${ready.needCatches} more fish` : ""}{ready.needOutings > 0 ? `${ready.needCatches > 0 ? " across at least" : " Fish at least"} ${ready.needOutings} more ${unitWord(unit, ready.needOutings)}` : ""}.</p>
          ) : (
            <p className="c2-detail__p">No single pattern yet: nothing covers at least 5 fish across 3 {unitWord(unit, 3)}. Look through Patterns to see the spread.</p>
          )}
        </section>
      )}

      {!finding && excluded && isPro && <OneDayCheck ctx={ctx} group={[]} />}
      <button className="c2-btn c2-ins__primary c2-ins__similar" onClick={() => {
        const q = similarFromOverview();
        if (!q.lakeName) { setPicker("lake"); return; }
        push({ kind: "similar", query: q });
      }}>Find similar days <Chevron size={18} /></button>

      <SectionHead title="Your numbers" link="All catches" onLink={() => push({ kind: "numbers" })} />
      <Strip items={[
        { value: String(t.fish), label: "Fish" },
        { value: t.weighed ? lbOzTotal(t.totalLb) : "–", label: "Total" },
        { value: String(t.lakes), label: t.lakes === 1 ? "Lake" : "Lakes" },
        { value: String(t.outings), label: t.unit === "trip" ? "Trips" : "Days" },
        { value: String(t.lures), label: t.lures === 1 ? "Lure" : "Lures" },
      ]} />

      {journeyCard}

      {(recs.length > 0 || day) && (
        <>
          <SectionHead title="Records" link="See all" onLink={() => push({ kind: "records" })} />
          <div className="c2-ins__recs">
            {recs.map((r) => (
              <button key={r.species} className="c2-ins__rec" onClick={() => setViewing(r.catch!)}>
                <span className="c2-ins__recthumb">{photoOf(r.catch!) ? <img src={photoOf(r.catch!)!} alt="" /> : <Star size={22} />}</span>
                <span className="c2-ins__rectext"><strong>{r.label}</strong><span>{longDate(r.catch!)}</span></span>
                <span className="c2-ins__recw">{lbOz(weightOf(r.catch!)!)}</span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
            {day && (
              <button className="c2-ins__rec" onClick={() => push({ kind: "bestday" })}>
                <span className="c2-ins__recthumb is-icon"><Star size={22} /></span>
                <span className="c2-ins__rectext"><strong>Best day</strong></span>
                <span className="c2-ins__recw is-soft">{lbOz(day.totalLb)} · {day.catches.length} fish</span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            )}
          </div>
        </>
      )}

      {!lake && lakeList.length > 1 && (
        <>
          <SectionHead title="Lakes" link={`All ${lakeList.length} lakes`} onLink={() => push({ kind: "lakes" })} />
          <div className="c2-ins__lakes">
            {lakeList.slice(0, 3).map((l) => (
              <button key={l.key} className="c2-ins__lakerow" onClick={() => push({ kind: "lake", key: l.key, prevLake: lake })}>
                <span className="c2-ins__lakethumb">{isPro && l.topLure ? <LureImage id={l.topLure.key} size="small" /> : <Pin size={22} />}</span>
                <span className="c2-ins__laketext"><strong>{l.name}</strong><span>{isPro && l.topLure ? l.topLure.label : `${l.outings} ${unitWord(unit, l.outings)}`}</span></span>
                <span className="c2-ins__lakecount">{l.count}</span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
          </div>
        </>
      )}

      {(tripInfo.trips > 0 || (tripInfo.rate != null && isPro)) && (
        <div className="c2-acct-group" style={{ marginTop: 14 }}>
          {tripInfo.rate != null && isPro && ready.ok && (
            <Row icon={<Clock size={22} />} label="Catch rate" value={`${tripInfo.rate.toFixed(2)} fish / hr`} onClick={() => push({ kind: "trips" })} />
          )}
          {tripInfo.trips > 0 && (
            <Row icon={<ClipIcon />} label="Trip history" value={`${Math.round(tripInfo.hours)} hr · ${tripInfo.trips} ${unitWord("trip", tripInfo.trips)}`} onClick={() => { setJournalMode("trips"); toTab("journal"); }} />
          )}
        </div>
      )}

      <CatchWall catches={scoped} limit={3} onOpen={setViewing} onJournal={() => openJournal(null)} />
      {addPast}
    </>
  );

  // ---------------------------------------------------------------- patterns
  const patterns = !isPro ? (
    <div className="c2-lib__empty"><BarsIcon /><h2>Patterns are Pro</h2>
      <p>See your catches by lure, technique, color, weight, time of day and conditions, and match the conditions you're fishing.</p>
      <button className="c2-btn c2-ins__primary" onClick={() => navigate("/upgrade")}>Upgrade to Pro</button></div>
  ) : <PatternsView ctx={ctx} dim={dim} setDim={setDim} sel={sel} setSel={setSel} />;

  // ---------------------------------------------------------------- journal
  const jList = useMemo(() => {
    const ids = jFilter ? new Set(jFilter.ids) : null;
    const base = ids ? scoped.filter((e) => ids.has(e.id)) : scoped;
    return [...base].sort((a, b) => b.caughtAt.localeCompare(a.caughtAt));
  }, [scoped, jFilter]);
  const jPb = !jFilter ? pb : null;
  const months: [string, CatchEntry[]][] = [];
  for (const e of jList.slice(0, jCount)) {
    if (jPb && e.id === jPb.id && photoOf(jPb)) continue;
    const m = monthLabel(e);
    const last = months[months.length - 1];
    if (last && last[0] === m) last[1].push(e); else months.push([m, [e]]);
  }

  const journalSeg = entries.length > 0 && !jFilter && (
    <div className="c2-seg c2-ins__seg" role="tablist" aria-label="Journal">
      <button role="tab" aria-selected={journalMode === "catches"} className={journalMode === "catches" ? "is-on" : ""} onClick={() => setJournalMode("catches")}>Catches</button>
      <button role="tab" aria-selected={journalMode === "trips"} className={journalMode === "trips" ? "is-on" : ""} onClick={() => setJournalMode("trips")}>Trips</button>
    </div>
  );
  const journal = scoped.length === 0 && entries.length === 0 ? emptyAll : journalMode === "trips" && !jFilter ? (
    <>{journalSeg}<TripsView ctx={ctx} trips={trips} error={tripsError} /></>
  ) : (
    <>
      {journalSeg}
      {!jFilter && addPast}
      {jFilter && (
        <div className="c2-lib__chips c2-lib__applied">
          <button className="c2-lib__chip is-on" onClick={() => setJFilter(null)} aria-label={`Remove ${jFilter.label}`}>{jFilter.label} <Close size={13} /></button>
        </div>
      )}
      {jPb && (
        <button className={`c2-ins__pb${photoOf(jPb) ? "" : " is-plain"}`} onClick={() => setViewing(jPb)}>
          {photoOf(jPb) && <img src={photoOf(jPb)!} alt="" />}
          <span className="c2-ins__pbtext">
            <span className="c2-lib__eyebrow">Personal best · {speciesLabel(jPb.species)}</span>
            <strong>{lbOz(Number(jPb.weight))}</strong>
            <span>{shortDate(jPb)} · {jPb.lakeName}{jPb.lure ? ` · ${lureDisplayName(jPb.lure)}` : ""}</span>
          </span>
        </button>
      )}
      {!jFilter && long && (
        <button className="c2-ins__rec" onClick={() => setViewing(long)}>
          <span className="c2-ins__rectext"><strong>Longest</strong><span>{speciesLabel(long.species)} · {shortDate(long)} · {long.lakeName}</span></span>
          <span className="c2-ins__recw">{inches(lengthOf(long)!)}</span>
          <Chevron size={18} color="var(--muted)" />
        </button>
      )}
      {(jPb || (!jFilter && long)) && <button className="c2-ins__expand" onClick={() => push({ kind: "records" })}>All records</button>}
      {months.map(([m, list]) => (
        <section key={m}>
          <h2 className="c2-detail__h2" style={{ marginTop: 20 }}>{m}</h2>
          <div className="c2-ins__grid">
            {list.map((e) => (
              <button key={e.id} className="c2-ins__card c2-vwrap" onClick={() => setViewing(e)}>
                <MediaBadge videos={e.videoCount} photos={(e.extraPhotos || 0) + (e.photoUrl || e.imageData ? 1 : 0)} />
                {photoOf(e) ? <img src={photoOf(e)!} alt="" loading="lazy" />
                  : <span className="c2-ins__nophoto">{e.lure ? <LureImage id={toLureId(e.lure)} size="small" /> : null}</span>}
                <strong>{Number(e.weight) > 0 ? lbOz(Number(e.weight)) : sizeText(e) ?? speciesLabel(e.species)}</strong>
                <span>{shortDate(e)}{e.lure ? ` · ${lureDisplayName(e.lure)}` : ""}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {jList.length === 0 && <p className="c2-detail__p" style={{ marginTop: 20 }}>No catches match.</p>}
      {jList.length > jCount && (
        <button className="c2-btn c2-ins__secondary" style={{ marginTop: 18 }} onClick={() => setJCount(jCount + 48)}>View all {jList.length} catches</button>
      )}
    </>
  );

  // ---------------------------------------------------------------- trips page
  const tripList = sessions
    .filter((s) => (s.ended_at || s.status === "ended") && Number(s.recorded_s) > 0)
    .filter((s) => !lake || (s.lake_key || s.lake_name || "").trim().toLowerCase() === lake)
    .map((s) => {
      const d = new Date(typeof s.started_at === "number" ? (s.started_at < 1e12 ? s.started_at * 1000 : s.started_at) : String(s.started_at));
      const fish = entries.filter((e) => e.session?.session_id === s.id).length;
      return { id: s.id, date: d, lake: s.lake_name || "Unnamed water", hours: Number(s.recorded_s) / 3600, fish };
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime());

  const tripsPage = (
    <>
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <button className="c2-detail__back" onClick={back}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Insights</button>
        <div className="c2-lib__kicker">Your trips</div>
        <h1 className="c2-lib__title">Trip history</h1>
      </header>
      <p className="c2-detail__p" style={{ marginTop: 10 }}>
        Trips logged with Fish{lake ? ` on ${lakeName}` : ""}: {tripInfo.trips} {unitWord("trip", tripInfo.trips)}, {Math.round(tripInfo.hours * 10) / 10} hours on the water
        {tripInfo.zeroCatchTrips ? `, ${tripInfo.zeroCatchTrips} without a fish` : ""}.
        {tripInfo.rate != null && isPro ? ` ${tripInfo.rate.toFixed(2)} fish per hour across them.` : ""} Catches logged outside Fish aren't counted here.
      </p>
      <div className="c2-acct-group" style={{ marginTop: 12 }}>
        {tripList.map((tr) => (
          <div key={tr.id} className="c2-acct-row">
            <span className="c2-acct-row__label c2-acct-row__label--stack">
              <span>{tr.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · {tr.lake}</span>
              <small>{tr.hours < 1 ? `${Math.round(tr.hours * 60)} min` : `${Math.round(tr.hours * 10) / 10} hr`} · {tr.fish} fish</small>
            </span>
          </div>
        ))}
        {tripList.length === 0 && <p className="c2-detail__p" style={{ padding: "12px 0" }}>No completed Fish trips yet. Start one from the Fish tab.</p>}
      </div>
    </>
  );

  const sub = stack[stack.length - 1];
  const page = !sub ? (
    <>{head}{!dev && isLoading && entries.length === 0 ? <p className="c2-acct__loading">Loading your catches…</p>
      : tab === "overview" ? overview : tab === "patterns" ? patterns : journal}</>
  ) : sub.kind === "numbers" ? <NumbersPage ctx={ctx} />
    : sub.kind === "lakes" ? <LakesPage ctx={ctx} />
    : sub.kind === "lake" ? <LakePage ctx={ctx} />
    : sub.kind === "records" ? <RecordsPage ctx={ctx} />
    : sub.kind === "bestday" ? <BestDayPage ctx={ctx} />
    : sub.kind === "match" ? <MatchConditions ctx={ctx} cond={cond} setCond={setCond} />
    : sub.kind === "journey" ? <JourneyPage ctx={ctx} />
    : sub.kind === "trip" ? <TripRecap key={sub.id} ctx={ctx} id={sub.id} />
    : sub.kind === "tripplan" ? <PlanCatches ctx={ctx} id={sub.id} />
    : sub.kind === "comparisons" ? <PlanComparisonsPage ctx={ctx} />
    : sub.kind === "similar" ? <SimilarDaysPage ctx={ctx} query={sub.query} onQuery={(q) => setStack((st) => [...st.slice(0, -1), { kind: "similar", query: q }])} />
    : tripsPage;

  return (
    <div className={`c2 c2-lib c2-ins${shell ? " c2-lib--shell" : ""}`}>
      {page}

      {picker === "lake" && (
        <Picker<string | null> title="Lake" value={lake} onPick={(v) => setLake(v)} onClose={() => setPicker(null)}
          options={[{ id: null, label: "All lakes", sub: `${entries.length} catches` }, ...lakes.map((l) => ({ id: l.key, label: l.name, sub: `${l.count} catches` }))]} />
      )}
      {picker === "dates" && (
        <Picker<DateRange> title="Dates" value={range} onPick={(v) => setRange(v)} onClose={() => setPicker(null)}
          options={DATE_RANGES.map((r) => ({ id: r.id, label: r.label }))} />
      )}

      <CatchLogModal {...catchLog} disableListView galleryOnly onDraftDone={() => catchLog.close()} />

      {lureOpen && <Overlay><LureSheet lureId={lureOpen} onClose={() => setLureOpen(null)} backLabel="Journey" /></Overlay>}

      {viewing && (
        <div className="c2-ins__modal" role="dialog" aria-label="Catch">
          {editing ? (
            <CatchFormView entry={viewing} isEditing activeLake={virtualLake}
              onSave={async (data: Partial<CatchEntry>) => { await updateCatch(viewing.id, data); setViewing(null); setEditing(false); return null; }}
              onCancel={() => setEditing(false)} />
          ) : (
            <CatchDetailView entry={viewing} allEntries={entries} readOnly={false}
              onBack={() => setViewing(null)} onEdit={() => setEditing(true)}
              onDelete={async () => {
                await deleteCatch(viewing.id); setViewing(null);
              }}
              onFlyToLocation={(lat, lng) => {
                if (mapHome() === "/explore") { navigate("/explore", { state: { focusCatch: { lat, lng, lake: viewing.lakeName } } }); return; }
                navigate(`/members?lat=${lat}&lng=${lng}&lake=${encodeURIComponent(viewing.lakeName)}`);
              }} />
          )}
        </div>
      )}
    </div>
  );
}

export default InsightsHome;
