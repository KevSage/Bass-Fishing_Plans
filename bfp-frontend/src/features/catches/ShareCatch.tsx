// src/features/catches/ShareCatch.tsx
//
// Share a catch (Dec 31 2026, ChatGPT screen 18 and the two 4:5 exports). Draws a fresh 1080 × 1350
// image from an allowlist of public values: photo (or the lure on wet stone), weight, species, lure
// and colour, the day, water temperature and wind, the Clarity mark, and the lake name only when the
// angler turns it on (off by default). Never captures the details view: no coordinates, map, custom
// place names, notes, exact time or media URLs. Preview and export are the same drawing.

import { inches } from "@/lib/bag";
import { useEffect, useRef, useState } from "react";
import { Overlay } from "@/design/Overlay";
import { Chevron } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

export type ShareFacts = {
  photo: string | null;          // the catch photo, else null (the lure picture is used)
  lurePicture: string | null;    // wet-stone lure image URL (no-photo cards)
  weight: number | null;         // decimal lb
  length?: number | null;        // inches; the headline when the fish wasn't weighed
  species: string;               // "Largemouth bass"
  lure: string | null;
  color: string | null;
  day: string;                   // "Mar 9"
  personalBest: boolean;
  longest?: boolean;             // your longest of the species
  lake: string | null;           // canonical lake name (shown only when allowed)
  waterF: number | null;         // measured water temperature
  wind: string | null;           // "NW 6 mph"
};

const W = 1080, H = 1350;
const INK = "#080F18", ACCENT = "#39BFFF";
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", Arial, sans-serif';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:/i.test(src)) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const r = Math.max(w / img.width, h / img.height);
  const iw = img.width * r, ih = img.height * r;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

