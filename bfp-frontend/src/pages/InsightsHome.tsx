// src/pages/InsightsHome.tsx
//
// Insights (Dec 30 2026 redesign, ChatGPT screens 13–18; Dec 31 stats + Journey boards 01–27).
//   Overview  your numbers, latest catches, records, lakes, Journey and trips (OverviewPage).
//   Patterns  (Pro) the strongest pattern and every topic's answer (PatternsHome), then one topic
//             at a time (PatternsView), plus Match conditions and Similar days.
//   Journal   personal best, then every catch by month (with or without a photo).
// Sub-pages (numbers, lakes, a lake, records, best day, match conditions, journey, trips) open on a
// stack; Back restores the page and scroll. Lake and date filters apply everywhere. History and
// Journey are free; analysis is Pro (Kevin, Dec 31: "keep Journey free, sell the next decision").

import { lbOz } from "@/lib/weight";
import { inches, lengthOf, longest, sizeText } from "@/lib/bag";
import { MediaBadge } from "@/features/highlights/CatchMedia";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useCatchLog, CatchDetailView, CatchFormView, CatchLogModal, type ActiveLake, type CatchEntry } from "@/components/CatchLog";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { useNewShell } from "@/hooks/useNewShell";
import { hideSharedHeader, mapHome } from "@/lib/shell-nav";
import { openFishSheet } from "@/lib/session/start-flow";
import { localDateKey } from "@/lib/catch-dates";
import { lureDisplayName } from "@/data/lures";
import { LureImage } from "@/features/lures/LureImage";
import { useFishSessions } from "@/lib/insights/sessions";
import {
  DATE_RANGES, NO_CONDITIONS, lakeOptions, lakeStats, outingUnit, personalBest, scope, tripSummary, unitWord, type Conditions, type DateRange, type Dim,
} from "@/lib/insights/engine";
import { nextMilestone, seasonOf, storyIn } from "@/lib/insights/journey";
import { dayOuting, withoutOutings } from "@/lib/insights/similar";
import { tripOfCatch, useTrips } from "@/lib/insights/trips";
import { PlanCatches, PlanComparisonsPage, TripRecap, TripsView } from "@/features/insights/TripViews";
import { SimilarDaysPage } from "@/features/insights/SimilarDays";
import type { Ctx, JournalFilter, SimilarQuery, Sub } from "@/features/insights/ctx";
import { ScopeBar, longDate, lureId as toLureId } from "@/features/insights/parts";
import { BestDayPage, LakePage, LakesPage, NumbersPage, RecordsPage } from "@/features/insights/StatsPages";
import { OverviewPage } from "@/features/insights/OverviewPage";
import { PatternsHome, PatternsPro } from "@/features/insights/PatternsHome";
import { PatternsView } from "@/features/insights/PatternsView";
import { MatchConditions } from "@/features/insights/MatchConditions";
import { JourneyPage } from "@/features/insights/JourneyPage";
import { LureSheet } from "@/features/lures/LureSheet";
import { Overlay } from "@/design/Overlay";
import { Camera, Chevron, Close, Plus, Star } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

type Tab = "overview" | "patterns" | "journal";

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
export function InsightsHome({ dev }: { dev?: { entries: CatchEntry[]; sessions: import("@/lib/insights/engine").SessionRow[]; free?: boolean } } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const shell = useNewShell();
  const member = useMemberStatus();
  const isPro = dev ? !dev.free : !!member.isActive;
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
  const topicsScroll = useRef(0);   // where you were on Patterns' front page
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
  const openPatterns = (d: Dim, key: string | null = null) => { topicsScroll.current = 0; setDim(d); setSel(key); toTab("patterns"); window.scrollTo(0, 0); };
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
      <header className="c2-lib__head c2-ins__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <h1 className="c2-lib__title">Insights</h1>
        {entries.length > 0 && <button className="c2-ins__add" onClick={logCatch} aria-label="Add a past catch from a photo or video"><Plus size={18} /> Add</button>}
      </header>
      <div className="c2-tabs c2-lib__tabs" role="tablist" aria-label="Insights">
        {(["overview", "patterns", "journal"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""}
            onClick={() => { if (t === "patterns") { setDim(null); setSel(null); } toTab(t); if (t !== "journal") setJFilter(null); }}>{t.charAt(0).toUpperCase() + t.slice(1)}</button>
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

  const latest = useMemo(() => storyIn(entries, lake, range)[0] ?? null, [entries, lake, range]);
  const next = useMemo(() => nextMilestone(entries), [entries]);

  const journeyLine = latest ? { title: latest.milestones[0].title, detail: [longDate(latest.catch), latest.milestones[0].detail].filter(Boolean).join(" · ") }
    : next ?? { title: "Your journey", detail: "View your milestones" };

  const overview = entries.length === 0 ? emptyAll : scoped.length === 0 ? (
    <div className="c2-lib__empty"><h2>No catches here yet</h2><p>Nothing logged for {lake ? `${lakeName} in this range` : "these dates"}.</p>
      <button className="c2-btn c2-ins__secondary" onClick={() => { setLake(null); setRange("all"); }}>Show all catches</button></div>
  ) : (
    <OverviewPage ctx={ctx} trips={tripInfo} journey={journeyLine} onTripHistory={() => { setJournalMode("trips"); toTab("journal"); }} />
  );

  // ---------------------------------------------------------------- patterns
  const findSimilar = () => {
    const q = similarFromOverview();
    if (!q.lakeName) { setPicker("lake"); return; }
    push({ kind: "similar", query: q });
  };
  const backToTopics = () => {
    setDim(null); setSel(null);
    requestAnimationFrame(() => window.scrollTo(0, topicsScroll.current));
  };
  const patterns = !isPro ? <PatternsPro ctx={ctx} onOverview={() => toTab("overview")} />
    : dim ? <PatternsView key={dim} ctx={ctx} dim={dim} onBack={backToTopics} sel={sel} setSel={setSel} />
    : <PatternsHome ctx={ctx} onSimilar={findSimilar} onTopic={(d, key = null) => { topicsScroll.current = window.scrollY; setDim(d); setSel(key); window.scrollTo(0, 0); }}
        onFilters={lake || range !== "all" ? () => setPicker(lake ? "lake" : "dates") : null} />;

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
