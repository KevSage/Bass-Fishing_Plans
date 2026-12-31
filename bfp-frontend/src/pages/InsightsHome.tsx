// src/pages/InsightsHome.tsx
//
// Insights (Dec 30 2026 redesign, ChatGPT screens 13–18): "start with an observation, inspect the
// underlying catches, then revisit the day in photos".
//   Overview  one plain-words finding when the history supports it (lib/insights/engine rules),
//             then catch rate, time on the water, All stats (the eight original views,
//             /insights/all) and the photo journal. Early logs get the journal first and a
//             note of how much more history patterns need.
//   Patterns  catches by water temperature, lure, color or time of day; tap a bar to select it,
//             see its top lure, and open those catches in the journal.
//   Journal   personal best, then every catch by month (with or without a photo).
// Lake and date filters apply to all three. Analysis is Pro; the journal is free.

import { useEffect, useMemo, useState } from "react";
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
  DATE_RANGES, eligible, groups, lakeOptions, lbOz, leadFinding, outingUnit, countOutings, personalBest, qualifies,
  readiness, scope, top, tripSummary, unitWord, type DateRange, type Dim, type Group,
} from "@/lib/insights/engine";
import { Camera, Chevron, ChevronDown, Clock, Close, Pin, Plus, Star } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

type Tab = "overview" | "patterns" | "journal";
type JournalFilter = { dim: Dim; key: string; label: string } | null;

const DIMS: { id: Dim; label: string; title: string }[] = [
  { id: "water", label: "Water temp", title: "Catches by water temperature" },
  { id: "lure", label: "Lure", title: "Catches by lure" },
  { id: "color", label: "Color", title: "Catches by color" },
  { id: "time", label: "Time", title: "Catches by time of day" },
];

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
const photoOf = (e: CatchEntry) => e.photoUrl || e.imageData || null;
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

