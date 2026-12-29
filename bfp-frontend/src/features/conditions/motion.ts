// src/features/conditions/motion.ts
/**
 * Conditions Pro motion (Kevin, Dec 29 2026: "looks very flat"). What moves comes only from
 * real readings, never decoration that implies weather that isn't there:
 *   glints  light moving on the water; faster and rougher in wind; warm at sunrise/sunset
 *   mist    drifting haze when visibility is low or the provider reports fog/mist
 *   rain    streaks and ripples only for actual rain (amount, or the provider's rain/storm);
 *           a chance of rain alone never animates rain
 *   night   dimmer glints, no warm path
 * Pure and tested; SceneCanvas draws it.
 */

import { useSyncExternalStore } from "react";
import { sceneFor, type Hour, type Scene, type SceneInput } from "./conditions-view";

export type Motion = {
  wind: number;        // mph, drives glint speed and rain slant
  glint: number;       // 0..1 how much light plays on the water
  warm: boolean;       // a warm sun path (sunrise / sunset scenes)
  mist: number;        // 0..1
  rain: number;        // 0..1 intensity
  night: boolean;
};

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export function motionFor(x: SceneInput, scene: Scene): Motion {
  const sky = (x.sky || "").toLowerCase();
  const night = scene === "clear_night" || scene === "night_rain";
  const storm = /thunder|storm/.test(sky);
  const mm = x.rainMm ?? 0;
  let rain = 0;
  if (storm) rain = 0.9;
  else if (/heavy/.test(sky) && /rain|shower/.test(sky)) rain = 0.8;
  else if (/rain|shower/.test(sky)) rain = 0.5;
  else if (/drizzle/.test(sky)) rain = 0.25;
  if (mm > 0) rain = Math.max(rain, clamp(Math.sqrt(mm / 8), 0.15, 1));   // 0.2 mm/h light … 8 mm/h heavy
  if (mm === 0 && !/rain|shower|drizzle|thunder|storm/.test(sky)) rain = 0;
  const foggy = /fog|mist|haze|smoke/.test(sky);
  const vis = x.visibilityMi;
  const mist = foggy ? 0.7 : vis != null && vis < 3 ? clamp((3 - vis) / 3, 0, 0.8) : 0;
  const wind = Math.max(0, x.wind ?? 0);
  const cloud = x.cloud ?? 50;
  const glint = night ? 0.35 : clamp(1 - cloud / 140 - rain * 0.4, 0.25, 1);
  return { wind, glint, warm: scene === "sunrise" || scene === "sunset", mist, rain, night };
}

/** Lake-local minutes since midnight for an hourly sample (its epoch time, else its label). */
export function hourMinutes(h: Hour, offsetSec: number): number | null {
  if (h.t != null) {
    const sec = (((h.t + offsetSec) % 86400) + 86400) % 86400;
    return Math.floor(sec / 60);
  }
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i.exec((h.time || "").trim());
  if (!m) return null;
  let hr = parseInt(m[1], 10) % 12;
  if (/pm/i.test(m[3])) hr += 12;
  return hr * 60 + (m[2] ? parseInt(m[2], 10) : 0);
}

/** Scene and motion for one forecast hour (Play day). */
export function hourScene(h: Hour, offsetSec: number, sunrise: number | null, sunset: number | null): { scene: Scene; motion: Motion; input: SceneInput } {
  const input: SceneInput = {
    nowMin: hourMinutes(h, offsetSec) ?? 12 * 60, sunrise, sunset,
    sky: h.description ?? null, wind: h.wind ?? null, rainMm: h.rain_mm ?? null, tempF: h.temp ?? null,
  };
  const scene = sceneFor(input);
  return { scene, motion: motionFor(input, scene), input };
}

/** Moon disc path: the lit part of a unit circle for a 0..1 phase (0/1 new, 0.5 full). */
export function moonLitPath(phase: number, r = 10, cx = 12, cy = 12): string {
  const p = ((phase % 1) + 1) % 1;
  const lit = 1 - Math.abs(1 - 2 * p);          // 0 new → 1 full
  if (lit < 0.02) return "";
  const waxing = p < 0.5;
  const k = Math.cos(Math.PI * lit);            // terminator ellipse x-radius factor (-1..1)
  const rx = Math.abs(k) * r;
  const outer = waxing ? 1 : 0;                  // waxing: right half lit
  const inner = (k > 0) === waxing ? 0 : 1;
  return `M ${cx} ${cy - r} A ${r} ${r} 0 0 ${outer} ${cx} ${cy + r} A ${rx} ${r} 0 0 ${inner} ${cx} ${cy - r} Z`;
}

/** Where a day's low–high sits on the week's range, as left/width fractions. */
export function rangeBar(low: number, high: number, weekLow: number, weekHigh: number): { left: number; width: number } {
  const span = weekHigh - weekLow || 1;
  const left = clamp((low - weekLow) / span);
  return { left, width: Math.max(0.04, clamp((high - weekLow) / span) - left) };
}

// ---------------------------------------------------------------- the angler's choice
const KEY = "bc_conditions_motion";
const listeners = new Set<() => void>();
function systemReduced(): boolean {
  try { return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}
export function motionOn(): boolean {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch { /* optional */ }
  return !systemReduced();
}
export function setMotionOn(on: boolean) {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* optional */ }
  listeners.forEach((l) => l());
}
export function useMotionOn(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, motionOn, motionOn);
}
