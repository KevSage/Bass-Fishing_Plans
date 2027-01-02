// src/lib/catch-card.ts
//
// The catch card (Jan 1 2027, ChatGPT's approved catch card; Kevin: "weight is too large", so the
// headline is about two thirds of the mock's). Story, Feed and Square are each laid out on their own:
// the words keep their size as long as they can and the photo gives up the height. The preview is this
// same drawing at full size, so what you see is the file.
//
// Only what's in CardFacts can reach the picture. Never coordinates, a map, notes or the exact time; the
// lake only when it's switched on. A fresh canvas carries none of the photo's own data (GPS, camera).

import contoursSvg from "@/assets/lake-contours.svg?raw";
import { inches } from "@/lib/bag";
import { weightParts } from "@/lib/weight";

export type CardFormat = "story" | "feed" | "square";
export const CARD_FORMATS: { id: CardFormat; label: string; w: number; h: number; type: number; gap: number; bottom: number }[] = [
  { id: "story", label: "Story", w: 1080, h: 1920, type: 1, gap: 1, bottom: 190 },
  { id: "feed", label: "Feed", w: 1080, h: 1350, type: 0.9, gap: 0.74, bottom: 76 },
  { id: "square", label: "Square", w: 1080, h: 1080, type: 0.8, gap: 0.52, bottom: 46 },
];

export type CardFacts = {
  weight: number | null; length: number | null;
  species: string;                                       // "Largemouth bass"
  record: string | null;                                 // "Personal best", from the catch's own record logic
  day: string;                                           // "Aug 30"
  lake: string | null;
  lure: string | null; finish: string | null;
  /** The lure picture shows another finish: said beside the real one. */
  example: boolean;
  air: number | null; windDir: string | null; wind: number | null; pressureIn: number | null; sky: string | null;
};
export type Condition = { kind: "air" | "wind" | "pressure" | "sky"; label: string; value: string };
export type CardText = { /** The headline: [6 lb][13 oz], [21½ in], or the fish itself when it was neither weighed nor measured. */ size: { n: string; u: string }[]; species: string | null; day: string; lake: string | null; conditions: Condition[] };

/** The words on the card. Missing values are left out; a real zero stays. */
export function cardText(f: CardFacts, showLake: boolean): CardText {
  const len = f.length ? inches(f.length).replace(/ in$/, "") : null;
  const conditions: Condition[] = [];
  if (f.air != null) conditions.push({ kind: "air", label: "Air", value: `${Math.round(f.air)}°F` });
  if (f.wind != null) conditions.push({ kind: "wind", label: "Wind", value: [f.windDir, `${Math.round(f.wind)} mph`].filter(Boolean).join(" ") });
  if (f.pressureIn != null) conditions.push({ kind: "pressure", label: "Pressure", value: `${f.pressureIn.toFixed(2)} inHg` });
  if (f.sky) conditions.push({ kind: "sky", label: "Sky", value: f.sky[0].toUpperCase() + f.sky.slice(1) });
  return {
    size: f.weight ? weightParts(f.weight) : len ? [{ n: len, u: "in" }] : [{ n: f.species, u: "" }],
    species: f.weight || len ? [f.species, f.weight && len ? `${len} in` : null].filter(Boolean).join(" · ") : null,
    day: f.day, lake: showLake ? f.lake : null, conditions,
  };
}

// ---------------------------------------------------------------- pictures
export type LurePicture = { src: string; bbox: { x: number; y: number; w: number; h: number } | null };
export type CardPictures = { photo: HTMLImageElement | null; lure: HTMLImageElement | null; bbox: LurePicture["bbox"]; photoMissing: boolean };

function loadOne(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:/i.test(src) && !src.startsWith(window.location.origin)) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
/** A photo already shown in the app may be cached without permission to draw it: ask once more, fresh. */
const load = async (src: string) => (await loadOne(src))
  ?? (/^https?:/i.test(src) && !/[?&]X-Amz-/i.test(src) ? loadOne(`${src}${src.includes("?") ? "&" : "?"}card=1`) : null);