/** Draw the card. Returns the canvas (also used for the on-screen preview). */
export async function drawCard(f: ShareFacts, showLake: boolean): Promise<HTMLCanvasElement> {
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, H);

  // Picture: the photo fills the top; the lure sits on its stone when there's no photo
  const picH = f.photo ? 860 : 760;
  const src = f.photo || f.lurePicture;
  const img = src ? await loadImage(src) : null;
  if (img) {
    ctx.save();
    ctx.filter = f.photo ? "brightness(0.92) saturate(0.95)" : "none";
    cover(ctx, img, 0, f.photo ? 0 : 140, W, picH);
    ctx.restore();
  }
  // Fade the picture into the ink on every edge
  const top = ctx.createLinearGradient(0, 0, 0, 260);
  top.addColorStop(0, "rgba(8,15,24,0.75)"); top.addColorStop(1, "rgba(8,15,24,0)");
  ctx.fillStyle = top; ctx.fillRect(0, 0, W, 260);
  const bottomStart = (f.photo ? 0 : 140) + picH;
  const bot = ctx.createLinearGradient(0, bottomStart - 340, 0, bottomStart);
  bot.addColorStop(0, "rgba(8,15,24,0)"); bot.addColorStop(1, INK);
  ctx.fillStyle = bot; ctx.fillRect(0, bottomStart - 340, W, 340);
  ctx.fillStyle = INK; ctx.fillRect(0, bottomStart, W, H - bottomStart);
  for (const [x0, x1] of [[0, 90], [W, W - 90]] as const) {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, "rgba(8,15,24,0.7)"); g.addColorStop(1, "rgba(8,15,24,0)");
    ctx.fillStyle = g; ctx.fillRect(Math.min(x0, x1), 0, 90, bottomStart);
  }

  // Shoreline motif, top right
  const contours = await loadImage(contoursUrl);
  if (contours) { ctx.save(); ctx.globalAlpha = 0.8; ctx.drawImage(contours, W - 560, -20, 600, 280); ctx.restore(); }

  // Mark
  ctx.fillStyle = "#fff";
  ctx.font = `800 66px ${FONT}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText("Clarity", 56, 118);
  const mw = ctx.measureText("Clarity").width;
  ctx.fillStyle = ACCENT;
  ctx.fillText(".", 56 + mw, 118);

  // Text block
  let y = f.photo ? 835 : 830;
  ctx.fillStyle = ACCENT;
  ctx.font = `800 34px ${FONT}`;
  const eyebrow = [f.personalBest ? "PERSONAL BEST" : f.longest ? "MY LONGEST" : null, f.day.toUpperCase()].filter(Boolean).join("  ·  ");
  (ctx as any).letterSpacing = "4px";
  ctx.fillText(eyebrow, 56, y);
  (ctx as any).letterSpacing = "0px";
  y += 150;
  ctx.fillStyle = "#fff";
  ctx.font = `800 150px ${FONT}`;
  ctx.fillText(f.weight ? `${f.weight.toFixed(2)} lb` : f.length ? inches(f.length) : f.species, 52, y);
  if (f.weight || f.length) {
    y += 85;
    ctx.font = `700 60px ${FONT}`;
    ctx.fillText([f.species, f.weight && f.length ? inches(f.length) : null].filter(Boolean).join(" · "), 56, y);
  }
  y += 85;
  ctx.fillStyle = "#D9E3EC";
  ctx.font = `500 44px ${FONT}`;
  ctx.fillText([f.lure, f.color, showLake ? f.lake : null].filter(Boolean).join(" · "), 56, y);

  // Footer
  ctx.fillStyle = "rgba(165,181,196,0.3)";
  ctx.fillRect(56, H - 128, W - 112, 2);
  ctx.font = `500 38px ${FONT}`;
  ctx.fillStyle = "#A5B5C4";
  ctx.fillText([f.waterF != null ? `Water ${Math.round(f.waterF)}°F` : null, f.wind].filter(Boolean).join(" · "), 56, H - 56);
  ctx.fillStyle = "#fff";
  ctx.font = `700 40px ${FONT}`;
  const url = "bassclarity.com";
  ctx.fillText(url, W - 56 - ctx.measureText(url).width, H - 56);
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));

export function ShareCatch({ facts, onClose }: { facts: ShareFacts; onClose: () => void }) {
  const [showLake, setShowLake] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"share" | "save" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let live = true;
    void drawCard(facts, showLake).then((c) => {
      if (!live) return;
      canvas.current = c;
      try { setPreview(c.toDataURL("image/jpeg", 0.85)); } catch { setPreview(null); setMsg("This photo can't be drawn into a card right now."); }
    });
    return () => { live = false; };
  }, [facts, showLake]);

  const file = async () => {
    const c = canvas.current;
    const b = c ? await toBlob(c) : null;
    return b ? new File([b], "catch.png", { type: "image/png" }) : null;
  };
  const share = async () => {
    setBusy("share"); setMsg(null);
    try {
      const f = await file();
      if (!f) { setMsg("The card couldn't be made."); return; }
      if (navigator.share && navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }).catch(() => {});
      else await save(f);
    } finally { setBusy(null); }
  };
  const save = async (given?: File | null) => {
    setBusy("save"); setMsg(null);
    try {
      const f = given ?? (await file());
      if (!f) { setMsg("The card couldn't be made."); return; }
      const url = URL.createObjectURL(f);
      const a = document.createElement("a");
      a.href = url; a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } finally { setBusy(null); }
  };

  return (
    <Overlay>
      <div className="c2 c2-share" role="dialog" aria-label="Share catch">
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <button className="c2-detail__back" onClick={onClose}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Back</button>
          <div className="c2-lib__kicker">Catch card</div>
          <h1 className="c2-lib__title">Share catch</h1>
        </header>
        <div className="c2-share__preview">{preview ? <img src={preview} alt="Catch card preview" /> : <span className="c2-share__wait">Drawing your card…</span>}</div>
        {facts.lake && (
          <button className="c2-acct-group c2-acct-row c2-share__toggle" role="switch" aria-checked={showLake} onClick={() => setShowLake(!showLake)}>
            <span className="c2-acct-row__icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
            </span>
            <span className="c2-acct-row__label">Show lake name</span>
            <span className={`c2-switch${showLake ? " is-on" : ""}`} aria-hidden><span /></span>
          </button>
        )}
        <p className="c2-share__note">Coordinates and maps stay private. Check your photo for landmarks before sharing.</p>
        {msg && <p className="c2-share__note" style={{ color: "var(--amber)" }}>{msg}</p>}
        <button className="c2-btn c2-ins__primary" onClick={share} disabled={!preview || busy !== null}>{busy === "share" ? "Preparing…" : "Share card"}</button>
        <button className="c2-btn c2-ins__secondary" onClick={() => void save()} disabled={!preview || busy !== null}>{busy === "save" ? "Saving…" : "Save image"}</button>
      </div>
    </Overlay>
  );
}
