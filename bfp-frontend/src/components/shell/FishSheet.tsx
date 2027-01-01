// src/components/shell/FishSheet.tsx
//
// Fish with no session running (Clarity 2.0): "Where are you fishing?"
//   on recognized water   → Fish [lake] (confirm) · Choose another lake · Start without a lake
//   off recognized water  → with a chosen lake you're not at: Preview [lake] first (nothing recorded),
//                           or start a trip here anyway, without that lake (board 14b);
//                           otherwise Start here anyway (the chosen lake within 1 km, else no lake)
//   no location           → why, and what still works (log a catch, choose a lake)
//   a preview already open → go back to it, or end it and choose again (Kevin, Jan 1: Fish never
//                           silently replaces the preview you left)
// Nothing starts until the angler taps; a suggestion never becomes the lake on its own.
// Sessions record a GPS track, so a session can't start without location.

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { begin, offWaterIdentity, onFishSheet, unassigned, whereAmI, type Chosen, type Here } from "@/lib/session/start-flow";
import { endSession, startPreview } from "@/lib/session/session-service";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import { openCapture } from "@/lib/capture";
import { Close } from "@/design/icons";

export default function FishSheet() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [here, setHere] = useState<Here | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const session = useSession();
  const previewing = sessionRunning(session) && session.preview;
  const previewLake = session.identity?.lakeName || "the lake";

  const locate = (c: Chosen | null) => {
    setHere(null);
    setMsg(null);
    void whereAmI(c).then(setHere);
  };

  useEffect(() => onFishSheet((c) => { setChosen(c); setOpen(true); locate(c); }), []);

  if (!open) return null;
  const away = !previewing && here?.kind === "off-water" && !!chosen && offWaterIdentity(here.at, chosen).lakeType === "unidentified";
  const close = () => { setOpen(false); setHere(null); };
  const start = async (identity: Parameters<typeof begin>[0], at: Parameters<typeof begin>[1]) => {
    setBusy(true);
    const err = await begin(identity, at);
    setBusy(false);
    if (err) { setMsg(err); return; }
    close();
    navigate("/members", { state: { resumeFish: true } });
  };
  // Away from the chosen lake (Kevin, Dec 30): put the angler on that lake. A preview: no GPS track or
  // sync, and press and hold puts them anywhere on the water.
  const fishRemote = async (c: Chosen) => {
    setBusy(true);
    await startPreview({ lakeType: "known", lakeId: null, lakeName: c.name, source: "selected" }, { lat: c.lat, lng: c.lng });
    setBusy(false);
    close();
    navigate("/members", { state: { resumeFish: true } });
  };
  const chooseLake = () => { close(); navigate("/explore", { state: { openSearch: Date.now() } }); };
  const backToPreview = () => { close(); navigate("/members", { state: { resumeFish: true } }); };
  const endPreview = async () => { await endSession(); locate(chosen); };

  return (
    <div className="c2">
      <div role="dialog" aria-label="Where are you fishing?" className="c2-sheet-backdrop" onClick={close}>
        <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 8 }}>
            <div className="c2-sheet__title" style={{ margin: 0 }}>{away ? `You're not at ${chosen!.name}` : "Where are you fishing?"}</div>
            <button className="c2-icon-btn" onClick={close} aria-label="Close"><Close /></button>
          </div>
          {previewing && (
            <div className="c2-stack">
              <p className="c2-muted" style={{ margin: 0, lineHeight: 1.5 }}>
                Your preview of <strong style={{ color: "var(--text)" }}>{previewLake}</strong> is still open.
              </p>
              <button className="c2-btn c2-btn--primary" onClick={backToPreview}>Back to {previewLake}</button>
              <button className="c2-btn c2-btn--secondary" onClick={() => void endPreview()}>
                {chosen && chosen.name !== previewLake ? `End it and fish ${chosen.name}` : "End the preview"}
              </button>
            </div>
          )}

          {!previewing && <>
          {!here && <p className="c2-muted" style={{ margin: "4px 0 12px" }}>Finding your location…</p>}

          {here?.kind === "water" && (
            <div className="c2-stack">
              <p className="c2-muted" style={{ margin: 0 }}>You're on <strong style={{ color: "var(--text)" }}>{here.identity.lakeName}</strong>.</p>
              <button className="c2-btn c2-btn--primary" disabled={busy} onClick={() => start(here.identity, here.at)}>
                {busy ? "Starting…" : `Fish ${here.identity.lakeName}`}
              </button>
              <button className="c2-btn c2-btn--secondary" onClick={chooseLake}>Choose another lake</button>
              <button className="c2-btn c2-btn--outline" disabled={busy} onClick={() => start(unassigned(), here.at)}>Start without a lake</button>
            </div>
          )}

          {away && chosen && here?.kind === "off-water" && (
            <div className="c2-stack">
              <p className="c2-muted" style={{ margin: 0, lineHeight: 1.5 }}>
                Look around in Preview: check depths, plan your spots and stand anywhere on the lake. Nothing is recorded.
              </p>
              <button className="c2-btn c2-btn--primary" disabled={busy} onClick={() => fishRemote(chosen)}>
                {busy ? "Opening…" : `Preview ${chosen.name}`}
              </button>
              <button className="c2-btn c2-btn--secondary" disabled={busy} onClick={() => start(unassigned(), here.at)}>Start a trip here anyway</button>
              <button className="c2-btn c2-btn--outline" onClick={chooseLake}>Choose another lake</button>
              <p className="c2-caption" style={{ margin: 0 }}>A trip started here records where you are now, so it won't count as {chosen.name}.</p>
            </div>
          )}

          {here?.kind === "off-water" && !away && (
            <div className="c2-stack">
              <p className="c2-muted" style={{ margin: 0, lineHeight: 1.5 }}>
                {chosen ? `You don't seem to be on ${chosen.name} or other mapped water.` : "You don't seem to be on mapped water."}
                {" "}You can start here and set the lake later.
              </p>
              <button className="c2-btn c2-btn--primary" disabled={busy} onClick={() => start(offWaterIdentity(here.at, chosen), here.at)}>
                {busy ? "Starting…" : "Start here anyway"}
              </button>
              <button className="c2-btn c2-btn--secondary" onClick={chooseLake}>Choose a lake</button>
            </div>
          )}

          {here?.kind === "no-location" && (
            <div className="c2-stack">
              <p className="c2-muted" style={{ margin: 0, lineHeight: 1.5 }}>
                {here.reason === "denied"
                  ? "Location is off for Clarity. A fishing session records your track, so it needs location: turn it on in Settings."
                  : "Couldn't get your location. A fishing session needs it to record your track."}
              </p>
              <button className="c2-btn c2-btn--primary" onClick={() => locate(chosen)}>Try again</button>
              <button className="c2-btn c2-btn--secondary" onClick={() => { close(); openCapture(); }}>Log a catch instead</button>
            </div>
          )}

          </>}

          {msg && <p role="status" className="c2-caption" style={{ color: "var(--amber)", marginTop: 10 }}>{msg}</p>}
        </div>
      </div>
    </div>
  );
}