export async function loadPictures(photo: string | null, lure: LurePicture | null): Promise<CardPictures> {
  const [p, l] = await Promise.all([photo ? load(photo) : null, lure ? load(lure.src) : null]);
  return { photo: p, lure: l, bbox: lure?.bbox ?? null, photoMissing: !!photo && !p };
}

// ---------------------------------------------------------------- drawing
const INK = "#080F17", CYAN = "#39BFFF", MUTED = "#8E9DB0", GOLD = "#F3B94B";
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", Arial, sans-serif';
const SIDE = 68;
type Ctx = CanvasRenderingContext2D;
const font = (ctx: Ctx, weight: number, px: number) => { ctx.font = `${weight} ${px}px ${FONT}`; };
const CAP = 0.72;      // capital height of the system font

const ICON: Record<string, string> = {
  air: "M10 13.2V5a2 2 0 014 0v8.2a4.2 4.2 0 11-4 0zM12 9.5v7",
  wind: "M3 9h11a3 3 0 10-3-3M3 15h15a3 3 0 11-3 3M3 12h8",
  pressure: "M4.2 17.5a9 9 0 1115.6 0M12 13l4-4M10.9 13a1.1 1.1 0 102.2 0 1.1 1.1 0 10-2.2 0",
  sun: "M8 12a4 4 0 108 0 4 4 0 10-8 0M12 2v2.4M12 19.6V22M2 12h2.4M19.6 12H22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M4.9 19.1l1.7-1.7M17.4 6.6l1.7-1.7",
  partly: "M5.2 9.2a3 3 0 115.4-2M8 2.5v1M2.5 8h1M4.2 4.2l.7.7M11.8 4.2l-.7.7M7 19h10a3.5 3.5 0 000-7 5 5 0 00-9.6 1.6A2.7 2.7 0 007 19z",
  cloud: "M6.5 19h11a4 4 0 000-8 5.5 5.5 0 00-10.6 1.8A3.1 3.1 0 006.5 19z",
  rain: "M6.5 15h11a4 4 0 000-8 5.5 5.5 0 00-10.6 1.8A3.1 3.1 0 006.5 15zM8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5",
  star: "M12 3.2l2.7 5.5 6 .9-4.4 4.2 1.1 6L12 17l-5.4 2.8 1.1-6-4.4-4.2 6-.9z",
};
export function skyIcon(sky: string): "sun" | "partly" | "cloud" | "rain" {
  const s = sky.toLowerCase();
  return /rain|drizzle|storm|shower|snow/.test(s) ? "rain" : /clear|sunny/.test(s) ? "sun" : /overcast|fog|mist|^clouds$|^cloudy$/.test(s) ? "cloud" : "partly";
}
function icon(ctx: Ctx, d: string, x: number, y: number, size: number, color: string, width = 1.7) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.stroke(new Path2D(d));
  ctx.restore();
}

/** A rounded box (iOS 15 has no ctx.roundRect). */
function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The shoreline motif, drawn as lines so it stays sharp at any size. */
const LINES = [...contoursSvg.matchAll(/<path([^>]*)>/g)].map((m) => ({ d: /\bd="([^"]+)"/.exec(m[1])?.[1] || "", o: Number(/opacity="([^"]+)"/.exec(m[1])?.[1] ?? 1) })).filter((l) => l.d);
function contours(ctx: Ctx, x: number, y: number, scale: number, turn: number, alpha: number, flip = false) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(turn); ctx.scale(flip ? -scale : scale, scale);
  const g = ctx.createLinearGradient(0, 0, 260, 0);
  g.addColorStop(0, "rgba(52,156,224,0)"); g.addColorStop(0.32, "rgba(49,165,232,0.52)"); g.addColorStop(0.62, "#57BEF6"); g.addColorStop(1, "rgba(40,156,226,0.35)");
  ctx.strokeStyle = g; ctx.lineWidth = 2.2 / scale; ctx.lineCap = "round";
  for (const l of LINES) { ctx.globalAlpha = l.o * alpha; ctx.stroke(new Path2D(l.d)); }
  ctx.restore();
}

