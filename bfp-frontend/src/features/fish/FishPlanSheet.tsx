// src/features/fish/FishPlanSheet.tsx
//
// Plan in Fish Mode (boards 05/06): a quick reference of this lake's plan (Primary ·
// Pivot · Timeline), View full plan, Switch plan, New plan. Opening, previewing or
// building a plan never changes the session or the Cast Guide target. Plans are Pro.

import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";
import { useLakeHome } from "@/lib/lake-home-api";
import { waterKey, type Water } from "@/lib/my-waters";
import { recordPlanOpen } from "@/lib/session/session-service";
import { useSession } from "@/lib/session/useSession";
import { BuildPlanSheet } from "@/features/plans/BuildPlanSheet";
import { dayText, tokenOf, windowText, type PlanRow } from "@/features/plans/plan-list";
import {
  cap, firstCast, leadTarget, pivotTrigger, progressionLine, type Plan,
} from "@/features/plans/plan-view";
import { LURE_CATALOG } from "@/data/lures";
import { Overlay } from "@/design/Overlay";
import { Arrow, Chevron, Close, Plus } from "@/design/icons";
import { defaultPlan, sessionPlans, sessionWater } from "./fish-view";

type Tab = "primary" | "pivot" | "timeline";
const REMEMBER = "bc_fish_plan";   // sessionStorage: { session, plan } last opened in this session

function remembered(sessionId: string | null): string | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(REMEMBER) || "null");
    return v && v.session === sessionId ? String(v.plan) : null;
  } catch {
    return null;
  }
}
function remember(sessionId: string | null, planId: string) {
  try { sessionStorage.setItem(REMEMBER, JSON.stringify({ session: sessionId, plan: planId })); } catch { /* optional */ }
}

