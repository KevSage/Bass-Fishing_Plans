// src/features/plans/PlanResult.tsx
//
// A generated plan (Clarity 2.0): Primary · Pivot · Timeline. Primary leads with the target
// and the first cast; Pivot with what should make you switch; Timeline with the window's
// checkpoints. Everything else (all three targets, the full explanation, colors, rod/reel/
// line) opens in place. No weather dashboard: conditions live in Conditions; the reasoning
// that ties conditions to tactics stays in Why this works.

import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LURE_CATALOG } from "@/data/lures";
import { darkLurePhoto } from "@/data/lure-photos";
import { getSwatchBackground } from "@/data/lure-colors";
import { LureSheet } from "@/features/lures/LureSheet";
import { TargetSheet } from "@/features/targets/TargetSheet";
import { photoFor, photoStyle, targetFor } from "@/data/targets";
import { Overlay } from "@/design/Overlay";
import { Arrow, Chevron, ChevronDown } from "@/design/icons";
import { openFishSheet } from "@/lib/session/start-flow";
import { fishAction } from "@/lib/shell-nav";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import {
  cap, firstCast, isForToday, leadTarget, lureId, pivotTrigger, progressionLine, sunNote, windowHours, windowLine,
  type Pattern, type Plan,
} from "@/features/plans/plan-view";

type Tab = "primary" | "pivot" | "timeline";

/** shared: opened from someone else's link. The page reads the same, but the owner's actions
 *  (Back, Start fishing, saved in Plans) give way to an invitation to plan your own trip. */
export function PlanResult({ plan, planUrl, lakeName, shared = false }: { plan: Plan; planUrl?: string; lakeName?: string; shared?: boolean }) {
  const navigate = useNavigate();
  const session = useSession();
  const fishing = sessionRunning(session) && !session.preview;
  const [tab, setTab] = useState<Tab>("primary");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [lure, setLure] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const name = lakeName || plan.conditions?.location_name || "Your plan";
  const today = isForToday(plan);
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  const share = async () => {
    const url = planUrl || plan.plan_url;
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
    <div className="c2 c2-plan">
      <header className="c2-plan__head">
        <div className="c2-row-between">
          {shared
            ? <span className="c2-plan__sharedname">{name}</span>
            : <button className="c2-link" onClick={() => navigate(-1)} aria-label="Back">‹ {name}</button>}
          {(planUrl || plan.plan_url) && <button className="c2-link" onClick={share}>Share</button>}
        </div>
        <div className="c2-caption">{windowLine(plan)}</div>
        <div className="c2-tabs" role="tablist">
          {(["primary", "pivot", "timeline"] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>{cap(t)}</button>
          ))}
        </div>
      </header>

      <main className="c2-plan__body">
        {tab === "timeline" ? (
          <TimelineTab plan={plan} onTarget={setTarget} />
        ) : (
          <PatternTab plan={plan} which={tab === "primary" ? "primary" : "secondary"} open={open} toggle={toggle} onLure={setLure} onTarget={setTarget} />
        )}
      </main>

      <footer className="c2-plan__foot">
        {shared ? (
          <a className="c2-btn c2-btn--primary" href="/">Plan your own trip with Clarity <Arrow /></a>
        ) : today ? (
          <button className="c2-btn c2-btn--primary" onClick={fish}>{fishing ? "Back to fishing" : "Start fishing"} <Arrow /></button>
        ) : (
          <button className="c2-btn c2-btn--outline" onClick={() => navigate("/plans")}>Done · saved in Plans</button>
        )}
      </footer>

      {lure && <Overlay><LureSheet lureId={lure} onClose={() => setLure(null)} /></Overlay>}
      {target && <Overlay><TargetSheet targetId={target} onClose={() => setTarget(null)}
        onLibrary={() => { setTarget(null); navigate("/lure-library?tab=targets"); }} /></Overlay>}
    </div>
  );
}

