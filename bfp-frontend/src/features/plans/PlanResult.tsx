// src/features/plans/PlanResult.tsx
//
// A generated plan (Clarity 2.0): Primary · Pivot · Timeline. Design from ChatGPT's plan board
// (Dec 30 2026, Kevin: "this is what I want"): the lead target as the title over a contour motif,
// the actual lure large on its dark surface, the lure name with labelled colour swatches, the
// first cast as a short cadence and one cue, a compact conditions row, then the plan's targets
// as rows with their contour icons. One tap on a target opens its Library entry (the full photo
// lives there). Why this works and Rod, reel and line open in place.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { LURE_CATALOG } from "@/data/lures";
import { getSwatchBackground } from "@/data/lure-colors";
import { LureImage, useLureImage } from "@/features/lures/LureImage";
import { LureSheet } from "@/features/lures/LureSheet";
import { TargetSheet } from "@/features/targets/TargetSheet";
import { ConditionsPro } from "@/features/conditions/ConditionsPro";
import { PlanSnapshotConditions } from "./PlanSnapshotConditions";
import { getAccount } from "@/lib/account-scope";
import { skyOf } from "@/lib/insights/engine";
import { seasonOf } from "@/lib/insights/journey";
import type { SimilarQuery } from "@/features/insights/ctx";
import { iconFor, targetFor } from "@/data/targets";
import { Overlay } from "@/design/Overlay";
import { Arrow, Chevron, ChevronDown, Drop, SunCloud, Wind } from "@/design/icons";
import { useLakeHome } from "@/lib/lake-home-api";
import { openFishSheet } from "@/lib/session/start-flow";
import { fishAction, hideSharedHeader } from "@/lib/shell-nav";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import contoursUrl from "@/assets/lake-contours.svg";
import {
  cap, firstCast, isForToday, leadTarget, lureId, pivotTrigger, progressionLine, sunNote, windowHours, windowLine,
  type Pattern, type Plan,
} from "@/features/plans/plan-view";

type Tab = "primary" | "pivot" | "timeline";
type Which = "primary" | "secondary";
type OpenTarget = { id: string; note?: string | null; which?: Which } | null;

/** shared: opened from someone else's link. The page reads the same, but the owner's actions
 *  (Back, Saved, Start fishing) give way to an invitation to plan your own trip. */
