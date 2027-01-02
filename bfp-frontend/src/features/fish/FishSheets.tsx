// src/features/fish/FishSheets.tsx
//
// The sheet frame, and Fish mode's own details: trip controls, ending a trip, the depth band, a
// depth check (Jan 1 2027, ChatGPT Fish and Waters boards 07, 12a–b; Dec 31 boards 06, 21).
// While Fish mode's drawer is up, FishSheetFrame renders into it instead of opening a second sheet.
// Each closes back to where it was opened from without changing the session, GPS, the Cast Guide
// target or the map framing.

import { lbOz } from "@/lib/weight";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Overlay } from "@/design/Overlay";
import { Chevron, Close, Pin } from "@/design/icons";
import type { Detent } from "@/lib/sheet-snap";
import { BAND_LIMITS, setDepthBand, useDepthBand } from "@/lib/depth-band";
import contoursUrl from "@/assets/lake-contours.svg";
import { dropFrame, newFrameId, putFrame, topFrame, useFishUi, type FishTab } from "./fish-ui";

type FrameProps = {
  title: string; onClose: () => void; children: ReactNode; tall?: boolean; label?: string;
  /** Above full-screen views (the Insights catch card, Manage media); still under the trimmer and player. */
  top?: boolean;
  /** In the Fish drawer: a line under the title, where it opens, a dock tab's own content, the dock
   *  tab to light, and whether it needs an answer (no X, a pull down doesn't dismiss it). */
  sub?: string; /** Between the title and the X, on the same line. */ extra?: ReactNode; stop?: Detent; root?: boolean; tab?: FishTab; sticky?: boolean;
};