/** Words onto at most `max` lines; the last one is shortened with … only when nothing else fits. */
export function wrapWords(measure: (t: string) => number, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || measure(next) <= width) cur = next; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  const kept = out.slice(0, max);
  let last = kept.length - 1;
  if (out.length > max) kept[last] += "…";
  while (last >= 0 && measure(kept[last]) > width && kept[last].length > 2) kept[last] = `${kept[last].replace(/…$/, "").slice(0, -1).trimEnd()}…`;
  return kept;
}
/** The largest size from `px` down to `min` at which the text fits. */
function fit(ctx: Ctx, weight: number, text: string, px: number, min: number, width: number): number {
  for (let s = px; s > min; s -= 1) { font(ctx, weight, s); if (ctx.measureText(text).width <= width) return s; }
  return min;
}

/** Where the photo sits in its frame: 0–1 each way, 0.5 = centred. */
export type Focus = { x: number; y: number };
/** How far the photo can move, in card pixels (0: it fits exactly that way). */
export type Slack = { x: number; y: number };

export function drawCard(c: HTMLCanvasElement, format: CardFormat, f: CardFacts, showLake: boolean, pics: CardPictures, focus: Focus): Slack {
  const F = CARD_FORMATS.find((x) => x.id === format)!;
  const { w: W, h: H, type: T, gap: G } = F;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const ctx = c.getContext("2d", { alpha: false })!;
  ctx.globalAlpha = 1; ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
  ctx.fillStyle = INK; ctx.fillRect(0, 0, W, H);
  const t = cardText(f, showLake);
  const inner = W - SIDE * 2;

  // ---- measure the words first: the photo gets whatever height is left
  const unitGap = 12 * T, pairGap = 28 * T;
  let recPx = 40 * T, recW = 0;
  if (f.record) { font(ctx, 700, recPx); recW = recPx * 1.3 + ctx.measureText(f.record).width + 34; }
  const sized = !!t.size[0].u;
  /** The headline's width at this size; draws it too when given a baseline. */
  const headline = (px: number, base?: number) => {
    let x = 0;
    t.size.forEach((q, i) => {
      if (i) x += pairGap;
      font(ctx, 800, px); if (base != null) ctx.fillText(q.n, SIDE - px * 0.04 + x, base); x += ctx.measureText(q.n).width;
      if (!q.u) return;
      font(ctx, 800, px * 0.5); x += unitGap; if (base != null) ctx.fillText(q.u, SIDE - px * 0.04 + x, base); x += ctx.measureText(q.u).width;
    });
    return x;
  };
  let bigPx = (sized ? 132 : 84) * T;
  while (bigPx > 60 && headline(bigPx) > inner - recW) bigPx -= 2;
  const spPx = 50 * T, whenPx = 38 * T;
  font(ctx, 500, whenPx);
  const measure = (x: string) => ctx.measureText(x).width;
  const when = wrapWords(measure, [t.day, t.lake].filter(Boolean).join("  ·  "), inner, 2);
  const lureH = f.lure ? 158 * T : 0;
  const condH = t.conditions.length ? (60 + 44 + 46) * T + 24 * G : 0;
  const spGap = Math.max(26, 30 * G), whenGap = Math.max(22, 26 * G);      // never touching, even on the square
  const heights = {
    big: bigPx * CAP, sp: t.species ? spGap + spPx * CAP : 0, when: whenGap + whenPx * CAP + (when.length - 1) * whenPx * 1.3,
    lure: lureH ? 42 * G + 2 + 34 * G + lureH : 0, cond: condH ? 34 * G + 2 + 40 * G + condH : 0,
  };
  const words = heights.big + heights.sp + heights.when + heights.lure + heights.cond;
  // No photo: the words move up and the shoreline lines lead
  const top = Math.round(pics.photo ? H - F.bottom - words : Math.max(190 * T, (H - words) * 0.56));

  // ---- shoreline lines along the bottom, kept clear of the words
  const end = top + words;
  contours(ctx, W - 560, H - 190, 2.3, -0.06, 0.6);
  contours(ctx, W * 0.5, H - 130, 2.0, 0.05, 0.3, true);
  const clear = ctx.createLinearGradient(0, end + 6, 0, end + 70);
  clear.addColorStop(0, INK); clear.addColorStop(1, "rgba(8,15,23,0)");
  ctx.fillStyle = clear; ctx.fillRect(0, 0, W, end + 70);

  // ---- photo
  const slack: Slack = { x: 0, y: 0 };
  if (pics.photo) {
    const img = pics.photo, ph = top + 24;
    const k = Math.max(W / img.naturalWidth, ph / img.naturalHeight);
    const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
    slack.x = Math.max(0, iw - W); slack.y = Math.max(0, ih - ph);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, ph); ctx.clip();
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, -slack.x * focus.x, -slack.y * focus.y, iw, ih);
    ctx.restore();
    const from = top - 300 * T, fade = ctx.createLinearGradient(0, from, 0, ph);
    for (const [at, a] of [[0, 0], [0.3, 0.1], [0.55, 0.42], [0.78, 0.82], [0.93, 1], [1, 1]] as const) fade.addColorStop(at, `rgba(8,15,23,${a})`);
    ctx.fillStyle = fade; ctx.fillRect(0, from, W, ph - from + 1);
    const mark = ctx.createRadialGradient(150, 60, 0, 150, 60, 460);      // only so the wordmark reads on a bright sky
    mark.addColorStop(0, "rgba(8,15,23,0.5)"); mark.addColorStop(1, "rgba(8,15,23,0)");
    ctx.fillStyle = mark; ctx.fillRect(0, 0, 620, 520);
    contours(ctx, W - 395 * T, top - 40 * T, 1.75 * T, -0.3, 0.5);
  } else {
    contours(ctx, W * 0.02, top * 0.16, 4.1, -0.05, 0.75);
    contours(ctx, W - 380 * T, top + 30 * T, 1.75 * T, -0.3, 0.4);
  }

  // ---- wordmark
  const markPx = 64 * (0.55 + T * 0.45);
  font(ctx, 800, markPx); ctx.fillStyle = "#fff";
  const markY = (format === "story" ? 88 : 46 + markPx * CAP);
  ctx.fillText("Clarity", SIDE - 4, markY);
  ctx.fillStyle = CYAN; ctx.fillText(".", SIDE - 4 + ctx.measureText("Clarity").width, markY);

  // ---- size, record, species, day and lake
  let y = top + heights.big;
  ctx.fillStyle = "#fff"; headline(bigPx, y);
  if (f.record) {
    font(ctx, 700, recPx); ctx.fillStyle = GOLD;
    const rw = ctx.measureText(f.record).width, ry = y - (heights.big - recPx * CAP) / 2;
    ctx.fillText(f.record, W - SIDE - rw, ry);
    icon(ctx, ICON.star, W - SIDE - rw - recPx * 1.32, ry - recPx * 0.93, recPx * 1.16, GOLD, 1.9);
  }
  if (t.species) { y += heights.sp; fit(ctx, 700, t.species, spPx, 30, inner); ctx.fillStyle = "#fff"; ctx.fillText(t.species, SIDE, y); }
  font(ctx, 500, whenPx); ctx.fillStyle = MUTED;
  y += whenGap + whenPx * CAP;
  when.forEach((line, i) => ctx.fillText(line, SIDE, y + i * whenPx * 1.3));
  y += (when.length - 1) * whenPx * 1.3;
  const rule = () => { ctx.fillStyle = "rgba(77,133,178,0.75)"; ctx.fillRect(SIDE, Math.round(y), inner, 2); y += 2; };

  // ---- lure
  if (f.lure) {
    y += 42 * G; rule(); y += 34 * G;
    let x = SIDE;
    if (pics.lure) {
      const tw = lureH * 2.2, b = pics.bbox ?? { x: 0.1, y: 0.15, w: 0.8, h: 0.6 }, img = pics.lure;
      // The whole lure, with stone around it
      let sw = Math.min(1, b.w + 0.1) * img.naturalWidth, sh = sw / (tw / lureH);
      const need = Math.min(1, b.h + 0.06) * img.naturalHeight;
      if (sh < need) { sh = need; sw = Math.min(img.naturalWidth, sh * (tw / lureH)); sh = sw / (tw / lureH); }
      const sx = Math.max(0, Math.min(img.naturalWidth - sw, (b.x + b.w / 2) * img.naturalWidth - sw / 2));
      const sy = Math.max(0, Math.min(img.naturalHeight - sh, (b.y + b.h / 2) * img.naturalHeight - sh / 2));
      ctx.save(); rounded(ctx, x, y, tw, lureH, 20 * T); ctx.clip();
      ctx.drawImage(img, sx, sy, sw, Math.min(sh, img.naturalHeight), x, y, tw, lureH);
      ctx.restore();
      x += tw + 32;
    }
    const room = W - SIDE - x, namePx = fitLines(ctx, f.lure, 48 * T, 32, room);
    font(ctx, 700, namePx);
    const name = wrapWords((s) => ctx.measureText(s).width, f.lure, room, 2);
    const finPx = 36 * T, blockH = name.length * namePx * 1.14 + (f.finish ? finPx * 1.35 : 0);
    let ly = y + (lureH - blockH) / 2 + namePx * 0.86;
    ctx.fillStyle = "#fff";
    for (const n of name) { ctx.fillText(n, x, ly); ly += namePx * 1.14; }
    if (f.finish) {
      const ty = ly - namePx * 1.14 + finPx * 1.42;
      font(ctx, 600, finPx * 0.72);
      const tag = f.example && pics.lure ? "Example finish" : null, tagW = tag ? ctx.measureText(tag).width + 28 : 0;
      const finRoom = room - (tag ? tagW + 16 : 0);
      fit(ctx, 500, f.finish, finPx, finPx * 0.74, finRoom); ctx.fillStyle = MUTED;
      const fin = wrapWords((s) => ctx.measureText(s).width, f.finish, finRoom, 1)[0];
      ctx.fillText(fin, x, ty);
      if (tag) {
        const tx = x + ctx.measureText(fin).width + 16, thh = finPx * 1.12;
        rounded(ctx, tx, ty - finPx * 0.9, tagW, thh, 9); ctx.fillStyle = "#14293B"; ctx.fill();
        font(ctx, 600, finPx * 0.72); ctx.fillStyle = "#9CD9FB"; ctx.fillText(tag, tx + 14, ty - finPx * 0.1);
      }
    }
    y += lureH;
  }

  // ---- conditions at the catch
  const n = t.conditions.length;
  if (n) {
    y += (f.lure ? 34 : 42) * G; rule(); y += 40 * G;
    const labelPx = 31 * T;
    let valPx = 41 * T, widths: number[] = [];
    for (; valPx > 24; valPx -= 1) {
      widths = t.conditions.map((q) => { font(ctx, 500, labelPx); const a = ctx.measureText(q.label).width; font(ctx, 700, valPx); return Math.max(a, ctx.measureText(q.value).width, 60 * T); });
      const ok = n === 4 ? widths.reduce((a, b) => a + b, 0) + 3 * 44 <= inner : widths.every((v) => v <= inner / n - 40);
      if (ok) break;
    }
    // Four share the leftover space between them; fewer get even columns
    const space = n === 4 ? (inner - widths.reduce((a, b) => a + b, 0)) / 3 : 0;
    let x = SIDE;
    t.conditions.forEach((q, i) => {
      if (n !== 4) x = SIDE + (inner / n) * i + (i ? 34 : 0);
      if (i) { ctx.fillStyle = "rgba(77,133,178,0.55)"; ctx.fillRect(Math.round(n === 4 ? x - space / 2 : x - 34), Math.round(y + 8 * T), 2, condH - 12 * T); }
      icon(ctx, q.kind === "sky" ? ICON[skyIcon(q.value)] : ICON[q.kind], x - 4 * T, y, 62 * T, CYAN);
      font(ctx, 500, labelPx); ctx.fillStyle = MUTED; ctx.fillText(q.label, x, y + 60 * T + 12 * G + 30 * T);
      font(ctx, 700, valPx); ctx.fillStyle = "#fff"; ctx.fillText(q.value, x, y + condH - 4 * T);
      x += widths[i] + space;
    });
  }
  return slack;
}
/** The name on one line if it fits at a readable size, else at full size over two. */
function fitLines(ctx: Ctx, text: string, px: number, min: number, width: number): number {
  const one = fit(ctx, 700, text, px, min, width);
  font(ctx, 700, one);
  return one >= px * 0.8 && ctx.measureText(text).width <= width ? one : px * 0.88;
}