export function FishPlanSheet({ onClose, devPro = false }: { onClose: () => void; devPro?: boolean }) {
  const s = useSession();
  const navigate = useNavigate();
  const { status, loading: statusLoading } = useMemberStatus();
  const pro = !!status?.is_member || (import.meta.env.DEV && devPro);   // devPro: /dev/fish preview only
  const lakeName = s.identity?.lakeName || "";
  const water = useMemo(() => sessionWater(s.identity, s.lastFix), [s.identity, s.lastFix?.lat, s.lastFix?.lng]);
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [err, setErr] = useState(false);
  const [picked, setPicked] = useState<string | null>(() => remembered(s.id));
  const [switching, setSwitching] = useState(false);
  const [building, setBuilding] = useState(false);
  const [tab, setTab] = useState<Tab>("primary");
  const [plans, setPlans] = useState<Record<string, Plan | "error">>({});

  useEffect(() => {
    if (!pro) return;
    const email = getAccount();
    if (!email) return;
    let live = true;
    fetch(`${getApiBaseUrl()}/mobile-auth/plan-history`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.startsWith("id:") ? undefined : email, user_id: "", limit: 100, offset: 0 }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (live) { setRows(sessionPlans(d.plans || [], lakeName)); setErr(false); } })
      .catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [pro, lakeName]);

  const row = rows ? defaultPlan(rows, picked) : null;
  const token = row ? tokenOf(row) : null;
  const plan = token ? plans[token] : undefined;

  useEffect(() => {
    if (!token || plans[token]) return;
    let live = true;
    fetch(`${getApiBaseUrl()}/plan/view/${token}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (live) setPlans((p) => ({ ...p, [token]: d.plan || "error" })); })
      .catch(() => { if (live) setPlans((p) => ({ ...p, [token]: "error" })); });
    return () => { live = false; };
  }, [token, plans]);

  const choose = (r: PlanRow) => {
    setPicked(r.id);
    remember(s.id, r.id);
    setSwitching(false);
    setTab("primary");
  };
  const openFull = () => {
    if (!row || !token) return;
    remember(s.id, row.id);
    if (!s.preview) recordPlanOpen(row.id, row.generation_date);
    navigate(`/plan?token=${token}&owner=1`);
  };

  if (building && water) return <BuilderFor water={water} onClose={() => setBuilding(false)} />;

  return (
    <Overlay>
      <div role="dialog" aria-label="Plan" className="c2 c2-sheet-backdrop c2-fish-backdrop" onClick={onClose}>
        <div className="c2-sheet c2-sheet--tall" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 4 }}>
            <div className="c2-sheet__title" style={{ margin: 0 }}>{switching ? "Switch plan" : "Plan"}</div>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
          </div>

          {statusLoading && !pro ? null : !pro ? (
            <div className="c2-stack">
              <p className="c2-muted" style={{ lineHeight: 1.45 }}>
                Plans are part of Clarity Pro: the targets to start on, what to throw and when to switch, for the hours you're fishing.
              </p>
              <button className="c2-btn c2-btn--outline" onClick={() => navigate("/upgrade")}>See Clarity Pro</button>
            </div>
          ) : err && !rows ? (
            <p className="c2-caption" style={{ color: "var(--amber)" }}>Couldn't load your plans. Check your signal and try again.</p>
          ) : !rows ? (
            <p className="c2-muted">Loading your plans…</p>
          ) : switching ? (
            <div>
              {rows.map((r) => (
                <button key={r.id} className="c2-list-row" onClick={() => choose(r)} aria-current={r.id === row?.id}>
                  <span className="c2-list-row__body">
                    <span className="c2-list-row__title" style={{ display: "block" }}>
                      {[dayText(r), windowText(r)].filter(Boolean).join(" · ")}{r.id === row?.id ? " · showing" : ""}
                    </span>
                    <span className="c2-list-row__sub">
                      {[r.inputs?.result?.primary, r.inputs?.result?.pivot].filter(Boolean).map((x) => cap(x!)).join(" → ") || "Plan"}
                    </span>
                  </span>
                  <Chevron color="var(--muted)" />
                </button>
              ))}
              <button className="c2-link" style={{ marginTop: 10 }} onClick={() => setSwitching(false)}>Back</button>
            </div>
          ) : !row ? (
            <div className="c2-stack">
              <p className="c2-muted" style={{ lineHeight: 1.45 }}>No plan for {lakeName || "this water"} yet. Fishing doesn't need one.</p>
            </div>
          ) : (
            <>
              <p className="c2-caption" style={{ marginTop: 0 }}>{[dayText(row), windowText(row)].filter(Boolean).join(" · ")}</p>
              <div className="c2-tabs" role="tablist">
                {(["primary", "pivot", "timeline"] as Tab[]).map((t) => (
                  <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>{cap(t)}</button>
                ))}
              </div>
              <div style={{ padding: "12px 0 4px", minHeight: 120 }}>
                {plan === undefined ? <p className="c2-muted">Loading…</p>
                  : plan === "error" ? <p className="c2-caption" style={{ color: "var(--amber)" }}>Couldn't open this plan.</p>
                  : <QuickRef plan={plan} tab={tab} />}
              </div>
              <button className="c2-btn c2-btn--primary" onClick={openFull} disabled={!token}>View full plan <Arrow /></button>
              {rows.length > 1 && (
                <button className="c2-btn c2-btn--outline" style={{ marginTop: 8 }} onClick={() => setSwitching(true)}>Switch plan</button>
              )}
            </>
          )}

          {pro && !switching && (
            water ? (
              <button className="c2-btn c2-btn--outline" style={{ marginTop: 8 }} onClick={() => setBuilding(true)}><Plus size={18} /> New plan</button>
            ) : (
              <p className="c2-caption" style={{ marginTop: 8 }}>Name this water to build a plan for it.</p>
            )
          )}
          <p className="c2-caption" style={{ marginTop: 10 }}>Your session keeps recording while you read.</p>
        </div>
      </div>
    </Overlay>
  );
}

function QuickRef({ plan, tab }: { plan: Plan; tab: Tab }) {
  if (tab === "timeline") {
    const lines = plan.day_progression || [];
    if (!lines.length) return <p className="c2-muted">This plan has no timeline.</p>;
    return (
      <ol className="c2-fish-timeline">
        {lines.map((l, i) => {
          const x = progressionLine(l);
          return <li key={i}><strong>{x.when}</strong> {x.text}</li>;
        })}
      </ol>
    );
  }
  const which = tab === "primary" ? "primary" : "secondary";
  const p = plan[which] || {};
  const target = leadTarget(plan, which);
  const id = (p.base_lure || "").toLowerCase().replace(/-/g, "_").replace(/\s+/g, "_");
  const lure = (LURE_CATALOG[id]?.display_name || p.base_lure || "").split(" (")[0];
  const color = p.color_recommendations?.[0];
  const cast = firstCast(p, target);
  return (
    <div className="c2-stack" style={{ gap: 8 }}>
      {tab === "pivot" && pivotTrigger(plan) && <p style={{ margin: 0, lineHeight: 1.45 }}>{pivotTrigger(plan)}</p>}
      {target && (
        <div>
          <div className="c2-micro" style={{ color: "var(--blue)" }}>{tab === "primary" ? "Start here" : "Then fish"}</div>
          <div style={{ fontSize: 20, fontWeight: 800 }}>{cap(target)}</div>
        </div>
      )}
      {lure && <div style={{ fontWeight: 700 }}>{lure}{color ? <span className="c2-muted" style={{ fontWeight: 400 }}> · {cap(color)}</span> : null}</div>}
      {cast && <p className="c2-muted" style={{ margin: 0, lineHeight: 1.45 }}>{cast}</p>}
    </div>
  );
}

/** The builder needs the lake's clock and sun times. */
function BuilderFor({ water, onClose }: { water: Water; onClose: () => void }) {
  const home = useLakeHome(waterKey(water), water.name, water.lat, water.lng);
  return <BuildPlanSheet water={water} home={home.data} onClose={onClose} />;
}
