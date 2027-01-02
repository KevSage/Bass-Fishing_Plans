// src/lib/share-video/overlays.ts
//
// Share video overlays, drawn once at the share copy's full size (ChatGPT social v2 compositing
// contract). The preview shows these same pictures over the playing clip, and the phone
// composites them into the MP4. Text is drawn at final resolution in the house typeface.
//
//   signature  "Clarity." white bold wordmark, cyan period, small shadow (6% left, 13% top)
//   opener     weight / species · lure / lake (opt-in) beside a thin cyan rule, subdued contours
//   panel      Lure reveal: the contour background beneath the full shot (whole clip)
//   lure       Lure reveal: weight, species, the wet-stone lure and its label (first seconds)
//   closing    the optional 1.5 s closing card: centred "Clarity." and bassclarity.com

import { weightParts, type WeightPart } from "@/lib/weight";
import contoursUrl from "@/assets/lake-contours.svg";
import {
  detailLine, headline, layerTimings, outputSize, pictureRect, type LayerName, type LayerTiming, type Rect,
  type ShareFacts, type ShareSettings, type ShareStyle, type Size,
} from "./recipe";

const INK = "#080F18", ACCENT = "#39BFFF", MUTED = "#C9D5E0";
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", Arial, sans-serif';

const images = new Map<string, Promise<HTMLImageElement | null>>();
function loadImage(src: string): Promise<HTMLImageElement | null> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      if (/^https?:/i.test(src) && !src.startsWith(window.location.origin)) img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
    images.set(src, p);
  }
  return p;
}

function canvas(out: Size): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = out.w; c.height = out.h;
  return [c, c.getContext("2d")!];
}

/** Wraps text to at most `lines` lines within `max` px (the last line is shortened with …). */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, lines = 2): string[] {
  const words = text.split(" ");
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= max || !cur) cur = next;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  if (out.length > lines) {
    const kept = out.slice(0, lines);
    let last = kept[lines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > max) last = last.slice(0, -1);
    kept[lines - 1] = `${last.trimEnd()}…`;
    return kept;
  }
  return out;
}

const portraitLike = (out: Size) => out.h >= out.w;