export function PlanResult({ plan, planUrl, lakeName, shared = false }: { plan: Plan; planUrl?: string; lakeName?: string; shared?: boolean }) {
  const navigate = useNavigate();
  const session = useSession();
  const fishing = sessionRunning(session) && !session.preview;
  const [tab, setTab] = useState<Tab>("primary");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [lure, setLure] = useState<{ id: string; which: Which } | null>(null);
  const [target, setTarget] = useState<OpenTarget>(null);
  const [conditions, setConditions] = useState(false);
  const name = lakeName || plan.conditions?.location_name || "Your plan";
  const today = isForToday(plan);
  const url = planUrl || plan.plan_url;
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const invite = useInvite();

  // This page has its own header (‹ lake, date, Saved, Share): the shared one steps aside
  useEffect(() => hideSharedHeader(), []);

  const share = async () => {
    if (!url) return;
    try {
      if (navigator.share) await navigator.share({ title: "Clarity plan", text: `My fishing plan for ${name}`, url });
      else await navigator.clipboard.writeText(url);
    } catch {
      /* cancelled */
    }
  };

  const fish = () => {
    if (fishing) { const a = fishAction(true); navigate(a.path, { state: a.state }); return; }
    const c = plan.conditions || {};
    openFishSheet(c.latitude != null ? { name, lat: c.latitude, lng: c.longitude } : null);
  };

  return (
    <div className="c2 c2-plan c2-plan--v2">
      <header className="c2-plan__head">
        <div className="c2-row-between" style={{ alignItems: "center" }}>
          {shared
            ? <span className="c2-plan__lake">{name}</span>
            : <button className="c2-plan__lake" onClick={() => navigate(-1)} aria-label={`Back from ${name} plan`}><span aria-hidden>‹</span> {name}</button>}
          {url && (
            <button className="c2-icon-btn c2-plan__share" onClick={share} aria-label="Share plan">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" /><polyline points="16 6 12 2 8 6" /><line x1="12" y1="2" x2="12" y2="15" />
              </svg>
            </button>
          )}
        </div>
        <div className="c2-plan__when">
          <span>{windowLine(plan)}</span>
          {!shared && url && <span className="c2-plan__saved"><span aria-hidden>✓</span> Saved</span>}
        </div>
        <div className="c2-tabs" role="tablist">
          {(["primary", "pivot", "timeline"] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>{cap(t)}</button>
          ))}
        </div>
      </header>

      <main className="c2-plan__body">
        {!shared && !fishing && planIsLive(plan) && !invite.dismissed && (
          <div className="c2-invite" role="region" aria-label="Track this trip">
            <div className="c2-row-between"><span className="c2-lib__eyebrow" style={{ margin: 0 }}>Track time and route</span>
              <button className="c2-invite__x" onClick={invite.dismiss} aria-label="Dismiss">×</button></div>
            <p>Record your fishing time and route, even on a slow day.</p>
            <button className="c2-btn c2-ins__primary" onClick={fish}>Start trip <Arrow /></button>
          </div>
        )}
        {tab === "timeline" ? (
          <TimelineTab plan={plan} onTarget={(id) => setTarget({ id })} />
        ) : (
          <PatternTab plan={plan} which={tab === "primary" ? "primary" : "secondary"} open={open} toggle={toggle}
            onLure={(id) => setLure({ id, which: tab === "primary" ? "primary" : "secondary" })}
            onTarget={(t) => setTarget(t ? { ...t, which: tab === "primary" ? "primary" : "secondary" } : t)}
            onConditions={() => setConditions(true)} />
        )}

        {!shared && (
          <button className="c2-simcard" onClick={() => navigate("/insights", { state: { similar: planSimilarQuery(plan, name) } })}>
            <span className="c2-lib__eyebrow" style={{ margin: 0 }}>Similar days · Pro</span>
            <strong>Your catches here on days like this</strong>
            <span>{planSimilarQuery(plan, name).season}{planSimilarQuery(plan, name).sky && planSimilarQuery(plan, name).sky !== "any" ? ` · ${(planSimilarQuery(plan, name).sky as string[]).join(" or ")}` : ""}</span>
            <Chevron size={18} />
          </button>
        )}

        <div className="c2-plan__end">
          {shared ? (
            <a className="c2-btn c2-btn--primary" href="/">Plan your own trip with Clarity <Arrow /></a>
          ) : today ? (
            <button className="c2-btn c2-btn--primary" onClick={fish}>{fishing ? "Back to fishing" : "Start fishing"} <Arrow /></button>
          ) : null}
        </div>
      </main>

      {lure && (() => {
        // The lure's page from a plan: the plan's cue, colour and targets ("In this plan")
        const p = plan[lure.which] || {};
        const cards = p.work_it_cards?.length ? p.work_it_cards.map((c) => c.name) : p.targets || [];
        return (
          <Overlay><LureSheet lureId={lure.id} onClose={() => setLure(null)} plan={{
            lake: name, slot: lure.which === "primary" ? "Primary" : "Pivot",
            note: p.first_cast?.cue || p.first_cast?.cadence || firstCast(p, leadTarget(plan, lure.which)),
            color: p.color_recommendations?.[0] || null, plastic: p.soft_plastic || null,
            targets: cards.map((n) => ({ name: n, id: targetFor(n)?.id ?? null })),
            onTarget: (id) => { const n = cards.find((c) => targetFor(c)?.id === id); setLure(null);
              setTarget({ id, which: lure.which, note: p.work_it_cards?.find((c) => c.name === n)?.how_to_fish ?? null }); },
          }} /></Overlay>
        );
      })()}
      {target && (() => {
        const p = target.which ? plan[target.which] || {} : null;
        return (
          <Overlay><TargetSheet targetId={target.id} note={target.note} onClose={() => setTarget(null)}
            slot={target.which ? (target.which === "primary" ? "Primary" : "Pivot") : undefined}
            planLure={p?.base_lure ? { id: lureId(p.base_lure), color: p.color_recommendations?.[0] || null, plastic: p.soft_plastic || null } : null}
            onLibrary={() => { setTarget(null); navigate("/lure-library?tab=targets"); }} /></Overlay>
        );
      })()}
      {conditions && <PlanConditions plan={plan} name={name} onClose={() => setConditions(false)} />}
    </div>
  );
}

/** How far the lure name and swatches may ride up onto the hero's lower fade, as a share of the
 *  hero's height: down to where the lure itself ends. The 3:2 art is cover-cropped to 2:1 (the
 *  middle 75% of its height shows) and scaled 1.06 about the centre. */
export function nameOverlap(bbox?: { y: number; h: number } | null): number {
  if (!bbox) return 0.12;
  const bottom = ((bbox.y + bbox.h - 0.5) / 0.75) * 1.06 + 0.5;
  return Math.round(Math.min(0.26, Math.max(0, 1 - bottom - 0.02)) * 1000) / 1000;
}

