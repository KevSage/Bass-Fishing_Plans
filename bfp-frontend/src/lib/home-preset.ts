// src/lib/home-preset.ts
/**
 * Lake Home look (one per account, all lakes): Immersive (default), Technical,
 * Personal. Same modules, data and actions in every look; only the hero changes.
 * Stored on this device per account for now (server-side layout prefs: Slice 9).
 */

import { useEffect, useState } from "react";
import { onAccountChange, readScoped, writeScoped } from "@/lib/account-scope";

export type Preset = "immersive" | "technical" | "personal";
export const PRESETS: { id: Preset; label: string; description: string }[] = [
  { id: "immersive", label: "Immersive", description: "Full satellite view of the water." },
  { id: "technical", label: "Technical", description: "Satellite with the shoreline outlined, plus wind and pressure." },
  { id: "personal", label: "Personal", description: "Your best catch photo from that water." },
];
const KEY = "bc_home_preset";
const listeners = new Set<() => void>();

export function getPreset(): Preset {
  const v = readScoped(KEY);
  return v === "technical" || v === "personal" ? v : "immersive";
}

export function setPreset(p: Preset): void {
  writeScoped(KEY, p);
  listeners.forEach((fn) => fn());
}

onAccountChange(() => listeners.forEach((fn) => fn()));

export function useHomePreset(): Preset {
  const [p, setP] = useState(getPreset);
  useEffect(() => {
    const fn = () => setP(getPreset());
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return p;
}