function drawSignature(out: Size): HTMLCanvasElement {
  const [c, ctx] = canvas(out);
  const size = out.w * (portraitLike(out) ? 0.054 : 0.037);
  const x = out.w * 0.06, top = out.h * (portraitLike(out) ? 0.13 : 0.1);
  // Restrained scrim so the mark reads on bright water or sky
  const g = ctx.createRadialGradient(x + size * 1.6, top + size * 0.5, 0, x + size * 1.6, top + size * 0.5, size * 3.2);
  g.addColorStop(0, "rgba(8,15,24,0.28)"); g.addColorStop(1, "rgba(8,15,24,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, out.w, top + size * 4);
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.textBaseline = "top";
  ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = size * 0.18; ctx.shadowOffsetY = size * 0.04;
  ctx.fillStyle = "#fff";
  ctx.fillText("Clarity", x, top);
  ctx.fillStyle = ACCENT;
  ctx.fillText(".", x + ctx.measureText("Clarity").width, top);
  return c;
}

/** "6 lb 13 oz" with small units. Returns its width; draws when given a place. */
function sizeLine(ctx: CanvasRenderingContext2D, parts: WeightPart[], big: string, small: string, gap: number, at?: { x: number; y: number }): number {
  let w = 0;
  parts.forEach((p, i) => {
    if (i) w += gap * 2;
    ctx.font = big; if (at) ctx.fillText(p.n, at.x + w, at.y); w += ctx.measureText(p.n).width + gap;
    ctx.font = small; if (at) ctx.fillText(p.u, at.x + w, at.y); w += ctx.measureText(p.u).width;
  });
  return w;
}

async function drawOpener(out: Size, f: ShareFacts, style: ShareStyle, lakeOn: boolean): Promise<HTMLCanvasElement> {
  const [c, ctx] = canvas(out);
  const base = Math.min(out.w, out.h);
  const landscape = !portraitLike(out);
  const x = out.w * 0.06;
  const pad = base * 0.024;
  const maxW = (landscape ? 0.46 : 0.74) * out.w - pad;
  const details = style === "line";
  const head = details ? headline(f) : null;
  const lineText = details ? detailLine(f) : null;
  const lake = lakeOn ? f.lake : null;
  const headSize = base * 0.075, unitSize = base * 0.038, lineSize = base * (details ? 0.036 : 0.04), lakeSize = base * 0.03;

  ctx.textBaseline = "alphabetic";
  ctx.font = `600 ${lineSize}px ${FONT}`;
  const lineRows = lineText ? wrap(ctx, lineText, maxW) : [];
  ctx.font = `500 ${lakeSize}px ${FONT}`;
  const lakeRows = lake ? wrap(ctx, lake, maxW, 1) : [];
  // Block height, bottom anchored at 75% (vertical and feed) or 84% (landscape)
  const rows: { text: string; font: string; color: string; h: number; parts?: WeightPart[] }[] = [];
  if (head) {
    rows.push({ text: head, parts: f.weight ? weightParts(f.weight) : undefined, font: `800 ${headSize}px ${FONT}`, color: "#fff", h: headSize * 1.08 });
  }
  for (const r of lineRows) rows.push({ text: r, font: `600 ${lineSize}px ${FONT}`, color: "#fff", h: lineSize * 1.3 });
  for (const r of lakeRows) rows.push({ text: r, font: `${details ? 500 : 600} ${details ? lakeSize : lineSize}px ${FONT}`, color: details ? ACCENT : "#fff", h: (details ? lakeSize : lineSize) * 1.35 });
  if (!rows.length) return c;
  const blockH = rows.reduce((a, r) => a + r.h, 0) + pad * 1.2;
  const bottom = out.h * (landscape ? 0.84 : 0.75);
  const top = bottom - blockH;

  // Scrim + subdued contours behind the block
  let widest = 0;
  for (const r of rows) { ctx.font = r.font; widest = Math.max(widest, r.parts ? sizeLine(ctx, r.parts, r.font, `700 ${unitSize}px ${FONT}`, unitSize * 0.3) : ctx.measureText(r.text).width); }
  const scrimW = Math.min(out.w - x, widest + pad * 2 + out.w * 0.16);
  const sg = ctx.createLinearGradient(x, 0, x + scrimW, 0);
  sg.addColorStop(0, "rgba(8,15,24,0.62)"); sg.addColorStop(0.6, "rgba(8,15,24,0.38)"); sg.addColorStop(1, "rgba(8,15,24,0)");
  ctx.fillStyle = sg;
  ctx.fillRect(x, top - pad * 0.4, scrimW, blockH + pad * 0.8);
  const contours = await loadImage(contoursUrl);
  if (contours) {
    ctx.save();
    ctx.beginPath(); ctx.rect(x, top - pad * 0.4, scrimW, blockH + pad * 0.8); ctx.clip();
    ctx.globalAlpha = 0.32;
    const cw = scrimW * 1.1, ch = cw * (contours.height / contours.width || 0.5);
    ctx.drawImage(contours, x + scrimW * 0.25, top + blockH - ch * 0.75, cw, ch);
    ctx.restore();
  }
  // Thin cyan rule
  ctx.fillStyle = ACCENT;
  ctx.fillRect(x, top, Math.max(2, base * 0.0045), blockH);

  let y = top + pad * 0.6;
  const tx = x + pad;
  ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = base * 0.008;
  for (const r of rows) {
    y += r.h;
    ctx.font = r.font; ctx.fillStyle = r.color;
    if (r.parts) sizeLine(ctx, r.parts, r.font, `700 ${unitSize}px ${FONT}`, unitSize * 0.3, { x: tx, y: y - r.h * 0.2 });
    else ctx.fillText(r.text, tx, y - r.h * 0.2);
  }
  return c;
}

function drawPanel(out: Size, pic: Rect, contours: HTMLImageElement | null): HTMLCanvasElement {
  const [c, ctx] = canvas(out);
  const top = pic.y + pic.h;
  const g = ctx.createLinearGradient(0, top, 0, out.h);
  g.addColorStop(0, "rgba(8,15,24,0.86)"); g.addColorStop(1, "rgba(8,15,24,0.94)");
  ctx.fillStyle = g; ctx.fillRect(0, top, out.w, out.h - top);
  if (contours) {
    ctx.save();
    ctx.beginPath(); ctx.rect(0, top, out.w, out.h - top); ctx.clip();
    ctx.globalAlpha = 0.45;
    const cw = out.w * 1.3, ch = cw * (contours.height / contours.width || 0.5);
    ctx.drawImage(contours, -out.w * 0.05, top + (out.h - top) * 0.08, cw, ch);
    ctx.restore();
  }
  return c;
}

async function drawLure(out: Size, pic: Rect, f: ShareFacts, lakeOn: boolean): Promise<HTMLCanvasElement> {
  const [c, ctx] = canvas(out);
  const x = out.w * 0.06;
  let y = pic.y + pic.h + out.h * 0.055;
  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = out.w * 0.006;
  const head = headline(f);
  if (head) {
    const weightShown = f.weight != null && f.weight > 0;
    const big = `800 ${out.w * 0.058}px ${FONT}`;
    ctx.font = big; ctx.fillStyle = "#fff";
    let w = 0;
    if (weightShown) w = sizeLine(ctx, weightParts(f.weight!), big, `700 ${out.w * 0.03}px ${FONT}`, out.w * 0.01, { x, y });
    else { ctx.fillText(head, x, y); w = ctx.measureText(head).width; }
    if (weightShown && f.species) {
      ctx.font = `500 ${out.w * 0.036}px ${FONT}`; ctx.fillStyle = MUTED;
      ctx.fillText(f.species, x + w + out.w * 0.035, y);
    }
  }
  ctx.shadowBlur = 0;
  const art = f.lureArt ? await loadImage(f.lureArt) : null;
  if (art) {
    // The wet-stone picture with its edges faded into the panel
    const w = out.w * 0.88, h = w * (art.height / art.width || 0.5);
    const ax = x - out.w * 0.02, ay = y + out.h * 0.012;
    const [tmp, t] = canvas({ w: Math.round(w), h: Math.round(h) });
    t.drawImage(art, 0, 0, w, h);
    t.globalCompositeOperation = "destination-in";
    const gx = t.createLinearGradient(0, 0, w, 0);
    gx.addColorStop(0, "rgba(0,0,0,0)"); gx.addColorStop(0.12, "#000"); gx.addColorStop(0.88, "#000"); gx.addColorStop(1, "rgba(0,0,0,0)");
    t.fillStyle = gx; t.fillRect(0, 0, w, h);
    const gy = t.createLinearGradient(0, 0, 0, h);
    gy.addColorStop(0, "rgba(0,0,0,0)"); gy.addColorStop(0.15, "#000"); gy.addColorStop(0.85, "#000"); gy.addColorStop(1, "rgba(0,0,0,0)");
    t.fillStyle = gy; t.fillRect(0, 0, w, h);
    ctx.drawImage(tmp, ax, ay, w, h);
    y = ay + h + out.h * 0.01;
  } else {
    y += out.h * 0.04;
  }
  if (f.lure) {
    ctx.font = `700 ${out.w * 0.036}px ${FONT}`; ctx.fillStyle = "#fff";
    ctx.fillText(f.lure, x, y);
    if (f.finish) {
      const w = ctx.measureText(f.lure).width;
      ctx.font = `500 ${out.w * 0.032}px ${FONT}`;
      ctx.fillStyle = MUTED; ctx.fillText(" · ", x + w, y);
      ctx.fillStyle = ACCENT; ctx.fillText(f.finish, x + w + ctx.measureText(" · ").width, y);
    }
  }
  if (lakeOn && f.lake) {
    ctx.font = `500 ${out.w * 0.03}px ${FONT}`; ctx.fillStyle = ACCENT;
    ctx.fillText(f.lake, x, y + out.w * 0.05);
  }
  return c;
}

async function drawClosing(out: Size): Promise<HTMLCanvasElement> {
  const [c, ctx] = canvas(out);
  const base = Math.min(out.w, out.h);
  ctx.fillStyle = INK; ctx.fillRect(0, 0, out.w, out.h);
  const glow = ctx.createRadialGradient(out.w / 2, out.h / 2, 0, out.w / 2, out.h / 2, Math.max(out.w, out.h) * 0.55);
  glow.addColorStop(0, "rgba(57,191,255,0.16)"); glow.addColorStop(1, "rgba(57,191,255,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, out.w, out.h);
  const contours = await loadImage(contoursUrl);
  if (contours) {
    ctx.save(); ctx.globalAlpha = 0.85;
    const cw = out.w * (portraitLike(out) ? 1.0 : 0.6), ch = cw * (contours.height / contours.width || 0.5);
    ctx.drawImage(contours, out.w - cw * 0.92, -ch * 0.05, cw, ch);
    ctx.restore();
  }
  const size = base * 0.12;
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.textBaseline = "alphabetic";
  const w = ctx.measureText("Clarity.").width;
  const x = (out.w - w) / 2, y = out.h / 2 + size * 0.3;
  ctx.fillStyle = "#fff"; ctx.fillText("Clarity", x, y);
  ctx.fillStyle = ACCENT; ctx.fillText(".", x + ctx.measureText("Clarity").width, y);
  ctx.font = `500 ${base * 0.036}px ${FONT}`; ctx.fillStyle = "#A5B5C4";
  const url = "bassclarity.com";
  ctx.fillText(url, (out.w - ctx.measureText(url).width) / 2, y + base * 0.075);
  return c;
}

export type BuiltLayer = LayerTiming & { url: string };
export type BuiltOverlays = { size: Size; pic: Rect; layers: BuiltLayer[]; closing: string | null };

/** Draws every overlay for these settings. PNG data URLs (the preview shows them; the phone gets the same bytes). */
export async function buildOverlays(s: ShareSettings, src: Size, style: ShareStyle, facts: ShareFacts, duration: number): Promise<BuiltOverlays> {
  const out = outputSize(s.format, src);
  const pic = pictureRect(s, src, style);
  const contours = await loadImage(contoursUrl);
  const draw: Record<LayerName, () => Promise<HTMLCanvasElement> | HTMLCanvasElement> = {
    signature: () => drawSignature(out),
    opener: () => drawOpener(out, facts, style, s.lake),
    panel: () => drawPanel(out, pic, contours),
    lure: () => drawLure(out, pic, facts, s.lake),
  };
  const layers: BuiltLayer[] = [];
  for (const t of layerTimings(style, duration, s.lake, facts)) {
    const cv = await draw[t.name]();
    layers.push({ ...t, url: cv.toDataURL("image/png") });
  }
  const closing = s.closing ? (await drawClosing(out)).toDataURL("image/png") : null;
  return { size: out, pic, layers, closing };
}

export const pngBase64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(",") + 1);
