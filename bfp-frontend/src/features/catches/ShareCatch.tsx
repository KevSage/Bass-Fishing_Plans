// src/features/catches/ShareCatch.tsx
//
// Share a catch (Jan 1 2027, ChatGPT's approved catch card). The whole card on one screen, with the size,
// the lake switch and Share outside the picture. The card itself is lib/catch-card: what's on screen is
// the file that's shared. Drag the photo to choose what shows. The lake is off every time this opens.

import { useEffect, useMemo, useRef, useState } from "react";
import { Overlay } from "@/design/Overlay";
import { Chevron } from "@/design/icons";
import { CARD_FORMATS, drawCard, loadPictures, type CardFacts, type CardFormat, type CardPictures, type Focus, type LurePicture, type Slack } from "@/lib/catch-card";

const encode = (c: HTMLCanvasElement) => new Promise<File | null>((r) => {
  try { c.toBlob((b) => r(b ? new File([b], "clarity-catch.png", { type: "image/png" }) : null), "image/png"); } catch { r(null); }
});
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const CENTRE: Focus = { x: 0.5, y: 0.4 };

export function ShareCatch({ facts, photos, start = 0, lure, onClose }: {
  facts: CardFacts; /** The catch's photos, and the one it's showing. */ photos: string[]; start?: number; lure: LurePicture | null; onClose: () => void;
}) {
  const [format, setFormat] = useState<CardFormat>("story");
  const [showLake, setShowLake] = useState(false);
  const [at, setAt] = useState(start);
  const [focus, setFocus] = useState<Focus>(CENTRE);
  const [pics, setPics] = useState<CardPictures | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const slack = useRef<Slack>({ x: 0, y: 0 });
  const file = useRef<Promise<File | null> | null>(null);      // made ahead: the share sheet has to open on the tap itself
  const photo = photos[at] ?? null;
  const F = CARD_FORMATS.find((x) => x.id === format)!;

  useEffect(() => {
    let live = true;
    void loadPictures(photo, lure).then((p) => { if (live) { setPics(p); setMsg(p.photoMissing ? "Your photo couldn't load, so this card leaves it out. Check your connection and open it again." : null); } });
    return () => { live = false; };
  }, [photo, lure?.src]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !pics) return;
    slack.current = drawCard(c, format, facts, showLake, pics, focus);
    file.current = null;
    const t = window.setTimeout(() => { file.current = encode(c); }, 250);
    return () => window.clearTimeout(t);
  }, [pics, format, facts, showLake, focus]);

  // Drag the photo inside its frame
  const from = useRef<{ x: number; y: number; f: Focus } | null>(null);
  const move = (e: React.PointerEvent) => {
    const d = from.current, c = canvas.current;
    if (!d || !c) return;
    const k = c.width / c.getBoundingClientRect().width, s = slack.current;
    setFocus({ x: s.x ? clamp(d.f.x - ((e.clientX - d.x) * k) / s.x) : d.f.x, y: s.y ? clamp(d.f.y - ((e.clientY - d.y) * k) / s.y) : d.f.y });
  };

  const share = async () => {
    const c = canvas.current;
    if (!c || busy) return;
    setBusy(true); setMsg(null);
    try {
      const f = await (file.current ?? (file.current = encode(c)));
      if (!f) { file.current = null; setMsg("The card couldn't be made. Try again."); return; }
      if (navigator.share && navigator.canShare?.({ files: [f] })) {
        await navigator.share({ files: [f] }).catch((e: any) => { if (e?.name !== "AbortError") setMsg("Sharing didn't open. Try again."); });
      } else {
        const url = URL.createObjectURL(f), a = document.createElement("a");
        a.href = url; a.download = f.name; a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    } finally { setBusy(false); }
  };

  const ready = !!pics;
  const label = useMemo(() => `${F.label} card, ${F.w} by ${F.h}${photo ? ". Drag to move the photo" : ""}`, [F, photo]);
  return (
    <Overlay>
      <div className="c2 c2-share" role="dialog" aria-label="Share catch">
        <header className="c2-share__head">
          <button className="c2-detail__back" onClick={onClose}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Back</button>
          <h1>Share catch</h1>
          {photos.length > 1 ? <button className="c2-share__photo" onClick={() => { setAt((at + 1) % photos.length); setFocus(CENTRE); }}>Photo {at + 1} of {photos.length}</button> : <span />}
        </header>
        <div className="c2-share__stage">
          <canvas ref={canvas} role="img" aria-label={label} width={F.w} height={F.h} style={{ visibility: ready ? undefined : "hidden", cursor: photo ? "grab" : undefined }}
            onPointerDown={(e) => { if (!pics?.photo) return; e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, y: e.clientY, f: focus }; }}
            onPointerMove={move} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} />
          {!ready && <span className="c2-share__wait">Drawing your card…</span>}
        </div>
        <div className="c2-share__controls">
          <div className="c2-seg" role="radiogroup" aria-label="Size">
            {CARD_FORMATS.map((x) => <button key={x.id} role="radio" aria-checked={x.id === format} className={x.id === format ? "is-on" : ""} onClick={() => setFormat(x.id)}>{x.label}</button>)}
          </div>
          {facts.lake && (
            <button className="c2-share__toggle" role="switch" aria-checked={showLake} onClick={() => setShowLake(!showLake)}>
              <strong>Show lake name</strong><span className={`c2-switch${showLake ? " is-on" : ""}`} aria-hidden><span /></span>
            </button>
          )}
          <p className={`c2-share__note${msg ? " is-msg" : ""}`} role={msg ? "alert" : undefined}>{msg ?? (photo ? "Drag the photo to move it. Landmarks in it can give away your spot." : "Coordinates and maps are never on the card.")}</p>
          <button className="c2-btn c2-ins__primary" onClick={() => void share()} disabled={!ready || busy}>{busy ? "Preparing…" : "Share"}</button>
        </div>
      </div>
    </Overlay>
  );
}
