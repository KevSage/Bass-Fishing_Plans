// src/features/fish/FishPlanSheet.tsx
//
// Plan in Fish Mode (boards 05/06; in the Fish drawer from the lure row, board 08): a quick reference of this lake's plan (Primary ·
// Pivot · Timeline), View full plan, Switch plan, New plan. Opening, previewing or
// building a plan never changes the session or the Cast Guide target. Plans are Pro.

import { Fragment, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { useLakeHome } from "@/lib/lake-home-api";
import { waterKey, type Water } from "@/lib/my-waters";
import { recordPlanOpen } from "@/lib/session/session-service";
import { useSession } from "@/lib/session/useSession";
import { BuildPlanSheet } from "@/features/plans/BuildPlanSheet";
import { dayText, windowText } from "@/features/plans/plan-list";
import { cap, firstCast, leadTarget, lureId, progressionLine, type Plan } from "@/features/plans/plan-view";
import { LureImage } from "@/features/lures/LureImage";
import { LureSheet } from "@/features/lures/LureSheet";
import { TargetSheet } from "@/features/targets/TargetSheet";
import { iconFor, targetFor } from "@/data/targets";
import { pickPlan, setSetup, useFishPlan } from "./fish-plan";
import { FishSheetFrame } from "./FishSheets";
import { LURE_CATALOG } from "@/data/lures";
import { Overlay } from "@/design/Overlay";
import { Chevron } from "@/design/icons";
import { isArchived, planTitle, sessionWater } from "./fish-view";
import { tripOf } from "@/lib/spot-here";

type Tab = "primary" | "pivot" | "timeline";

export function FishPlanSheet({ onClose, devPro = false }: { onClose: () => void; devPro?: boolean }) {
  const s = useSession();
  const navigate = useNavigate();
  const { status, loading: statusLoading } = useMemberStatus();
  const pro = !!status?.is_member || (import.meta.env.DEV && devPro);   // devPro: /dev/fish preview only
  const lakeName = s.identity?.lakeName || "";
  const water = useMemo(() => sessionWater(s.identity, s.lastFix), [s.identity, s.lastFix?.lat, s.lastFix?.lng]);
  const fp = useFishPlan(tripOf(s).key, lakeName, pro);
  const [switching, setSwitching] = useState(false);
  const [building, setBuilding] = useState(false);
  const [tab, setTab] = useState<Tab>(fp.setup === "pivot" ? "pivot" : "primary");
  const [lure, setLure] = useState<{ id: string; color: string | null } | null>(null);
  const [target, setTarget] = useState<{ id: string; slot: "Primary" | "Pivot"; lure: string; color: string | null } | null>(null);
  const row = fp.row;

  const openFull = () => {
    if (!row || !fp.token || fp.cached) return;
    if (!s.preview) recordPlanOpen(row.id, row.generation_date);
    navigate(`/plan?token=${fp.token}&owner=1`);
  };

  if (building && water) return <BuilderFor water={water} onClose={() => setBuilding(false)} />;

  const links = pro && !switching && (
    <div className="c2-row-between c2-fplan__links">
      {fp.rows && fp.rows.length > (row ? 1 : 0) ? <button onClick={() => setSwitching(true)}>{row ? "Switch plan" : "Earlier plans"}</button> : <span />}
      {water ? <button onClick={() => setBuilding(true)}>New plan</button> : <span className="c2-fsheet__meta" style={{ margin: 0 }}>Name this water to build a plan</span>}
    </div>
  );

  return (
    <FishSheetFrame title={switching ? (row ? "Switch plan" : "Earlier plans") : planTitle(row)} onClose={onClose} tall label="Plan" stop="expanded">
      {statusLoading && !pro ? null : !pro ? (
        <div>
          <p className="c2-fsheet__meta">Plans are part of Clarity Pro: the targets to start on, what to throw and when to switch, for the hours you're fishing.</p>
          <button className="c2-btn c2-ins__secondary" onClick={() => navigate("/upgrade")}>See Clarity Pro</button>
        </div>
      ) : fp.error && !fp.rows ? (
        <p className="c2-fsheet__note" style={{ color: "var(--amber)" }}>Couldn't load your plans, and none is saved on this phone for {lakeName || "this water"}. New plans need a connection.</p>
      ) : !fp.rows ? (
        <p className="c2-fsheet__meta">Loading your plans…</p>
      ) : switching ? (
        <div className="c2-fsheet__rows">
          {fp.rows.map((r, i, all) => (<Fragment key={r.id}>
            {row && isArchived(r) && !(i > 0 && isArchived(all[i - 1])) && <div className="c2-lib__eyebrow c2-fplan__earlier">Earlier plans</div>}
            <button className="c2-fsheet__row" onClick={() => { pickPlan(r.id); setSwitching(false); setTab("primary"); }} aria-current={r.id === row?.id}>
              <span className="c2-fsheet__rowtext">
                <strong>{[dayText(r), windowText(r)].filter(Boolean).join(" · ")}{r.id === row?.id ? " · showing" : ""}</strong>
                <span>{[r.inputs?.result?.primary, r.inputs?.result?.pivot].filter(Boolean).map((x) => cap(x!)).join(" → ") || "Plan"}</span>
              </span>
              <Chevron size={18} color="var(--muted)" />
            </button>
          </Fragment>))}
          <button className="c2-fplan__back" onClick={() => setSwitching(false)}>Back</button>
        </div>
      ) : !row ? (
        <p className="c2-fsheet__meta">{fp.rows.length ? `No plan for today on ${lakeName || "this water"}. Your earlier ones were built for their own day's weather.` : `No plan for ${lakeName || "this water"} yet. Fishing doesn't need one.`}</p>
      ) : (
        <>
          {fp.cached && <p className="c2-fsheet__note">Offline: showing the plan saved on this phone.</p>}
          <div className="c2-tabs c2-fplan__tabs" role="tablist">
            {(["primary", "pivot", "timeline"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>{cap(t)}</button>
            ))}
          </div>
          {fp.plan === undefined ? <p className="c2-fsheet__meta">Loading…</p>
            : fp.plan === "error" ? <p className="c2-fsheet__note" style={{ color: "var(--amber)" }}>Couldn't open this plan.</p>
            : tab === "timeline" ? <Timeline plan={fp.plan} />
            : <Setup plan={fp.plan} which={tab === "primary" ? "primary" : "secondary"} active={(tab === "pivot") === (fp.setup === "pivot")}
                onLure={(id, color) => setLure({ id, color })}
                onTarget={(id, l, color) => setTarget({ id, slot: tab === "pivot" ? "Pivot" : "Primary", lure: l, color })}
                onUse={s.preview ? undefined : () => { setSetup(tab === "pivot" ? "pivot" : "primary"); onClose(); }} />}
          <button className="c2-btn c2-ins__secondary" onClick={openFull} disabled={!fp.token || fp.cached}>View full plan</button>
        </>
      )}
      {links}
      {lure && <Overlay><LureSheet lureId={lure.id} onClose={() => setLure(null)} backLabel="Plan" plan={{ color: lure.color }} /></Overlay>}
      {target && <Overlay><TargetSheet targetId={target.id} onClose={() => setTarget(null)} backLabel="Plan" slot={target.slot} planLure={{ id: target.lure, color: target.color }} /></Overlay>}
    </FishSheetFrame>
  );
}

/** Primary or pivot: target, lure picture, first cast, target link, and Use pivot / Use primary. */
function Setup({ plan, which, active, onLure, onTarget, onUse }: {
  plan: Plan; which: "primary" | "secondary"; active: boolean;
  onLure: (id: string, color: string | null) => void; onTarget: (id: string, lure: string, color: string | null) => void; onUse?: () => void;
}) {
  const p = plan[which] || {};
  const target = leadTarget(plan, which);
  const id = lureId(p.base_lure);
  const name = (LURE_CATALOG[id]?.display_name || p.base_lure || "").split(" (")[0];
  const color = p.color_recommendations?.[0] ?? null;
  const cast = p.first_cast ? [p.first_cast.cadence, p.first_cast.cue].filter(Boolean).join(" ") : firstCast(p, target);
  const entry = targetFor(target);
  const icon = iconFor(target);
  const signal = plan.secondary?.switch_signal;
  return (
    <div className="c2-fplan">
      <div className="c2-lib__eyebrow">{which === "primary" ? "Start here" : signal ? `If ${signal.replace(/^if\s+/i, "")}` : "Then switch"}</div>
      {target && <h3 className="c2-fplan__target">{cap(target)}</h3>}
      {LURE_CATALOG[id] && <div className="c2-fplan__hero"><LureImage id={id} finish={color} /></div>}
      {name && (
        <button className="c2-fplan__lurerow" onClick={() => LURE_CATALOG[id] && onLure(id, color)}>
          <strong>{name}</strong>{color && <span>{cap(color)}</span>}<Chevron size={18} color="var(--muted)" />
        </button>
      )}
      {cast && <p className="c2-fplan__cast">{cast}</p>}
      {entry && (
        <button className="c2-fplan__trow" onClick={() => onTarget(entry.id, id, color)}>
          {icon && <img src={icon} alt="" />}<strong>{entry.name}</strong><Chevron size={18} color="var(--muted)" />
        </button>
      )}
      {which === "primary" && signal && <p className="c2-fsheet__meta">Pivot if {signal.replace(/^if\s+/i, "")}.</p>}
      {onUse && (which === "secondary"
        ? (active ? <p className="c2-fplan__using">Using the pivot</p> : <button className="c2-btn c2-ins__primary" onClick={onUse}>Use pivot</button>)
        : (!active && <button className="c2-btn c2-ins__primary" onClick={onUse}>Use primary</button>))}
    </div>
  );
}

/** Checkpoints by the lake's clock; NOW marks the current one (never switches by itself). */
function Timeline({ plan }: { plan: Plan }) {
  const steps = plan.strategy?.timeline?.length
    ? plan.strategy.timeline.map((t) => ({ when: t.at, title: t.label, sub: [t.lure ? cap(t.lure) : null, t.target ? cap(t.target) : null].filter(Boolean).join(" · ") }))
    : (plan.day_progression || []).map((l) => { const x = progressionLine(l); return { when: x.when, title: x.text, sub: "" }; });
  if (!steps.length) return <p className="c2-fsheet__meta">This plan has no timeline.</p>;
  const mins = (w: string) => { const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(w); if (!m) return null; let h = Number(m[1]) % 12; if (/pm/i.test(m[3] || "")) h += 12; return h * 60 + Number(m[2]); };
  const now = new Date().getHours() * 60 + new Date().getMinutes();
  let cur = -1;
  steps.forEach((st, i) => { const m = mins(st.when); if (m != null && m <= now) cur = i; });
  return (
    <div className="c2-fplan__timeline">
      {steps.map((st, i) => (
        <div key={i} className={`c2-fplan__step${i === cur ? " is-now" : ""}`}>
          <div className="c2-lib__eyebrow">{st.when}{i === cur ? " · Now" : ""}</div>
          <strong>{st.title}</strong>
          {st.sub && <span>{st.sub}</span>}
        </div>
      ))}
    </div>
  );
}

/** The builder needs the lake's clock and sun times. */
function BuilderFor({ water, onClose }: { water: Water; onClose: () => void }) {
  const home = useLakeHome(waterKey(water), water.name, water.lat, water.lng);
  return <BuildPlanSheet water={water} home={home.data} onClose={onClose} />;
}