function Swatch({ color }: { color: string }) {
  return <span className="c2-plan__swatch"><i style={{ background: getSwatchBackground(color) }} />{cap(color)}</span>;
}

function PatternTab({ plan, which, open, toggle, onLure, onTarget, onConditions }: {
  plan: Plan; which: "primary" | "secondary"; open: Record<string, boolean>; toggle: (k: string) => void;
  onLure: (id: string) => void; onTarget: (t: OpenTarget) => void; onConditions: () => void;
}) {
  const p: Pattern = plan[which] || {};
  const target = leadTarget(plan, which);
  const id = lureId(p.base_lure);
  const lureName = (LURE_CATALOG[id]?.display_name || p.base_lure || "").split(" (")[0];
  const colors = (p.color_recommendations || []).slice(0, 2);
  const overlap = nameOverlap(useLureImage(id, colors[0], p.soft_plastic).art?.bbox);
  const ev = plan.strategy?.targets?.find((t) => t.target === target);
  const k = (s: string) => `${which}:${s}`;
  const primary = which === "primary";
  const entry = targetFor(target);
  const cast = firstCast(p, target);
  const eyebrow = primary ? "Start here" : p.switch_signal ? p.switch_signal : "When to switch";
  // The plan's own words for each target travel to its Library entry ("In this plan")
  const cards = p.work_it_cards?.length ? p.work_it_cards : (p.targets || []).map((n) => ({ name: n, how_to_fish: undefined }));
  const noteFor = (n: string) => cards.find((c) => c.name.toLowerCase() === n.toLowerCase())?.how_to_fish ?? null;
  return (
    <div className="c2-plan__pattern">
      <section className="c2-plan__lead">
        <img className="c2-plan__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-plan__eyebrow">{eyebrow}</div>
        {entry ? (
          <button className="c2-plan__titlebtn" onClick={() => onTarget({ id: entry.id, note: target ? noteFor(target) : null })}
            aria-label={`${cap(target)}. Target details`}>
            <h1 className="c2-plan__title">{cap(target)}</h1>
          </button>
        ) : <h1 className="c2-plan__title">{cap(target)}</h1>}
        {plan.strategy && !plan.strategy.has_mapped_targets && primary && (
          <p className="c2-caption" style={{ margin: "4px 0 0" }}>No mapped targets yet. Here's what to look for.</p>
        )}
        {ev?.evidence === "identified" && (
          <span className="c2-chip c2-chip--home" style={{ marginTop: 6 }}>
            Saved waypoint{ev.waypoints?.length ? `: ${ev.waypoints.join(", ")}` : ""}
          </span>
        )}
        {!primary && !p.switch_signal && pivotTrigger(plan) && <p className="c2-plan__triggerline">{pivotTrigger(plan)}</p>}
      </section>

      <button className="c2-plan__lurehero" onClick={() => onLure(id)} aria-label={`${lureName}. Lure details`}>
        <LureImage id={id} finish={colors[0]} plastic={p.soft_plastic} className="c2-plan__lureimg" tagClassName="c2-lure-example c2-lure-example--hero" />
      </button>
      <div className="c2-plan__lureinfo" style={{ "--lure-overlap": overlap } as CSSProperties}>
        <button className="c2-plan__lurename" onClick={() => onLure(id)} aria-label={`${lureName}. Lure details`}>
          {lureName} <Chevron size={22} />
        </button>
        {colors.length > 0 && <div className="c2-plan__swatches">{colors.map((c) => <Swatch key={c} color={c} />)}</div>}
      </div>

      {(p.first_cast?.cadence || cast) && (
        <section className="c2-plan__cast">
          <div className="c2-plan__label">{primary ? "First cast" : "Next cast"}</div>
          {p.first_cast?.cadence ? (
            <>
              <p className="c2-plan__cadence">{p.first_cast.cadence}</p>
              {p.first_cast.cue && <p className="c2-plan__cue">{p.first_cast.cue}</p>}
            </>
          ) : <p className="c2-plan__cue">{cast}</p>}
        </section>
      )}

      <ConditionsRow plan={plan} onOpen={onConditions} />

      {cards.length > 0 && (
        <section className="c2-plan__targets" aria-label="Targets">
          <h2 className="c2-plan__h2">Targets</h2>
          {cards.map((c) => {
            const te = targetFor(c.name);
            const icon = iconFor(c.name);
            const saved = plan.strategy?.targets?.find((t) => t.target.toLowerCase() === c.name.toLowerCase())?.evidence === "identified";
            const inner = (
              <>
                {icon ? <img className="c2-plan__ticon" src={icon} alt="" /> : <span className="c2-plan__ticon c2-plan__ticon--none" />}
                <span className="c2-plan__tname">{cap(c.name)}{saved && <em>Saved waypoint</em>}</span>
                {te && <Chevron size={20} color="var(--muted)" />}
              </>
            );
            return te ? (
              <button key={c.name} className="c2-plan__trow" onClick={() => onTarget({ id: te.id, note: c.how_to_fish ?? null })}
                aria-label={`${cap(c.name)}. Target details`}>{inner}</button>
            ) : <div key={c.name} className="c2-plan__trow">{inner}</div>;
          })}
        </section>
      )}

      <div>
        <Row title="Why this works" on={!!open[k("why")]} onClick={() => toggle(k("why"))}>
          {[p.why_this_works, p.pattern_summary, p.strategy].filter(Boolean).map((t, i) => (
            <p key={i} style={{ lineHeight: 1.45, margin: "0 0 10px" }}>{t}</p>
          ))}
          {cast && p.first_cast?.cadence && <p style={{ lineHeight: 1.45, margin: "0 0 10px" }}>{cast}</p>}
          {(p.color_recommendations?.length ?? 0) > 2 && (
            <div className="c2-plan__swatches" style={{ padding: 0 }}>{p.color_recommendations!.slice(2).map((c) => <Swatch key={c} color={c} />)}</div>
          )}
        </Row>
        <Row title="Rod, reel and line" on={!!open[k("gear")]} onClick={() => toggle(k("gear"))}>
          {p.gear && ([["Rod", p.gear.rod], ["Reel", p.gear.reel], ["Line", p.gear.line]] as const).filter(([, v]) => v).map(([lab, v]) => (
            <div key={lab} className="c2-plan__gear"><span>{lab}</span><span>{v}</span></div>
          ))}
          {p.soft_plastic && <p style={{ margin: "8px 0 0" }}><strong>Plastic:</strong> {p.soft_plastic}{p.soft_plastic_why ? ` · ${p.soft_plastic_why}` : ""}</p>}
          {p.trailer && <p style={{ margin: "8px 0 0" }}><strong>Trailer:</strong> {p.trailer}{p.trailer_why ? ` · ${p.trailer_why}` : ""}</p>}
          {p.gear?.note && <p className="c2-caption" style={{ marginTop: 8, lineHeight: 1.45 }}>{p.gear.note}</p>}
        </Row>
      </div>
    </div>
  );
}