function PatternTab({ plan, which, open, toggle, onLure, onTarget }: {
  plan: Plan; which: "primary" | "secondary"; open: Record<string, boolean>; toggle: (k: string) => void; onLure: (id: string) => void;
  onTarget: (id: string) => void;
}) {
  const p: Pattern = plan[which] || {};
  const target = leadTarget(plan, which);
  const id = lureId(p.base_lure);
  const photo = darkLurePhoto(id) || LURE_CATALOG[id]?.image;
  const lureName = (LURE_CATALOG[id]?.display_name || p.base_lure || "").split(" (")[0];
  const color = p.color_recommendations?.[0];
  const ev = plan.strategy?.targets?.find((t) => t.target === target);
  const k = (s: string) => `${which}:${s}`;
  const primary = which === "primary";
  // The hero: the lead target's example photo behind the heading (Dec 30 2026)
  const entry = targetFor(target);
  const ph = photoFor(target);
  const targetBtn = (big: boolean) => entry ? (
    <button className={big ? "c2-plan__herotitle" : "c2-plan__herotarget"} onClick={() => onTarget(entry.id)} aria-label={`${cap(target)}. Target details`}>
      {big ? <h1 className="c2-plan__title">{cap(target)}</h1> : <span>Target: <strong>{cap(target)}</strong></span>}
      <Chevron size={big ? 24 : 18} />
    </button>
  ) : big ? <h1 className="c2-plan__title">{cap(target)}</h1> : target ? <span className="c2-plan__herotarget">Target: <strong>{cap(target)}</strong></span> : null;
  return (
    <div className="c2-stack" style={{ gap: 14 }}>
      <div className={`c2-plan__hero${ph ? "" : " is-plain"}`} style={ph ? photoStyle(ph) : undefined}>
        {ph && <span className="c2-target-example">Example photo</span>}
        <div className="c2-plan__herobody">
          <div className="c2-micro" style={{ color: "var(--cyan)" }}>{primary ? "Start here" : "When to switch"}</div>
          {primary ? (
            <>
              {plan.strategy && !plan.strategy.has_mapped_targets && (
                <p className="c2-caption c2-plan__herocap">No mapped targets yet. Here's what to look for.</p>
              )}
              {targetBtn(true)}
              {ev?.evidence === "identified" && (
                <span className="c2-chip c2-chip--home" style={{ marginTop: 4 }}>
                  Saved waypoint{ev.waypoints?.length ? `: ${ev.waypoints.join(", ")}` : ""}
                </span>
              )}
            </>
          ) : (
            <>
              <p className="c2-plan__trigger">{pivotTrigger(plan)}</p>
              {targetBtn(false)}
            </>
          )}
        </div>
      </div>

      <button className="c2-plan__lure" onClick={() => onLure(id)} aria-label={`${lureName}. Lure details`}>
        {photo && <img src={photo} alt="" />}
        <span className="c2-plan__lurename">{lureName} <Chevron size={20} /></span>
        {color && (
          <span className="c2-plan__color"><span className="c2-dot" style={{ background: getSwatchBackground(color) }} />{cap(color)}</span>
        )}
      </button>

      {firstCast(p, target) && (
        <div>
          <div className="c2-micro" style={{ color: "var(--blue)" }}>{primary ? "First cast" : "Next cast"}</div>
          <p style={{ lineHeight: 1.5, margin: "4px 0 0" }}>{firstCast(p, target)}</p>
        </div>
      )}

      <div>
        <Row title="Targets" on={!!open[k("targets")]} onClick={() => toggle(k("targets"))}>
          {(p.work_it_cards || []).map((c) => {
            const e = plan.strategy?.targets?.find((t) => t.target.toLowerCase() === c.name.toLowerCase());
            const te = targetFor(c.name);
            const cp = photoFor(c.name);
            const head = (
              <>
                <strong>{cap(c.name)}</strong>
                {e?.evidence === "identified" && <span className="c2-plan__wpbadge">Saved waypoint</span>}
                {te && <Chevron size={18} />}
              </>
            );
            return (
              <div key={c.name} className="c2-plan__card c2-plan__tcard">
                {cp ? (
                  <button className="c2-plan__strip" style={photoStyle(cp)} onClick={() => te && onTarget(te.id)} aria-label={`${cap(c.name)}. Target details`}>
                    <span className="c2-plan__striphead">{head}</span>
                  </button>
                ) : (
                  <div className="c2-row-between" style={{ padding: "10px 12px 0" }}>{head}</div>
                )}
                <div className="c2-plan__tcardbody">
                  {c.definition && <p className="c2-caption" style={{ margin: "0 0 6px" }}>{c.definition}</p>}
                  {c.how_to_fish && <p style={{ lineHeight: 1.5, margin: 0 }}>{c.how_to_fish}</p>}
                </div>
              </div>
            );
          })}
        </Row>
        <Row title="Why this works" on={!!open[k("why")]} onClick={() => toggle(k("why"))}>
          {[p.why_this_works, p.pattern_summary, p.strategy].filter(Boolean).map((t, i) => (
            <p key={i} style={{ lineHeight: 1.55, margin: "0 0 10px" }}>{t}</p>
          ))}
          {(p.color_recommendations?.length ?? 0) > 1 && (
            <div className="c2-stack" style={{ gap: 6 }}>
              <div className="c2-micro">Colors</div>
              {p.color_recommendations!.map((c) => (
                <span key={c} className="c2-plan__color"><span className="c2-dot" style={{ background: getSwatchBackground(c) }} />{cap(c)}</span>
              ))}
            </div>
          )}
        </Row>
        <Row title="Rod, reel and line" on={!!open[k("gear")]} onClick={() => toggle(k("gear"))}>
          {p.gear && ([["Rod", p.gear.rod], ["Reel", p.gear.reel], ["Line", p.gear.line]] as const).filter(([, v]) => v).map(([lab, v]) => (
            <div key={lab} className="c2-row-between" style={{ padding: "6px 0", gap: 12 }}>
              <span className="c2-muted">{lab}</span><span style={{ textAlign: "right", fontWeight: 600 }}>{v}</span>
            </div>
          ))}
          {p.soft_plastic && <p style={{ margin: "8px 0 0" }}><strong>Plastic:</strong> {p.soft_plastic}{p.soft_plastic_why ? ` · ${p.soft_plastic_why}` : ""}</p>}
          {p.trailer && <p style={{ margin: "8px 0 0" }}><strong>Trailer:</strong> {p.trailer}{p.trailer_why ? ` · ${p.trailer_why}` : ""}</p>}
          {p.gear?.note && <p className="c2-caption" style={{ marginTop: 8, lineHeight: 1.5 }}>{p.gear.note}</p>}
        </Row>
      </div>
    </div>
  );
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
          const img = id ? darkLurePhoto(id) || LURE_CATALOG[id]?.image : null;
          const tName = targetAt(l.when);
          const te = targetFor(tName);
          const tp = photoFor(tName);
          return (
            <li key={i}>
              <span className="c2-timeline__dot" />
              <div className="c2-timeline__when">{l.when}</div>
              <p style={{ lineHeight: 1.5, margin: "2px 0 0" }}>{l.text}</p>
              {(img || (te && tp)) && (
                <div className="c2-timeline__media">
                  {te && tp && (
                    <button className="c2-timeline__target" onClick={() => onTarget(te.id)} aria-label={`${cap(tName)}. Target details`}>
                      <span style={photoStyle(tp)} /><em>{cap(tName)}</em>
                    </button>
                  )}
                  {img && <img className="c2-timeline__lure" src={img} alt="" />}
                </div>
              )}
            </li>
          );
        })}
        {end && (
          <li><span className="c2-timeline__dot" /><div className="c2-timeline__when">{end.label} · Wrap up</div></li>
        )}
      </ol>
      <p className="c2-caption" style={{ lineHeight: 1.5 }}>Times are checkpoints, not orders. If a pattern is producing, keep fishing it.</p>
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