export function FishSheetFrame(p: FrameProps) {
  const { frameHost } = useFishUi();
  if (frameHost && !p.top) return <DrawerFrame {...p} host={frameHost} />;
  if (p.root) return null;      // a dock tab only exists inside the drawer
  return (
    <Overlay>
      <div className={`c2 c2-fsheet-backdrop${p.top ? " is-top" : ""}`} role="dialog" aria-label={p.label || p.title} onClick={p.onClose}>
        <div className={`c2-fsheet${p.tall ? " is-tall" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="c2-fsheet__handle" aria-hidden />
          <div className="c2-fsheet__head">
            <h2>{p.title}</h2>
            <button className="c2-fsheet__x" onClick={p.onClose} aria-label="Close"><Close size={22} /></button>
          </div>
          {p.sub && <p className="c2-fsheet__meta">{p.sub}</p>}
          {p.children}
        </div>
      </div>
    </Overlay>
  );
}

function DrawerFrame({ title, sub, extra, label, onClose, children, host, root = false, stop = "middle", tab, sticky = false }: FrameProps & { host: HTMLElement }) {
  const { frames } = useFishUi();
  const [id] = useState(newFrameId);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    putFrame({ id, close: () => close.current(), root, stop, sticky, tab: tab ?? null });
  }, [id, root, stop, sticky, tab]);
  useLayoutEffect(() => () => dropFrame(id), [id]);
  const shown = topFrame(frames)?.id === id;
  return createPortal(
    <div className="c2-fd__frame" role="dialog" aria-label={label || title} hidden={!shown}>
      <div className={`c2-fd__title${extra ? " has-extra" : ""}`}>
        <div><h2>{title}</h2>{sub && <span>{sub}</span>}</div>
        {extra}
        {!sticky && <button className="c2-fd__x" onClick={onClose} aria-label="Close"><Close size={22} /></button>}
      </div>
      {children}
    </div>,
    host,
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function BigTime({ seconds }: { seconds: number }) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return (
    <div className="c2-fbig">
      {h > 0 && <><strong>{h}</strong><span>h</span></>}
      <strong>{h > 0 ? m : m || Math.floor(s % 60)}</strong><span>{h > 0 || m > 0 ? "min" : "sec"}</span>
    </div>
  );
}

// ---------------------------------------------------------------- trip controls (07–08)

export function TripSheet(p: {
  status: "active" | "paused"; seconds: number; startedAt: number | null; fish: number;
  keepAwake: boolean; toggleAwake: () => void; recordingNote: boolean;
  onName?: () => void; pause: () => void; resume: () => void; onEnd: () => void; onClose: () => void;
}) {
  const paused = p.status === "paused";
  return (
    <FishSheetFrame title={paused ? "Trip paused" : "Trip controls"} onClose={p.onClose}
      sub={[`${p.fish} ${p.fish === 1 ? "catch" : "catches"}`, p.startedAt ? `started ${clock(p.startedAt)}` : null].filter(Boolean).join(" · ")}>
      <div className="c2-row-between c2-ftrip__time">
        <BigTime seconds={p.seconds} />
        <strong className={paused ? "is-paused" : ""}>{paused ? "Track paused" : "Recording"}</strong>
      </div>
      <button className="c2-btn c2-ins__primary" onClick={() => { (paused ? p.resume : p.pause)(); if (paused) p.onClose(); }}>{paused ? "Resume trip" : "Pause trip"}</button>
      <button className="c2-btn c2-fend__btn" onClick={p.onEnd}>End trip…</button>
      <div className="c2-fsheet__rows">
        <button className="c2-fsheet__row" role="switch" aria-checked={p.keepAwake} onClick={p.toggleAwake}>
          <span className="c2-fsheet__rowtext"><strong>Keep screen on</strong><span>Uses more battery</span></span>
          <span className={`c2-switch${p.keepAwake ? " is-on" : ""}`} aria-hidden><span /></span>
        </button>
        {p.onName && (
          <button className="c2-fsheet__row" onClick={p.onName}>
            <Pin size={22} color="var(--lib-accent)" /><span className="c2-fsheet__rowtext"><strong>Name this water</strong></span><Chevron size={18} color="var(--muted)" />
          </button>
        )}
      </div>
      {p.recordingNote && <p className="c2-fsheet__meta">Recording pauses if you lock your phone or leave the app.</p>}
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- end a trip (12b)

export type TripTotals = { fish: number; weighed: number; bagLb: number };

export function EndTrip(p: { paused: boolean; seconds: number; fish: number; savedOnPhone: boolean; busy: boolean; onEnd: () => void; onDelete: () => void; onKeep: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const h = Math.floor(p.seconds / 3600), m = Math.floor((p.seconds % 3600) / 60);
  if (deleting) {
    return (
      <FishSheetFrame title="Delete this trip?" onClose={() => setDeleting(false)}>
        <p className="c2-fsheet__note">Its time and track are deleted for good.{p.fish > 0 ? ` Your ${p.fish === 1 ? "catch stays" : `${p.fish} catches stay`} in your journal.` : ""} Spots you saved stay too.</p>
        <button className="c2-btn c2-fend__btn" disabled={p.busy} onClick={p.onDelete}>{p.busy ? "Deleting…" : "Delete trip"}</button>
        <button className="c2-btn c2-fsoft" disabled={p.busy} onClick={() => setDeleting(false)}>Back</button>
      </FishSheetFrame>
    );
  }
  return (
    <FishSheetFrame title="End this trip?" onClose={p.onKeep}
      sub={[p.paused ? "Paused" : null, h ? `${h}h ${m}m` : `${m}m`, `${p.fish} ${p.fish === 1 ? "catch" : "catches"}`].filter(Boolean).join(" · ")}>
      <p className="c2-fsheet__note">Your catches and recorded track stay in your journal. Recording stops.</p>
      {p.savedOnPhone && <p className="c2-fsheet__meta">Saved on this phone first. It syncs when you're back online.</p>}
      <button className="c2-btn c2-ins__primary" disabled={p.busy} onClick={p.onEnd}>{p.busy ? "Saving…" : "End and save trip"}</button>
      <button className="c2-btn c2-fsoft" disabled={p.busy} onClick={p.onKeep}>{p.paused ? "Stay paused" : "Keep fishing"}</button>
      <button className="c2-btn c2-fend__btn" disabled={p.busy} onClick={() => setDeleting(true)}>End and delete trip…</button>
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- depth band (06)

export function BandSheet({ onClose, personal }: { onClose: () => void; personal?: boolean }) {
  const band = useDepthBand();
  const [lo, setLo] = useState(band.minFt);
  const [hi, setHi] = useState(band.maxFt);
  const clamp = (v: number) => Math.max(BAND_LIMITS.min, Math.min(BAND_LIMITS.max, v));
  const setLow = (v: number) => setLo(Math.min(clamp(v), hi - BAND_LIMITS.minWidth));
  const setHigh = (v: number) => setHi(Math.max(clamp(v), lo + BAND_LIMITS.minWidth));
  return (
    <FishSheetFrame title="Follow a depth band" onClose={onClose}>
      <p className="c2-fsheet__meta">Highlight {personal ? "your charted" : "mapped"} bottom between these depths.</p>
      <div className="c2-fband">
        <Stepper value={lo} onMinus={() => setLow(lo - 1)} onPlus={() => setLow(lo + 1)} label="Shallow edge" />
        <Stepper value={hi} onMinus={() => setHigh(hi - 1)} onPlus={() => setHigh(hi + 1)} label="Deep edge" />
      </div>
      <div className="c2-row-between c2-fsheet__meta"><span>Shallow edge</span><span>Deep edge</span></div>
      <button className="c2-btn c2-ins__primary" onClick={() => { setDepthBand({ on: true, minFt: lo, maxFt: hi }); onClose(); }}>Show {lo}–{hi} ft</button>
      <button className="c2-btn c2-ins__secondary" disabled={!band.on} onClick={() => { setDepthBand({ on: false }); onClose(); }}>Clear band</button>
    </FishSheetFrame>
  );
}

function Stepper({ value, onMinus, onPlus, label }: { value: number; onMinus: () => void; onPlus: () => void; label: string }) {
  return (
    <div className="c2-fstep" role="group" aria-label={label}>
      <button onClick={onMinus} aria-label={`${label} shallower`}>−</button>
      <strong>{value} ft</strong>
      <button onClick={onPlus} aria-label={`${label} deeper`}>+</button>
    </div>
  );
}

// ---------------------------------------------------------------- depth check (21)

export function CheckSheet({ chartFt, canSave, reason, onSave, onClose }: {
  chartFt: number | null; canSave: boolean; reason: string | null; onSave: (ft: number) => Promise<void>; onClose: () => void;
}) {
  const [val, setVal] = useState<string>(chartFt != null ? Math.round(chartFt).toFixed(1) : "");
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = parseFloat(val);
  const ok = Number.isFinite(n) && n > 0 && n < 400;
  const step = (d: number) => setVal(Math.max(0.5, (Number.isFinite(n) ? n : 0) + d).toFixed(1));
  return (
    <FishSheetFrame title="Log a depth check" onClose={onClose}>
      <p className="c2-fsheet__meta">Save your reading at this GPS position.</p>
      <div className="c2-fcheck">
        <button onClick={() => step(-0.5)} aria-label="Less">−</button>
        {typing ? (
          <input autoFocus inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value.replace(/[^0-9.]/g, ""))} onBlur={() => setTyping(false)} aria-label="Your depth reading in feet" />
        ) : (
          <button className="c2-fcheck__val" onClick={() => setTyping(true)} aria-label="Type the depth">{ok ? n.toFixed(1) : "–"}<span>ft</span></button>
        )}
        <button onClick={() => step(0.5)} aria-label="More">+</button>
      </div>
      <p className="c2-fsheet__meta">Feet · Tap the number to type</p>
      <div className="c2-detail__plan">
        <div className="c2-detail__planlabel">Your check · {clock(Date.now())}</div>
        <p>{chartFt != null ? `The chart shows ${Math.round(chartFt)} ft here. ` : ""}Your reading stays separate from the chart.</p>
      </div>
      {reason && <p className="c2-fsheet__note" style={{ color: "var(--amber)" }}>{reason}</p>}
      <button className="c2-btn c2-ins__primary" disabled={!ok || !canSave || busy}
        onClick={async () => { setBusy(true); try { await onSave(n); } finally { setBusy(false); } }}>{busy ? "Saving…" : "Save depth check"}</button>
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- trip saved (recap boards 05–06)

export function TripSaved(p: {
  lake: string; seconds: number; distanceMi: number; fish: number; weighed: number; bagLb: number;
  /** Best five, by weight and by inches: "14 lb 4 oz · 71¼ in". */
  bag?: string | null;
  mapUrl: string | null; hasRoute: boolean; syncing: boolean; onRecap: () => void; onDone: () => void; extra?: ReactNode;
}) {
  return (
    <Overlay>
      <div className="c2 c2-fend" role="dialog" aria-label="Trip saved">
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <div className="c2-lib__kicker">{p.lake}</div>
          <h1 className="c2-lib__title">Trip saved</h1>
        </header>
        <p className="c2-trips__saved" style={{ margin: "6px 0 10px" }}>✓ Saved on this phone</p>
        {p.mapUrl && <div className="c2-trips__map"><img src={p.mapUrl} alt="Your route" />{p.hasRoute && <span>GPS route</span>}</div>}
        <div className="c2-ins__numbers" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
          <div><strong>{fmtHm(p.seconds)}</strong><span>Active</span></div>
          <div><strong>{p.distanceMi >= 0.05 ? `${p.distanceMi.toFixed(1)} mi` : "–"}</strong><span>Distance</span></div>
          <div><strong>{p.fish}</strong><span>{p.fish === 1 ? "Catch" : "Catches"}</span></div>
        </div>
        <h2 className="c2-ins__headline" style={{ fontSize: "var(--fs-title2)", marginTop: 12 }}>
          {p.fish === 0 ? "No fish logged" : `${p.fish} bass${p.weighed ? ` · ${lbOz(p.bagLb)} weighed` : ""}`}
        </h2>
        <p className="c2-fsheet__note">
          {p.fish === 0 ? `Your ${p.hasRoute ? "route and fishing time are" : "fishing time is"} in Journal. Trips with no catches count toward your fishing hours.`
            : `${p.weighed ? `${p.weighed === p.fish ? "All" : p.weighed} weighed. ` : ""}Your ${p.hasRoute ? "route, " : ""}catches and plan are in Journal.`}
        </p>
        {p.bag && <p className="c2-fsheet__note">Best five: <strong>{p.bag}</strong></p>}
        {p.extra}
        <button className="c2-btn c2-ins__primary" onClick={p.onRecap}>View trip recap</button>
        <button className="c2-btn c2-ins__secondary" onClick={p.onDone}>Done</button>
        {p.syncing && <p className="c2-fsheet__meta">Your trip will sync when you're back online.</p>}
      </div>
    </Overlay>
  );
}

const fmtHm = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} m` : `${m} m`;
};