/** Water and wind from when the plan was made, and Conditions for the lake (while the trip is
 *  still ahead or under way; a finished trip keeps its snapshot and no live forecast). */
function ConditionsRow({ plan, onOpen }: { plan: Plan; onOpen: () => void }) {
  const c = plan.conditions || {};
  const water = typeof c.estimated_water_temp_f === "number" ? c.estimated_water_temp_f : typeof c.water_temp_f === "number" ? c.water_temp_f : null;
  const estimated = c.estimated_water_temp_f != null && c.water_temp_f == null;
  const wind = typeof c.wind_mph === "number" ? c.wind_mph : typeof c.wind_speed === "number" ? c.wind_speed : null;
  const live = planIsLive(plan);
  if (water == null && wind == null) return null;
  return (
    <div className="c2-plan__cond">
      {water != null && (
        <div className="c2-plan__condcell"><Drop size={22} /><span><small>Water</small>{estimated ? "~" : ""}{Math.round(water)}°F</span></div>
      )}
      {wind != null && (
        <div className="c2-plan__condcell"><Wind size={22} /><span><small>{c.wind_direction || "Wind"}</small>{Math.round(wind)} mph</span></div>
      )}
      <button className="c2-plan__condlink" onClick={onOpen}><SunCloud size={24} /> {live ? "Conditions" : "At plan time"} <Chevron size={18} /></button>
    </div>
  );
}

/** Live conditions while the trip is ahead or under way; otherwise (or for plans made before they
 *  carried their lake) the conditions saved with the plan. Never "Loading…" forever. */
