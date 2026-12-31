// src/features/fish/FishSheets.tsx
//
// Fish mode sheets (Dec 31 2026, ChatGPT Fish boards 05–09, 21): trip controls, the end-of-trip
// review, the depth band, a depth check and "Go to". Each opens over the map and closes back to
// it without changing the session, GPS, the Cast Guide target or the map framing.

import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Overlay } from "@/design/Overlay";
import { Chevron, Close, Pin } from "@/design/icons";
import { BAND_LIMITS, setDepthBand, useDepthBand } from "@/lib/depth-band";
import contoursUrl from "@/assets/lake-contours.svg";

export function FishSheetFrame({ title, onClose, children, tall, label, top }: {
  title: string; onClose: () => void; children: ReactNode; tall?: boolean; label?: string;
  /** Above full-screen views (the Insights catch card, Manage media); still under the trimmer and player. */
  top?: boolean;
}) {
  return (
    <Overlay>
      <div className={`c2 c2-fsheet-backdrop${top ? " is-top" : ""}`} role="dialog" aria-label={label || title} onClick={onClose}>
        <div className={`c2-fsheet${tall ? " is-tall" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="c2-fsheet__handle" aria-hidden />
          <div className="c2-fsheet__head">
            <h2>{title}</h2>
            <button className="c2-fsheet__x" onClick={onClose} aria-label="Close"><Close size={22} /></button>
          </div>
          {children}
        </div>
      </div>
    </Overlay>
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
    <FishSheetFrame title="Trip controls" onClose={p.onClose}>
      <div className="c2-row-between" style={{ alignItems: "flex-end" }}>
        <BigTime seconds={p.seconds} />
        <span className={`c2-fchip${paused ? " is-paused" : ""}`}>{paused ? "Paused" : "Fishing"}</span>
      </div>
      <p className="c2-fsheet__meta">{[p.startedAt ? `Started at ${clock(p.startedAt)}` : null, `${p.fish} ${p.fish === 1 ? "fish" : "fish"} logged`].filter(Boolean).join(" · ")}</p>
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
      {p.recordingNote && <p className="c2-fsheet__note">Recording pauses if you lock your phone or leave the app.</p>}
      <button className="c2-btn c2-ins__primary" onClick={() => { (paused ? p.resume : p.pause)(); p.onClose(); }}>{paused ? "Resume trip" : "Pause trip"}</button>
      <button className="c2-btn c2-ins__secondary c2-fdanger" onClick={p.onEnd}>End trip</button>
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- end review (09)

export type TripTotals = { fish: number; weighed: number; bagLb: number; bestLb: number | null; unweighed: number; spotsAdded: number };

export function EndReview(p: {
  lake: string; startedAt: number | null; seconds: number; distanceMi: number; totals: TripTotals; savedOnPhone: boolean;
  busy: boolean; onReviewCatches: () => void; onSpots: () => void; onEnd: () => void; onKeep: () => void;
}) {
  const t = p.totals;
  const window = p.startedAt ? `Today · ${clock(p.startedAt)}–${clock(Date.now())}` : "Today";
  return (
    <Overlay>
      <div className="c2 c2-fend" role="dialog" aria-label="End this trip?">
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <div className="c2-lib__kicker">{p.lake}</div>
          <h1 className="c2-lib__title">End this trip?</h1>
        </header>
        <div className="c2-lib__eyebrow" style={{ marginTop: 18 }}>{window}</div>
        <BigTime seconds={p.seconds} />
        <div className="c2-fend__grid">
          <div><span>Fish logged</span><strong>{t.fish}</strong></div>
          <div><span>Bag{t.weighed ? ` · ${t.weighed} weighed` : ""}</span><strong>{t.weighed ? `${t.bagLb.toFixed(2)} lb` : "–"}</strong></div>
          <div><span>Distance</span><strong>{p.distanceMi >= 0.05 ? `${p.distanceMi.toFixed(1)} mi` : "–"}</strong></div>
          <div><span>Best fish</span><strong>{t.bestLb != null ? `${t.bestLb.toFixed(2)} lb` : "–"}</strong></div>
        </div>
        <div className="c2-fsheet__rows">
          <button className="c2-fsheet__row" onClick={p.onReviewCatches}>
            <span className="c2-fsheet__rowtext"><strong>Review catches</strong></span>
            <span className="c2-fsheet__value">{t.fish === 0 ? "None yet" : t.unweighed ? `${t.unweighed} unweighed` : "All weighed"}</span><Chevron size={18} color="var(--muted)" />
          </button>
          <button className="c2-fsheet__row" onClick={p.onSpots}>
            <span className="c2-fsheet__rowtext"><strong>Saved spots</strong></span>
            <span className="c2-fsheet__value">{t.spotsAdded ? `${t.spotsAdded} added` : "None added"}</span><Chevron size={18} color="var(--muted)" />
          </button>
        </div>
        {t.fish === 0 && <p className="c2-fsheet__note">A trip without a fish still counts: your time on the water goes into fish per hour.</p>}
        {p.savedOnPhone && (
          <div className="c2-detail__plan"><div className="c2-detail__planlabel">Saved on this phone</div><p>Your trip and catches will sync when you're back online.</p></div>
        )}
        <button className="c2-btn c2-ins__primary" disabled={p.busy} onClick={p.onEnd}>{p.busy ? "Saving…" : "End & save trip"}</button>
        <button className="c2-btn c2-ins__secondary" disabled={p.busy} onClick={p.onKeep}>Keep fishing</button>
      </div>
    </Overlay>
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
  const [val, setVal] = useState<string>(chartFt != null ? (Math.round(chartFt * 2) / 2).toFixed(1) : "");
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
        <p>{chartFt != null ? `The chart shows ${chartFt.toFixed(1)} ft here. ` : ""}Your reading stays separate from the chart.</p>
      </div>
      {reason && <p className="c2-fsheet__note" style={{ color: "var(--amber)" }}>{reason}</p>}
      <button className="c2-btn c2-ins__primary" disabled={!ok || !canSave || busy}
        onClick={async () => { setBusy(true); try { await onSave(n); } finally { setBusy(false); } }}>{busy ? "Saving…" : "Save depth check"}</button>
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- go to (•••)

export function GoToSheet({ preview, onClose }: { preview: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <FishSheetFrame title="Go to" onClose={onClose}>
      <div className="c2-fsheet__rows">
        {[["Explore", "/explore"], ["Plans", "/plans"], ["Insights", "/insights"], ["Account", "/account"]].map(([label, path]) => (
          <button key={path} className="c2-fsheet__row" onClick={() => { onClose(); navigate(path); }}>
            <span className="c2-fsheet__rowtext"><strong>{label}</strong></span><Chevron size={18} color="var(--muted)" />
          </button>
        ))}
      </div>
      {!preview && <p className="c2-fsheet__note">Your trip keeps recording. Tap Fish to come back.</p>}
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- trip saved (recap boards 05–06)

export function TripSaved(p: {
  lake: string; seconds: number; distanceMi: number; fish: number; weighed: number; bagLb: number;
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
          {p.fish === 0 ? "No fish logged" : `${p.fish} bass${p.weighed ? ` · ${Math.round(p.bagLb * 10) / 10} lb weighed` : ""}`}
        </h2>
        <p className="c2-fsheet__note">
          {p.fish === 0 ? `Your ${p.hasRoute ? "route and " : ""}fishing time are in Journal. Trips with no catches count toward your fishing hours.`
            : `${p.weighed ? `${p.weighed === p.fish ? "All" : p.weighed} weighed. ` : ""}Your ${p.hasRoute ? "route, " : ""}catches and plan are in Journal.`}
        </p>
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
