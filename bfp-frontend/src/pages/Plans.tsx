// src/pages/Plans.tsx
//
// Plans tab (Clarity 2.0): saved plans by the day they're for (Today · Upcoming · Previous),
// and New plan for any lake. Every generation is its own entry; plans are kept until you
// delete them. Planning and fishing are independent: a running session shows a Resume
// strip and is never changed by anything here. Saved plans are Pro (as before).

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";
import { carousel, findWater, loadMyWaters, useMyWaters, waterKey, type Water } from "@/lib/my-waters";
import { useLakeHome } from "@/lib/lake-home-api";
import { fishAction, hideSharedHeader } from "@/lib/shell-nav";
import { useNewShell } from "@/hooks/useNewShell";
import contoursUrl from "@/assets/lake-contours.svg";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import { BuildPlanSheet } from "@/features/plans/BuildPlanSheet";
import { cap } from "@/features/plans/plan-view";
import { dayText, groupPlans, needsCreatedTime, tokenOf, windowText, type PlanRow } from "@/features/plans/plan-list";
import { Overlay } from "@/design/Overlay";
import { iconFor } from "@/data/targets";
import { Arrow, Chevron, Close, Plus } from "@/design/icons";

async function api(path: string, body: unknown) {
  const res = await fetch(`${getApiBaseUrl()}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function Plans({ devPro = false }: { devPro?: boolean } = {}) {
  const shell = useNewShell();
  // The page carries its own title (Clarity 2.0): the shared header steps aside, as on Library and Insights
  useEffect(() => (shell ? hideSharedHeader() : undefined), [shell]);
  const navigate = useNavigate();
  const { status, loading: statusLoading } = useMemberStatus();
  const pro = !!status?.is_member || (import.meta.env.DEV && devPro);   // devPro: /dev/plans preview only
  const session = useSession();
  const fishing = sessionRunning(session) && !session.preview;
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [err, setErr] = useState(false);
  const [picking, setPicking] = useState(false);
  const [building, setBuilding] = useState<Water | null>(null);
  const [menu, setMenu] = useState<PlanRow | null>(null);

  const load = useCallback(async () => {
    const email = getAccount();
    if (!email) return;
    try {
      const d = await api("/mobile-auth/plan-history", { email: email.startsWith("id:") ? undefined : email, user_id: "", limit: 100, offset: 0 });
      setRows(d.plans || []);
      setErr(false);
    } catch {
      setErr(true);
    }
  }, []);
  useEffect(() => { if (pro) void load(); }, [pro, load]);

  const groups = useMemo(() => groupPlans(rows || []), [rows]);
  const remove = async (r: PlanRow) => {
    setMenu(null);
    setRows((rs) => (rs || []).filter((x) => x.id !== r.id));
    try { await api("/mobile-auth/delete-plan", { plan_id: r.id }); } catch { void load(); }
  };

  return (
    <div className={`c2 c2-page c2-plans${shell ? " c2-plans--shell" : ""}`} style={{ paddingBottom: 40 }}>
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-lib__kicker">Clarity</div>
        <h1 className="c2-lib__title">Plans</h1>
        <p className="c2-plans__lead">Strategies for your trips, by the day you're fishing.</p>
      </header>

      {fishing && (
        <button className="c2-resume" onClick={() => { const a = fishAction(true); navigate(a.path, { state: a.state }); }}>
          <span><span className="c2-live">● FISHING</span> {session.identity?.lakeName || "Your water"}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700 }}>Resume <Arrow size={18} /></span>
        </button>
      )}

      <button className="c2-btn c2-btn--primary" style={{ margin: "14px 0 18px" }} onClick={() => (pro ? setPicking(true) : navigate("/upgrade"))}>
        <Plus size={18} /> New plan
      </button>

      {statusLoading ? null : !pro ? (
        <div className="c2-card c2-stack">
          <strong>Plans are part of Clarity Pro</strong>
          <p className="c2-muted" style={{ margin: 0, lineHeight: 1.45 }}>
            Build a strategy for your exact trip: the targets to start on, what to throw, when to switch, inside the hours you have.
          </p>
          <button className="c2-btn c2-btn--outline" onClick={() => navigate("/upgrade")}>See Clarity Pro</button>
        </div>
      ) : err && !rows ? (
        <p className="c2-caption" style={{ color: "var(--amber)" }}>Couldn't load your plans. <button className="c2-link" onClick={load}>Try again</button></p>
      ) : rows && !rows.length ? (
        <p className="c2-muted" style={{ lineHeight: 1.45 }}>No plans yet. Tap New plan, or Build a plan from any lake.</p>
      ) : (
        <>
          <Section title="Today" rows={groups.today} all={rows || []} onMenu={setMenu} />
          <Section title="Upcoming" rows={groups.upcoming} all={rows || []} onMenu={setMenu} />
          <Section title="Previous" rows={groups.previous} all={rows || []} onMenu={setMenu} />
        </>
      )}

      {picking && <LakePicker onClose={() => setPicking(false)} onPick={(w) => { setPicking(false); setBuilding(w); }} />}
      {building && <BuilderFor water={building} onClose={() => { setBuilding(null); void load(); }} />}
      {menu && (
        <Overlay>
          <div role="dialog" aria-label="Plan options" className="c2-sheet-backdrop" onClick={() => setMenu(null)}>
            <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="c2-sheet__title">{menu.lake_name}</div>
              <p className="c2-caption" style={{ marginTop: -4 }}>{dayText(menu)}{windowText(menu) ? ` · ${windowText(menu)}` : ""}</p>
              <button className="c2-btn c2-btn--danger" style={{ marginTop: 10 }} onClick={() => remove(menu)}>Delete plan</button>
              <p className="c2-caption" style={{ marginTop: 8 }}>A link you've shared keeps working.</p>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function Section({ title, rows, all, onMenu }: { title: string; rows: PlanRow[]; all: PlanRow[]; onMenu: (r: PlanRow) => void }) {
  const navigate = useNavigate();
  if (!rows.length) return null;
  return (
    <section style={{ marginBottom: 18 }}>
      <div className="c2-micro" style={{ marginBottom: 4 }}>{title}</div>
      {rows.map((r) => {
        const t = tokenOf(r);
        const res = r.inputs?.result;
        const lures = [res?.primary, res?.pivot].filter(Boolean).map((x) => cap(x!)).join(" → ");
        const when = [dayText(r), windowText(r) || "Plan"].join(" · ");
        const created = needsCreatedTime(r, all)
          ? ` · made ${new Date(r.generation_date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
        // Plans saved since Dec 30 2026 know their lead target: its contour icon leads the row
        const icon = iconFor(res?.target);
        return (
          <div key={r.id} className="c2-planrow">
            <button className="c2-list-row" onClick={() => t && navigate(`/plan?token=${t}&owner=1`)} disabled={!t}>
              {icon && <img className="c2-planrow__icon" src={icon} alt="" />}
              <span className="c2-list-row__body">
                {icon && res?.target && <span className="c2-planrow__target">{cap(res.target)}</span>}
                <span className="c2-list-row__title" style={{ display: "block" }}>{r.lake_name}</span>
                <span className="c2-list-row__sub">{when}{created}</span>
                {(lures || r.inputs?.access) && (
                  <span className="c2-list-row__sub" style={{ display: "block" }}>
                    {lures}{lures && r.inputs?.access ? " · " : ""}{r.inputs?.access ? cap(r.inputs.access) : ""}
                  </span>
                )}
              </span>
            </button>
            <button className="c2-planrow__more" onClick={() => onMenu(r)} aria-label={`Options for ${r.lake_name} plan`}>•••</button>
          </div>
        );
      })}
    </section>
  );
}