function PlanConditions({ plan, name, onClose }: { plan: Plan; name: string; onClose: () => void }) {
  const c = plan.conditions || {};
  const canLive = planIsLive(plan) && !!c.lake_key && c.latitude != null && c.longitude != null;
  const home = useLakeHome(canLive ? c.lake_key : null, name, c.latitude, c.longitude, canLive);
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (!canLive) return; const t = window.setTimeout(() => setSlow(true), 12000); return () => window.clearTimeout(t); }, [canLive]);
  if (!canLive) return <PlanSnapshotConditions plan={plan} name={name} onClose={onClose} />;
  if (!home.data && (home.error || slow)) {
    return <PlanSnapshotConditions plan={plan} name={name} onClose={onClose} note="Live conditions aren't loading right now, so these are the ones saved with your plan." />;
  }
  if (!home.data) {
    return (
      <Overlay>
        <div className="c2-sheet-backdrop" onClick={onClose} role="dialog" aria-label="Conditions">
          <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
            <p className="c2-muted" style={{ margin: 0 }}>Loading conditions…</p>
          </div>
        </div>
      </Overlay>
    );
  }
  return <ConditionsPro data={home.data} lakeName={name} onClose={onClose} />;
}

/** The trip is still ahead or under way. A plan without a window counts only on its trip date. */
function planIsLive(plan: Plan, now = new Date()): boolean {
  const w = plan.strategy?.window || plan.conditions?.fishing_window;
  if (w?.start && w?.end) return isForToday(plan, now) || new Date(w.start).getTime() > now.getTime();
  const d = String(plan.conditions?.trip_date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return d >= today;
}

function TimelineTab({ plan, onTarget }: { plan: Plan; onTarget: (id: string) => void }) {
  const lines = useMemo(() => (plan.day_progression || []).map(progressionLine), [plan]);
  const steps = plan.strategy?.timeline || [];
  const lureAt = (when: string) => steps.find((s) => s.label === when)?.lure || null;
  const targetAt = (when: string) => steps.find((s) => s.label === when)?.target || null;
  const sun = sunNote(plan);
  const end = steps.find((s) => s.kind === "end");
  return (
    <div className="c2-stack" style={{ gap: 12 }}>
      <h1 className="c2-plan__title">{windowHours(plan) || "Your day"}</h1>
      {sun && <div className="c2-caption">{sun}</div>}
      <ol className="c2-timeline">
        {lines.map((l, i) => {
          const id = lureAt(l.when) ? lureId(lureAt(l.when)!) : null;
          const tName = targetAt(l.when);
          const te = targetFor(tName);
          const icon = iconFor(tName);
          return (
            <li key={i}>
              <span className="c2-timeline__dot" />
              <div className="c2-timeline__when">{l.when}</div>
              <p style={{ lineHeight: 1.45, margin: "2px 0 0" }}>{l.text}</p>
              {(id || (te && icon)) && (
                <div className="c2-timeline__media">
                  {te && icon && (
                    <button className="c2-timeline__target" onClick={() => onTarget(te.id)} aria-label={`${cap(tName)}. Target details`}>
                      <img src={icon} alt="" /><em>{cap(tName)}</em>
                    </button>
                  )}
                  {id && <LureImage id={id} className="c2-timeline__lure" size="small" />}
                </div>
              )}
            </li>
          );
        })}
        {end && (
          <li><span className="c2-timeline__dot" /><div className="c2-timeline__when">{end.label} · Wrap up</div></li>
        )}
      </ol>
      <p className="c2-caption" style={{ lineHeight: 1.45 }}>Times are checkpoints, not orders. If a pattern is producing, keep fishing it.</p>
    </div>
  );
}

function Row({ title, on, onClick, children }: { title: string; on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <div className="c2-plan__row">
      <button className="c2-row-between" style={{ width: "100%", minHeight: 52 }} onClick={onClick} aria-expanded={on}>
        <span className="c2-list-row__title">{title}</span>
        {on ? <ChevronDown color="var(--muted)" /> : <Chevron color="var(--muted)" />}
      </button>
      {on && <div className="c2-plan__rowbody">{children}</div>}
    </div>
  );
}

/** "Track time and route · Start trip": shown until the angler closes it, remembered per account. */
function useInvite() {
  const key = `bc_trip_invite_dismissed:${getAccount() || "anon"}`;
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  return { dismissed, dismiss: () => { setDismissed(true); try { localStorage.setItem(key, "1"); } catch { /* optional */ } } };
}

/** Similar days for this plan: its lake, the season of its date and the forecast sky. */
function planSimilarQuery(plan: Plan, name: string): SimilarQuery {
  const c = plan.conditions || {};
  const date = String(c.trip_date || "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  const sky = skyOf(c.sky_condition || c.cloud_cover || null);
  return {
    lake: c.lake_key ? String(c.lake_key).toLowerCase() : null, lakeName: c.location_name || name,
    season: seasonOf(date).name, sky: sky ? [sky] : null,
    label: `${new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · Forecast`, from: "plan",
  };
}
