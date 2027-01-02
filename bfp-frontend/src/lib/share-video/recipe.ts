// src/lib/share-video/recipe.ts
//
// Share video (ChatGPT social v2 boards 01–21, Dec 31 2026): one recipe for the preview and the
// share copy. Pure, so the layout and timing rules are tested here; the overlays are drawn from
// it (overlays.ts) and the phone composites them (ios/App/App/ShareRenderer.swift).
//
// Rules from the handoff:
// - Formats: Original (the clip's own shape), 9:16 vertical 1080 × 1920, 4:5 feed 1080 × 1350.
//   Fit (default for a shape change) keeps the whole picture over a blurred copy; Fill crops and can
//   be dragged and zoomed. The crop is kept per format.
// - Details show from the first frame and fade out over the last 0.2 s of the first 3 s (shorter
//   clips: at most 75% of the clip). The small "Clarity." mark stays on the rest of the footage.
// - The optional closing card adds 1.5 s after the last frame (an 18 s clip becomes 19.5 s).
// - Lake name: off on every new share, independent of the details; it's visible text only.
// - Lure reveal: landscape clips in the vertical format, and only with approved artwork of the
//   logged finish. Otherwise the plain catch line is used.

import { lbOz } from "@/lib/weight";

export type ShareFormat = "original" | "vertical" | "feed";
export type ShareFit = "fit" | "fill";
export type ShareStyle = "signature" | "line" | "lure";
/** The view's centre in the source (0–1 each way) and zoom (1 = just covers the frame). */
export type Crop = { x: number; y: number; zoom: number };
export type Size = { w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** Approved display values only. Never coordinates, notes, exact time or URLs. */
export type ShareFacts = {
  weight: number | null;      // decimal lb
  species: string | null;     // "Largemouth"
  lure: string | null;        // "Jerkbait"
  finish: string | null;      // "Pro blue" (shown only when it matches the artwork, for the reveal)
  lake: string | null;        // cleaned public lake name, null when it can't be shown
  lureArt: string | null;     // wet-stone artwork of the logged lure and finish, null when not approved/matching
};

export type ShareSettings = {
  format: ShareFormat;
  fit: ShareFit;
  crops: Partial<Record<ShareFormat, Crop>>;
  style: ShareStyle;
  lake: boolean;
  sound: boolean;
  closing: boolean;
};

export const CLOSING_SECONDS = 1.5;
export const OPENER_SECONDS = 3;
export const FADE_SECONDS = 0.2;
export const CENTER: Crop = { x: 0.5, y: 0.5, zoom: 1 };

export function newSettings(clipHasSound: boolean): ShareSettings {
  return { format: "original", fit: "fit", crops: {}, style: "line", lake: false, sound: clipHasSound, closing: false };
}

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** The share copy's size. Original keeps the clip's shape (within 1920 × 1080, never upscaled). */
export function outputSize(format: ShareFormat, src: Size): Size {
  if (format === "vertical") return { w: 1080, h: 1920 };
  if (format === "feed") return { w: 1080, h: 1350 };
  const long = Math.max(src.w, src.h), short = Math.min(src.w, src.h);
  if (!long || !short) return { w: 1080, h: 1920 };
  const k = Math.min(1, 1920 / long, 1080 / short);
  return { w: even(src.w * k), h: even(src.h * k) };
}

export const isLandscape = (s: Size) => s.w > s.h * 1.15;
export const isPortrait = (s: Size) => s.h > s.w * 1.15;
/** Whether this format changes the clip's shape (so Fit/Fill matters). */
export function shapeChanges(format: ShareFormat, src: Size): boolean {
  if (format === "original" || !src.w || !src.h) return false;
  const o = outputSize(format, src);
  return Math.abs(o.w / o.h - src.w / src.h) > 0.02;
}

export function canLureReveal(format: ShareFormat, src: Size, facts: ShareFacts): boolean {
  return format === "vertical" && isLandscape(src) && !!facts.lureArt && !!facts.lure;
}

/** The look actually used (Lure reveal falls back to the catch line when it can't be shown). */
export function effectiveStyle(s: ShareSettings, src: Size, facts: ShareFacts): ShareStyle {
  if (s.style === "lure" && !canLureReveal(s.format, src, facts)) return "line";
  if (s.style === "line" && !hasDetails(facts)) return "signature";
  return s.style;
}

export function clampCrop(c: Crop, out: Size, src: Size): Crop {
  const zoom = Math.max(1, Math.min(3, c.zoom || 1));
  if (!src.w || !src.h) return { x: 0.5, y: 0.5, zoom };
  const k = Math.max(out.w / src.w, out.h / src.h) * zoom;
  // Half the visible part of the source, as a fraction of the source
  const hx = Math.min(0.5, out.w / (src.w * k) / 2), hy = Math.min(0.5, out.h / (src.h * k) / 2);
  return { x: Math.max(hx, Math.min(1 - hx, c.x)), y: Math.max(hy, Math.min(1 - hy, c.y)), zoom };
}

/** Where the upright picture sits in the output (top-left origin). Fill may extend past the frame. */
export function pictureRect(s: ShareSettings, src: Size, style: ShareStyle): Rect {
  const out = outputSize(s.format, src);
  if (!src.w || !src.h) return { x: 0, y: 0, w: out.w, h: out.h };
  if (s.format === "original") return { x: 0, y: 0, w: out.w, h: out.h };
  if (s.fit === "fill" && style !== "lure") {
    const c = clampCrop(s.crops[s.format] || CENTER, out, src);
    const k = Math.max(out.w / src.w, out.h / src.h) * c.zoom;
    const w = src.w * k, h = src.h * k;
    return { x: out.w / 2 - c.x * w, y: out.h / 2 - c.y * h, w, h };
  }
  const k = Math.min(out.w / src.w, out.h / src.h);
  const w = src.w * k, h = src.h * k;
  // Lure reveal: the whole shot sits high so the lure fits beneath it
  const y = style === "lure" ? out.h * 0.2 : (out.h - h) / 2;
  return { x: (out.w - w) / 2, y, w, h };
}

/** The blurred copy shows only when the picture doesn't cover the frame. */
export function needsBackground(s: ShareSettings, src: Size, style: ShareStyle): boolean {
  const r = pictureRect(s, src, style), out = outputSize(s.format, src);
  return r.x > 0.5 || r.y > 0.5 || r.x + r.w < out.w - 0.5 || r.y + r.h < out.h - 0.5;
}

/** How long the details show: 3 s, or at most 75% of a clip shorter than 4 s. */
export function openerSeconds(duration: number): number {
  if (!(duration > 0)) return OPENER_SECONDS;
  return duration < 4 ? Math.min(OPENER_SECONDS, duration * 0.75) : OPENER_SECONDS;
}

export const totalSeconds = (duration: number, closing: boolean) => duration + (closing ? CLOSING_SECONDS : 0);

export type LayerName = "signature" | "opener" | "panel" | "lure";
export type LayerTiming = { name: LayerName; start: number; end: number; fadeIn: number; fadeOut: number };

/** Which overlays show when. The closing card is separate (after the last source frame). */
export function layerTimings(style: ShareStyle, duration: number, lakeOn: boolean, facts: ShareFacts): LayerTiming[] {
  const open = openerSeconds(duration);
  const fade = Math.min(FADE_SECONDS, open / 4);
  const out: LayerTiming[] = [{ name: "signature", start: 0, end: duration, fadeIn: 0, fadeOut: 0 }];
  if (style === "lure") {
    out.push({ name: "panel", start: 0, end: duration, fadeIn: 0, fadeOut: 0 });
    out.push({ name: "lure", start: 0, end: open, fadeIn: 0, fadeOut: fade });
  } else if (style === "line" || (lakeOn && facts.lake)) {
    out.push({ name: "opener", start: 0, end: open, fadeIn: 0, fadeOut: fade });
  }
  return out;
}

export function alphaAt(l: LayerTiming, t: number): number {
  if (t < l.start || t >= l.end) return 0;
  let a = 1;
  if (l.fadeIn > 0) a = Math.min(a, (t - l.start) / l.fadeIn);
  if (l.fadeOut > 0) a = Math.min(a, (l.end - t) / l.fadeOut);
  return Math.max(0, Math.min(1, a));
}

// ---------------------------------------------------------------- text

export const hasDetails = (f: ShareFacts) => f.weight != null && f.weight > 0 || !!f.species || !!f.lure;

/** The big line: the weight, else the species. Never "0 lb". */
export function headline(f: ShareFacts): string | null {
  if (f.weight != null && f.weight > 0) return lbOz(f.weight);
  return f.species || null;
}

/** "Largemouth · Jerkbait": missing facts and their separators are left out. */
export function detailLine(f: ShareFacts): string | null {
  const parts = [f.weight != null && f.weight > 0 ? f.species : null, f.lure].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** Caption to paste with the video. Notes, time, coordinates and links are never added. */
export function caption(f: ShareFacts, o: { lure: boolean; lake: boolean }): string {
  const fish = (f.species || "bass").toLowerCase();
  const head = f.weight != null && f.weight > 0 ? `${lbOz(f.weight)} ${fish}` : fish.charAt(0).toUpperCase() + fish.slice(1);
  const lure = o.lure && f.lure ? ` on a ${f.finish ? `${f.finish} ` : ""}${f.lure.toLowerCase()}` : "";
  const lake = o.lake && f.lake ? ` at ${f.lake}` : "";
  return `${head}${lure}${lake}.`;
}

export function formatSeconds(s: number): string {
  const whole = Math.floor(s + 1e-6);
  const half = s - whole >= 0.45 ? ".5" : "";
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}${half}`;
}

export const formatLabel = (f: ShareFormat) => (f === "vertical" ? "Vertical" : f === "feed" ? "Feed" : "Original");
