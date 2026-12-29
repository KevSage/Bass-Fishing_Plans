// src/features/fish/FishTop.tsx
//
// Fish Mode top bar: the lake name and the whole "● Fishing · 1h 41m ⌄" row, which opens
// the session controls (it never ends the session itself). ••• holds the other places
// in the app; the session keeps recording there and Resume brings you back.

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Overlay } from "@/design/Overlay";
import { ChevronDown, Close, More } from "@/design/icons";
import { fishingTime } from "./fish-view";

export type ViewMode = "instruments" | "hybrid" | "map";

export type SessionControls = {
  lakeName: string;
  status: "active" | "paused";
  preview: boolean;
  fishingSeconds: number;
  distanceMi: number;
  mode: ViewMode;
  setMode: (m: ViewMode) => void;
  keepAwake: boolean;
  toggleAwake: () => void;
  pause: () => void;
  resume: () => void;
  onConditions: () => void;
  bandText?: string | null;     // set when the lake has a depth chart
  onBand?: () => void;
  onDepthCheck?: () => void;    // set when a depth check can be logged
  onName?: () => void;          // set for water with no name yet
  end: () => void;
};

const MODES: { id: ViewMode; label: string }[] = [
  { id: "map", label: "Map" },
  { id: "hybrid", label: "Map + depth" },
  { id: "instruments", label: "Instruments" },
];

