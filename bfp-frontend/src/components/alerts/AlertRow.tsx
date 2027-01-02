// src/components/alerts/AlertRow.tsx
//
// The alert row (Jan 1 2027, ChatGPT boards 24a–j): one line under the drawer's handle, in the lake
// contours every card here uses. A save opens the fish, a failure has Retry, the rest just says so.
// Rules: lib/alerts.ts. Touching it holds it on screen.

import { useEffect, useRef, useState } from "react";
import { AlertMark, CheckCircle, Chevron, Close, InfoCircle, Phone } from "@/design/icons";
import { LureImage } from "@/features/lures/LureImage";
import { LURE_CATALOG } from "@/data/lures";
import contoursUrl from "@/assets/lake-contours.svg";
import { addAlertHost, finishAlert, HOLD_MS, resolveAlert, useAlert, useTopAlertHost, type Raised } from "@/lib/alerts";

const OUT_MS = 180;

/** The alert this place should show, or null (none, or a screen above is showing it). */
export function useAlertHost(floor = false): Raised | null {
  const a = useAlert();
  const top = useTopAlertHost();
  const [id, setId] = useState(0);
  useEffect(() => {
    const h = addAlertHost(floor);
    setId(h.id);
    return () => { h.remove(); setId(0); };
  }, [floor]);
  return id !== 0 && top === id ? a : null;
}

export function AlertRow({ a, onCatch }: { a: Raised; onCatch?: (ref: string) => void }) {
  const [leaving, setLeaving] = useState(false);
  const [held, setHeld] = useState(false);
  const stays = a.kind === "failed";
  const n = useRef(a.n);
  if (n.current !== a.n) { n.current = a.n; if (leaving) setLeaving(false); }

  useEffect(() => {
    if (stays || held) return;
    const t = window.setTimeout(() => setLeaving(true), HOLD_MS + 150);
    return () => window.clearTimeout(t);
  }, [a.n, stays, held]);
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => finishAlert(a.n), OUT_MS);
    return () => window.clearTimeout(t);
  }, [leaving, a.n]);

  const open = a.catchRef && onCatch ? () => { finishAlert(a.n); onCatch(a.catchRef!); } : a.open;
  const hasLure = a.lure && LURE_CATALOG[a.lure.id];
  const body = (
    <>
      {a.photo ? <span className="c2-alert__pic"><img src={a.photo} alt="" /></span>
        : a.catchRef && hasLure ? <span className="c2-alert__pic"><LureImage id={a.lure!.id} finish={a.lure!.color} size="small" tagClassName="c2-lure-example c2-fnow__luretag" /></span>
        : <span className="c2-alert__ico">{a.kind === "failed" ? <AlertMark /> : a.kind === "local" ? <Phone /> : a.kind === "blocked" ? <InfoCircle /> : <CheckCircle />}</span>}
      <span className="c2-alert__text"><strong>{a.title}</strong>{a.sub && <span>{a.sub}</span>}</span>
    </>
  );
  return (
    <div key={a.n} className={`c2-alert is-${a.kind}${leaving ? " is-leaving" : ""}`} role={stays ? "alert" : "status"}
      onPointerDown={() => { setHeld(true); setLeaving(false); }} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)} onPointerLeave={() => setHeld(false)}
      onFocus={(e) => { if ((e.target as HTMLElement).matches(":focus-visible")) { setHeld(true); setLeaving(false); } }} onBlur={() => setHeld(false)}>
      <img className="c2-alert__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
      {open ? <button className="c2-alert__main" onClick={open}>{body}{!a.retry && <Chevron size={20} color="var(--al-accent)" />}</button>
        : <div className="c2-alert__main">{body}</div>}
      {a.retry && <button className="c2-alert__act" onClick={a.retry}>Retry</button>}
      {stays && !a.open && <button className="c2-alert__x" aria-label="Dismiss" onClick={() => resolveAlert(a.id)}><Close size={18} /></button>}
    </div>
  );
}

/** Where there's no drawer, or a sheet is covering it. floor: only when nothing else can show alerts. */
export function FloatingAlert({ floor }: { floor: boolean }) {
  const a = useAlertHost(floor);
  return a ? <div className="c2 c2-alertfloat"><AlertRow a={a} /></div> : null;
}