/** dev: development only (/dev/insights), demo catches and trips without a server. */
export function InsightsHome({ dev }: { dev?: { entries: CatchEntry[]; sessions: import("@/lib/insights/engine").SessionRow[] } } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const shell = useNewShell();
  const member = useMemberStatus();
  const isActive = !!dev || member.isActive;
  const virtualLake = useMemo<ActiveLake>(() => ({ id: "upload-session", name: "Photo Upload", lat: 0, lng: 0 }), []);
  const catchLog = useCatchLog(virtualLake, { disableListView: true });
  const { isLoading, updateCatch, deleteCatch } = catchLog;
  const entries = dev ? dev.entries : catchLog.entries;
  const fetched = useFishSessions();
  const sessions = dev ? dev.sessions : fetched.sessions;

  const fromLake = (location.state as { lake?: string } | null)?.lake;
  const [tab, setTab] = useState<Tab>(fromLake ? "journal" : "overview");
  const [lake, setLake] = useState<string | null>(null);
  const [range, setRange] = useState<DateRange>("all");
  const [picker, setPicker] = useState<"lake" | "dates" | null>(null);
  const [dim, setDim] = useState<Dim>("water");
  const [sel, setSel] = useState<string | null>(null);
  const [jFilter, setJFilter] = useState<JournalFilter>(null);
  const [jCount, setJCount] = useState(24);
  const [viewing, setViewing] = useState<CatchEntry | null>(null);
  const [editing, setEditing] = useState(false);
  const [trips, setTrips] = useState(false);

  useEffect(() => (shell ? hideSharedHeader() : undefined), [shell]);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, trips]);

  const lakes = useMemo(() => lakeOptions(entries), [entries]);
  // Explore's "View all" for a lake opens its catches
  useEffect(() => {
    if (!fromLake || !lakes.length) return;
    const hit = lakes.find((l) => l.name.trim().toLowerCase() === fromLake.trim().toLowerCase());
    if (hit) setLake(hit.key);
  }, [fromLake, lakes]);

  const scoped = useMemo(() => scope(entries, lake, range), [entries, lake, range]);
  const unit = outingUnit(scoped);
  const outings = countOutings(scoped, unit);
  const ready = readiness(scoped);
  const finding = useMemo(() => (ready.ok ? leadFinding(scoped) : null), [scoped, ready.ok]);
  const tripInfo = useMemo(() => tripSummary(sessions, entries, lake, range), [sessions, entries, lake, range]);
  const pb = personalBest(scoped);
  const lakeName = lake ? lakes.find((l) => l.key === lake)?.name || "Lake" : "All lakes";
  const rangeLabel = DATE_RANGES.find((r) => r.id === range)!.label;

  const openPatterns = (d: Dim, key: string | null) => { setDim(d); setSel(key); setTab("patterns"); };
  const logCatch = () => catchLog.showForm();

  // ---------------------------------------------------------------- header + filters
  const head = (
    <>
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-lib__kicker">Your fishing log</div>
        <h1 className="c2-lib__title">Insights</h1>
      </header>
      <div className="c2-tabs c2-lib__tabs" role="tablist" aria-label="Insights">
        {(["overview", "patterns", "journal"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""}
            onClick={() => { setTab(t); if (t !== "journal") setJFilter(null); }}>{t.charAt(0).toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      {entries.length > 0 && (
        <div className="c2-ins__scope">
          <button className="c2-ins__lake" onClick={() => setPicker("lake")}><Pin size={20} /><span>{lakeName}</span><ChevronDown size={18} /></button>
          <button className="c2-ins__dates" onClick={() => setPicker("dates")}>{rangeLabel}<ChevronDown size={14} /></button>
        </div>
      )}
    </>
  );

  // ---------------------------------------------------------------- overview
  const emptyAll = (
    <div className="c2-ins__first">
      <Camera size={52} color="var(--lib-accent)" />
      <h2>Your journal starts here</h2>
      <p>Add a catch from your camera roll, or start a trip with Fish.</p>
      <button className="c2-btn c2-ins__primary" onClick={logCatch}><Plus size={18} /> Log your first catch</button>
      <button className="c2-btn c2-ins__secondary" onClick={() => openFishSheet(null)}>Start a trip</button>
      <div className="c2-detail__plan c2-ins__why">
        <div className="c2-detail__planlabel">Why log a trip?</div>
        <p>Even on a day without a bite, your time on the water helps calculate fish per hour.</p>
      </div>
      <h2 className="c2-detail__h2" style={{ alignSelf: "stretch", textAlign: "left", marginTop: 20 }}>What you'll see</h2>
      <p className="c2-detail__p" style={{ textAlign: "left" }}>See your photos and personal bests first. Patterns appear as you log more trips.</p>
    </div>
  );

  const recentPhotos = scoped.filter((e) => photoOf(e)).sort((a, b) => b.caughtAt.localeCompare(a.caughtAt)).slice(0, 3);
  const tripRows = (
    <div className="c2-acct-group">
      {tripInfo.rate != null && isActive && ready.ok && (
        <Row icon={<Clock size={22} />} label="Catch rate" value={`${tripInfo.rate.toFixed(2)} fish / hr`} onClick={() => setTrips(true)} />
      )}
      {tripInfo.trips > 0 && (
        <Row icon={<ClipIcon />} label="Trip history" value={`${Math.round(tripInfo.hours)} hr · ${tripInfo.trips} ${unitWord("trip", tripInfo.trips)}`} onClick={() => setTrips(true)} />
      )}
      {!ready.ok && pb && <Row icon={<Star size={22} />} label="Personal best" value={lbOz(Number(pb.weight))} onClick={() => setViewing(pb)} />}
      <Row icon={<BarsIcon />} label="All stats" value="8 views" onClick={() => navigate("/insights/all")} />
    </div>
  );

  const overview = entries.length === 0 ? emptyAll : (
    <>
      {scoped.length === 0 ? (
        <div className="c2-lib__empty"><h2>No catches here yet</h2><p>Nothing logged for {lakeName.toLowerCase() === "all lakes" ? "these dates" : `${lakeName} in this range`}.</p>
          <button className="c2-btn c2-ins__secondary" onClick={() => { setLake(null); setRange("all"); }}>Show all catches</button></div>
      ) : finding && isActive ? (
        <section className="c2-ins__finding">
          <div className="c2-lib__eyebrow">{scoped.length} fish · {outings} {unitWord(unit, outings)}</div>
          <h2 className="c2-ins__headline">{finding.headline}</h2>
          {finding.support && <p className="c2-detail__p">{finding.support}</p>}
          <div className="c2-ins__findrow">
            {finding.lure && <span className="c2-ins__findlure"><LureImage id={finding.lure.key} finish={finding.lure.color} size="small" /></span>}
            <button className="c2-ins__seepatterns" onClick={() => openPatterns(finding.dim, finding.group.key)}>See patterns <Chevron size={18} /></button>
          </div>
        </section>
      ) : (
        <section className="c2-ins__finding">
          <div className="c2-lib__eyebrow">{scoped.length} fish · {outings} {unitWord(unit, outings)}</div>
          <h2 className="c2-ins__headline">{scoped.length <= 6 ? `Your first ${scoped.length === 1 ? "catch" : `${scoped.length} catches`}` : "Your latest catches"}</h2>
          {recentPhotos.length > 0 && (
            <div className="c2-ins__strip">{recentPhotos.map((e) => (
              <button key={e.id} onClick={() => setViewing(e)} aria-label={`${shortDate(e)} catch`}><img src={photoOf(e)!} alt="" /></button>
            ))}</div>
          )}
          <Row icon={<Camera size={22} />} label="Open journal" value={`${scoped.length} ${scoped.length === 1 ? "catch" : "catches"}`} onClick={() => setTab("journal")} />
          {!isActive ? (
            <div className="c2-detail__plan"><div className="c2-detail__planlabel">Patterns are Pro</div>
              <p>Clarity Pro finds what your catches have in common: water temperature, lures, colors and time of day.</p></div>
          ) : !ready.ok ? (
            <div className="c2-detail__plan"><div className="c2-detail__planlabel">Building your history</div>
              <p>Patterns need at least 10 catches across 3 {unitWord(unit, 3)} in this view.
                {ready.needCatches > 0 ? ` Log ${ready.needCatches} more fish` : ""}{ready.needOutings > 0 ? `${ready.needCatches > 0 ? " across at least" : " Fish at least"} ${ready.needOutings} more ${unitWord(unit, ready.needOutings)}` : ""}.</p></div>
          ) : (
            <div className="c2-detail__plan"><div className="c2-detail__planlabel">No single pattern yet</div>
              <p>Your catches are spread out: nothing covers at least 5 fish across 3 {unitWord(unit, 3)}. Look through Patterns to see the spread.</p></div>
          )}
        </section>
      )}
      <div style={{ marginTop: 16 }}>{tripRows}</div>
      {finding && isActive && (
        <div className="c2-acct-flat"><Row icon={<Camera size={22} />} label="Photo journal" value={`${scoped.length} catches`} onClick={() => setTab("journal")} /></div>
      )}
      {!ready.ok && <button className="c2-btn c2-ins__primary" style={{ marginTop: 16 }} onClick={logCatch}><Plus size={18} /> Log a catch</button>}
    </>
  );

  // ---------------------------------------------------------------- patterns
  const dimGroups = groups(scoped, dim, unit);
  const el = eligible(scoped, dim);
  const excluded = scoped.length - el.length;
  const selected: Group | undefined = dimGroups.find((g) => g.key === sel) || [...dimGroups].sort((a, b) => b.count - a.count)[0];
  const shown = dim === "lure" || dim === "color" ? dimGroups.slice(0, 8) : dimGroups;
  const max = Math.max(1, ...shown.map((g) => g.count));
  const selQualifies = selected ? qualifies(selected, el, unit) : false;
  const topLure = selected && dim !== "lure" ? top(selected.catches, "lure") : null;
  const topColor = selected ? top(selected.catches.filter((e) => !topLure || e.lure?.trim().toLowerCase().replace(/[-\s]+/g, "_") === topLure.key), "color") : null;
  const caveat: Record<Dim, string> = {
    water: `${el.length} gauge reading${el.length === 1 ? "" : "s"}. This shows where you caught fish. Time fished in each range is unknown.`,
    lure: "This shows what you caught fish on. How long you fished each lure is unknown.",
    color: "This shows the colors you caught fish on. How long you fished each color is unknown.",
    time: "By each catch's local time. Time fished in each window is unknown.",
  };

  const patterns = !isActive ? (
    <div className="c2-lib__empty"><BarsIcon /><h2>Patterns are Pro</h2><p>See your catches by water temperature, lure, color and time of day.</p>
      <button className="c2-btn c2-ins__primary" onClick={() => navigate("/upgrade")}>Upgrade to Pro</button></div>
  ) : (
    <>
      <div className="c2-lib__chips" style={{ marginTop: 14 }}>
        {DIMS.map((d) => <button key={d.id} className={`c2-lib__chip${dim === d.id ? " is-on" : ""}`} aria-pressed={dim === d.id} onClick={() => { setDim(d.id); setSel(null); }}>{d.label}</button>)}
      </div>
      <h2 className="c2-detail__h2" style={{ marginTop: 18 }}>{DIMS.find((d) => d.id === dim)!.title}</h2>
      <p className="c2-ins__meta">
        {el.length} fish · {countOutings(el, unit)} {unitWord(unit, countOutings(el, unit))}
        {excluded > 0 ? ` · ${excluded} without ${dim === "water" ? "a water reading" : dim === "time" ? "a time" : `a ${dim}`}` : ""}
      </p>
      {shown.length === 0 ? (
        <p className="c2-detail__p">{dim === "water" ? "None of these catches has a measured water temperature yet. Readings come from USGS gauges on the same water." : "Nothing recorded for these catches yet."}</p>
      ) : (
        <div className="c2-ins__bars">
          {shown.map((g) => (
            <button key={g.key} className={`c2-ins__bar${selected?.key === g.key ? " is-on" : ""}`} onClick={() => setSel(g.key)} aria-pressed={selected?.key === g.key}>
              <span className="c2-ins__barlabel"><span>{g.label}</span><strong>{g.count} fish</strong></span>
              <span className="c2-ins__bartrack"><i style={{ width: `${(g.count / max) * 100}%` }} /></span>
            </button>
          ))}
        </div>
      )}
      {selected && (
        <>
          <div className="c2-detail__plan">
            <div className="c2-detail__planlabel">{selected.label} · {selected.count} fish · {selected.outings} {unitWord(unit, selected.outings)}</div>
            <p>{caveat[dim]}{!selQualifies ? " Too few fish across too few outings to call it a pattern yet." : ""}</p>
          </div>
          {(topLure || (dim === "lure" && topColor)) && (
            <div className="c2-ins__toplure">
              <div className="c2-row-between" style={{ alignItems: "baseline" }}>
                <h3>{dim === "lure" ? "Most-used color" : dim === "water" ? "Top lure in this range" : "Top lure"}</h3>
                <span className="c2-ins__meta">{dim === "lure" ? `${topColor!.count} of ${selected.count} fish` : `${topLure!.count} of ${selected.count} fish`}</span>
              </div>
              <div className="c2-detail__lurerow" style={{ marginTop: 6 }}>
                <span className="c2-detail__lurethumb"><LureImage id={dim === "lure" ? selected.key : topLure!.key} finish={topColor?.label} size="small" /></span>
                <span className="c2-detail__lurerowtext">
                  <strong>{dim === "lure" ? topColor!.label : topLure!.label}</strong>
                  {dim !== "lure" && topColor && <span>{topColor.label} on {topColor.count} of {topLure!.count}</span>}
                </span>
              </div>
            </div>
          )}
          <button className="c2-btn c2-ins__secondary" style={{ marginTop: 14 }}
            onClick={() => { setJFilter({ dim, key: selected.key, label: selected.label }); setJCount(24); setTab("journal"); }}>
            View {selected.count} {selected.count === 1 ? "catch" : "catches"}
          </button>
        </>
      )}
      {!ready.ok && scoped.length > 0 && (
        <div className="c2-detail__plan"><div className="c2-detail__planlabel">Building your history</div>
          <p>These are counts, not patterns yet. Patterns need at least 10 catches across 3 {unitWord(unit, 3)} in this view.</p></div>
      )}
    </>
  );

  // ---------------------------------------------------------------- journal
  const jList = useMemo(() => {
    const base = jFilter ? groups(scoped, jFilter.dim, unit).find((g) => g.key === jFilter.key)?.catches ?? [] : scoped;
    return [...base].sort((a, b) => b.caughtAt.localeCompare(a.caughtAt));
  }, [scoped, jFilter, unit]);
  const jPb = !jFilter ? pb : null;
  const months: [string, CatchEntry[]][] = [];
  for (const e of jList.slice(0, jCount)) {
    if (jPb && e.id === jPb.id && photoOf(jPb)) continue;
    const m = monthLabel(e);
    const last = months[months.length - 1];
    if (last && last[0] === m) last[1].push(e); else months.push([m, [e]]);
  }

  const journal = scoped.length === 0 && entries.length === 0 ? emptyAll : (
    <>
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
      {months.map(([m, list]) => (
        <section key={m}>
          <h2 className="c2-detail__h2" style={{ marginTop: 20 }}>{m}</h2>
          <div className="c2-ins__grid">
            {list.map((e) => (
              <button key={e.id} className="c2-ins__card" onClick={() => setViewing(e)}>
                {photoOf(e) ? <img src={photoOf(e)!} alt="" loading="lazy" />
                  : <span className="c2-ins__nophoto">{e.lure ? <LureImage id={e.lure.trim().toLowerCase().replace(/[-\s]+/g, "_")} size="small" /> : null}</span>}
                <strong>{Number(e.weight) > 0 ? lbOz(Number(e.weight)) : speciesLabel(e.species)}</strong>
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

  if (trips) {
    return (
      <div className={`c2 c2-lib c2-ins${shell ? " c2-lib--shell" : ""}`}>
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <button className="c2-detail__back" onClick={() => setTrips(false)}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Insights</button>
          <div className="c2-lib__kicker">Your trips</div>
          <h1 className="c2-lib__title">Trip history</h1>
        </header>
        <p className="c2-detail__p" style={{ marginTop: 10 }}>
          Trips logged with Fish{lake ? ` on ${lakeName}` : ""}: {tripInfo.trips} {unitWord("trip", tripInfo.trips)}, {Math.round(tripInfo.hours * 10) / 10} hours on the water
          {tripInfo.zeroCatchTrips ? `, ${tripInfo.zeroCatchTrips} without a fish` : ""}.
          {tripInfo.rate != null ? ` ${tripInfo.rate.toFixed(2)} fish per hour across them.` : ""} Catches logged outside Fish aren't counted here.
        </p>
        <div className="c2-acct-group" style={{ marginTop: 12 }}>
          {tripList.map((t) => (
            <div key={t.id} className="c2-acct-row">
              <span className="c2-acct-row__label c2-acct-row__label--stack">
                <span>{t.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · {t.lake}</span>
                <small>{t.hours < 1 ? `${Math.round(t.hours * 60)} min` : `${Math.round(t.hours * 10) / 10} hr`} · {t.fish} {t.fish === 1 ? "fish" : "fish"}</small>
              </span>
            </div>
          ))}
          {tripList.length === 0 && <p className="c2-detail__p" style={{ padding: "12px 0" }}>No completed Fish trips yet. Start one from the Fish tab.</p>}
        </div>
      </div>
    );
  }

  return (
    <div className={`c2 c2-lib c2-ins${shell ? " c2-lib--shell" : ""}`}>
      {head}
      {!dev && isLoading && entries.length === 0 ? <p className="c2-acct__loading">Loading your catches…</p>
        : tab === "overview" ? overview : tab === "patterns" ? patterns : journal}

      {picker === "lake" && (
        <Picker<string | null> title="Lake" value={lake} onPick={(v) => setLake(v)} onClose={() => setPicker(null)}
          options={[{ id: null, label: "All lakes", sub: `${entries.length} catches` }, ...lakes.map((l) => ({ id: l.key, label: l.name, sub: `${l.count} catches` }))]} />
      )}
      {picker === "dates" && (
        <Picker<DateRange> title="Dates" value={range} onPick={(v) => setRange(v)} onClose={() => setPicker(null)}
          options={DATE_RANGES.map((r) => ({ id: r.id, label: r.label }))} />
      )}

      <CatchLogModal {...catchLog} disableListView galleryOnly onDraftDone={() => catchLog.close()} />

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
                if (!confirm("Delete this catch? This can't be undone.")) return;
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