export function FishTop(c: SessionControls) {
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<null | "session" | "more">(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const close = () => { setSheet(null); setConfirmEnd(false); };
  const state = c.preview ? "Preview" : c.status === "paused" ? "Paused" : "Fishing";
  const dot = c.preview ? "#a78bfa" : c.status === "paused" ? "var(--amber)" : "var(--green)";
  const go = (path: string) => { close(); navigate(path); };

  return (
    <div className="c2 c2-fish-top">
      <div className="c2-fish-top__text">
        <h1 className="c2-fish-top__lake">{c.lakeName}</h1>
        <button className="c2-fish-top__status" onClick={() => setSheet("session")}
          aria-label={`${state}, ${fishingTime(c.fishingSeconds)}. Session controls`} aria-haspopup="dialog">
          <span className="c2-fish-top__dot" style={{ background: dot }} />
          {state} · {c.status === "paused" && !c.preview ? fishingTime(c.fishingSeconds) + " fished" : fishingTime(c.fishingSeconds)}
          <ChevronDown size={18} />
        </button>
        {c.onName && <button className="c2-chip" style={{ marginTop: 6 }} onClick={c.onName}>Name this water</button>}
      </div>
      <button className="c2-fish-top__more" onClick={() => setSheet("more")} aria-label="More"><More /></button>

      {sheet === "session" && (
        <Overlay>
          <div role="dialog" aria-label="Session" className="c2 c2-sheet-backdrop c2-fish-backdrop" onClick={close}>
            <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="c2-row-between" style={{ marginBottom: 2 }}>
                <div className="c2-sheet__title" style={{ margin: 0 }}>{c.lakeName}</div>
                <button className="c2-icon-btn" onClick={close} aria-label="Close"><Close /></button>
              </div>
              <p className="c2-caption" style={{ marginTop: 0 }}>
                {state} · {fishingTime(c.fishingSeconds)} fished{c.distanceMi >= 0.1 ? ` · ${c.distanceMi.toFixed(1)} mi` : ""}
              </p>

              {confirmEnd ? (
                <div className="c2-stack" style={{ marginTop: 10 }}>
                  <strong>{c.preview ? "Exit the preview?" : "End this session?"}</strong>
                  {!c.preview && <p className="c2-muted" style={{ margin: 0 }}>Your track and catches are saved. You can start a new session any time.</p>}
                  <button className="c2-btn c2-btn--danger" onClick={() => { close(); c.end(); }}>{c.preview ? "Exit preview" : "End session"}</button>
                  <button className="c2-btn c2-btn--outline" onClick={() => setConfirmEnd(false)}>Keep fishing</button>
                </div>
              ) : (
                <>
                  <div className="c2-micro" style={{ margin: "10px 0 6px" }}>View</div>
                  <div className="c2-seg" role="radiogroup" aria-label="View">
                    {MODES.map((m) => (
                      <button key={m.id} role="radio" aria-checked={c.mode === m.id} className={c.mode === m.id ? "is-on" : ""}
                        onClick={() => c.setMode(m.id)}>{m.label}</button>
                    ))}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    {!c.preview && (
                      <button className="c2-list-row" onClick={() => { (c.status === "paused" ? c.resume : c.pause)(); close(); }}>
                        <span className="c2-list-row__body">
                          <span className="c2-list-row__title" style={{ display: "block" }}>{c.status === "paused" ? "Resume" : "Pause"}</span>
                          <span className="c2-list-row__sub">{c.status === "paused" ? "Start counting fishing time again" : "Stops fishing time; the session stays open"}</span>
                        </span>
                      </button>
                    )}
                    <button className="c2-list-row" onClick={() => { close(); c.onConditions(); }}>
                      <span className="c2-list-row__body">
                        <span className="c2-list-row__title" style={{ display: "block" }}>Conditions</span>
                        <span className="c2-list-row__sub">Weather, water and wind now</span>
                      </span>
                    </button>
                    {c.onBand && (
                      <button className="c2-list-row" onClick={() => { close(); c.onBand!(); }}>
                        <span className="c2-list-row__body">
                          <span className="c2-list-row__title" style={{ display: "block" }}>Depth band</span>
                          <span className="c2-list-row__sub">{c.bandText || "Highlight a bottom depth to follow"}</span>
                        </span>
                      </button>
                    )}
                    {c.onDepthCheck && (
                      <button className="c2-list-row" onClick={() => { close(); c.onDepthCheck!(); }}>
                        <span className="c2-list-row__body">
                          <span className="c2-list-row__title" style={{ display: "block" }}>Log a depth check</span>
                          <span className="c2-list-row__sub">Compare the chart with your sonar</span>
                        </span>
                      </button>
                    )}
                    {!c.preview && (
                      <button className="c2-list-row" role="switch" aria-checked={c.keepAwake} onClick={c.toggleAwake}>
                        <span className="c2-list-row__body">
                          <span className="c2-list-row__title" style={{ display: "block" }}>Keep screen on</span>
                          <span className="c2-list-row__sub">Uses more battery</span>
                        </span>
                        <span className={`c2-switch${c.keepAwake ? " is-on" : ""}`} aria-hidden><span /></span>
                      </button>
                    )}
                  </div>
                  <button className="c2-btn c2-btn--outline" style={{ marginTop: 14, color: "#f87171", borderColor: "rgba(248,113,113,0.5)" }}
                    onClick={() => setConfirmEnd(true)}>{c.preview ? "Exit preview" : "End session…"}</button>
                </>
              )}
            </div>
          </div>
        </Overlay>
      )}

      {sheet === "more" && (
        <Overlay>
          <div role="dialog" aria-label="More" className="c2 c2-sheet-backdrop c2-fish-backdrop" onClick={close}>
            <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="c2-row-between" style={{ marginBottom: 4 }}>
                <div className="c2-sheet__title" style={{ margin: 0 }}>Go to</div>
                <button className="c2-icon-btn" onClick={close} aria-label="Close"><Close /></button>
              </div>
              {[["Explore", "/explore"], ["Plans", "/plans"], ["Insights", "/insights"], ["Account", "/account"]].map(([label, path]) => (
                <button key={path} className="c2-list-row" onClick={() => go(path)}>
                  <span className="c2-list-row__body"><span className="c2-list-row__title">{label}</span></span>
                </button>
              ))}
              {!c.preview && <p className="c2-caption" style={{ marginTop: 10 }}>Your session keeps recording. Tap Fish to come back.</p>}
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
