// src/lib/highlights/trim.ts
/**
 * Clip editor rules (Kevin, Dec 28 2026: up to 30 s at 1080p). Pure and tested.
 * The selection starts at 15 s; the angler can stretch it to 30 s. A photo time inside the
 * video is only a marker (never a verified strike).
 */

export const MAX_CLIP_S = 30;
export const DEFAULT_CLIP_S = 15;
export const MIN_CLIP_S = 1;

export type Trim = { start: number; end: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** First selection: 15 s (or the whole video if shorter), around the photo time when it's
 *  inside the video (a third before, two thirds after), else from the start. */
export function defaultTrim(duration: number, markerS?: number | null): Trim {
  const d = Math.max(0, duration);
  const len = Math.min(DEFAULT_CLIP_S, d);
  if (markerS != null && markerS >= 0 && markerS <= d) {
    const start = clamp(markerS - len / 3, 0, d - len);
    return { start: round(start), end: round(start + len) };
  }
  return { start: 0, end: round(len) };
}

/** Move one handle; the other stays put unless the window would exceed 30 s or shrink
 *  under 1 s, in which case the moved handle stops. */
export function moveHandle(t: Trim, which: "start" | "end", to: number, duration: number): Trim {
  const min = Math.min(MIN_CLIP_S, duration);
  if (which === "start") {
    const start = clamp(to, Math.max(0, t.end - MAX_CLIP_S), t.end - min);
    return { start: round(start), end: t.end };
  }
  const end = clamp(to, t.start + min, Math.min(duration, t.start + MAX_CLIP_S));
  return { start: t.start, end: round(end) };
}

/** Slide the whole window (drag inside it), keeping its length. */
export function slide(t: Trim, delta: number, duration: number): Trim {
  const len = t.end - t.start;
  const start = clamp(t.start + delta, 0, Math.max(0, duration - len));
  return { start: round(start), end: round(start + len) };
}

/** Where a photo time falls in the video (seconds), or null if outside or unknown. */
export function markerSeconds(videoStartIso: string | null | undefined, photoIso: string | null | undefined, duration: number): number | null {
  if (!videoStartIso || !photoIso) return null;
  const a = Date.parse(videoStartIso), b = Date.parse(photoIso);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const s = (b - a) / 1000;
  return s >= 0 && s <= duration ? round(s) : null;
}

/** 0:07 / 1:05 */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** App-made media id (the server's retry key). */
export function newMediaId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  const raw = c && "randomUUID" in c ? c.randomUUID().replace(/-/g, "") : Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
  return "med_" + raw.replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
}

const round = (v: number) => Math.round(v * 100) / 100;