/** New plan: pick the lake (home, saved, recent; the Explore selection first). */
function LakePicker({ onClose, onPick }: { onClose: () => void; onPick: (w: Water) => void }) {
  const s = useMyWaters();
  useEffect(() => { void loadMyWaters(); }, []);
  const current = findWater(s.currentKey, s);
  const list = useMemo(() => {
    const seen = new Set<string>();
    const out: { w: Water; tag: string | null }[] = [];
    const add = (w: Water | null | undefined, tag: string | null) => {
      if (!w) return;
      const k = waterKey(w);
      if (!seen.has(k)) { seen.add(k); out.push({ w, tag }); }
    };
    add(current, "On the map");
    carousel(s).filter((w) => w.kind !== "temporary").forEach((w) => add(w, w.kind === "home" ? "Home water" : null));
    s.recent.slice(0, 6).forEach((w) => add(w, "Recent"));
    return out;
  }, [s, current]);
  return (
    <Overlay>
      <div role="dialog" aria-label="Choose a lake" className="c2-sheet-backdrop" onClick={onClose}>
        <div className="c2-sheet c2-sheet--tall" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 6 }}>
            <div className="c2-sheet__title" style={{ margin: 0 }}>Plan which lake?</div>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
          </div>
          {list.map(({ w, tag }) => (
            <button key={waterKey(w)} className="c2-list-row" onClick={() => onPick(w)} disabled={w.lat == null}>
              <span className="c2-list-row__body">
                <span className="c2-list-row__title" style={{ display: "block" }}>{w.name}</span>
                <span className="c2-list-row__sub">{[tag, [w.city, w.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</span>
              </span>
              <Chevron color="var(--muted)" />
            </button>
          ))}
          {!list.length && <p className="c2-muted">Save a lake in Explore first, or open any lake there and tap Build a plan.</p>}
        </div>
      </div>
    </Overlay>
  );
}

/** The builder needs the lake's clock and sun times: load its Lake Home data first. */
function BuilderFor({ water, onClose }: { water: Water; onClose: () => void }) {
  const home = useLakeHome(waterKey(water), water.name, water.lat, water.lng);
  return <BuildPlanSheet water={water} home={home.data} onClose={onClose} />;
}
