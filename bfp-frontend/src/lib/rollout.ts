// src/lib/rollout.ts
/**
 * Rollout switches for Clarity 2.0. Each new piece ships behind a switch, so
 * turning it off restores today's app exactly.
 *
 * Priority: ?shell=new / ?shell=old in the URL (remembered on this device)
 * > the device setting (Account → "Clarity 2.0 layout") > the build default
 * (VITE_NEW_SHELL=1). Off unless something turns it on.
 */

const SHELL_KEY = "bc_flag_new_shell";
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" && typeof localStorage?.getItem === "function" ? localStorage : null;
  } catch {
    return null;
  }
}

function buildDefault(): boolean {
  try {
    return String((import.meta as any).env?.VITE_NEW_SHELL ?? "") === "1";
  } catch {
    return false;
  }
}

/** Apply ?shell=new|old once (for testing on the web and in TestFlight links). */
export function applyShellParam(search: string): void {
  const v = new URLSearchParams(search).get("shell");
  if (v === "new" || v === "old") setNewShell(v === "new");
}

export function newShellEnabled(): boolean {
  const v = storage()?.getItem(SHELL_KEY);
  if (v === "1") return true;
  if (v === "0") return false;
  return buildDefault();
}

export function setNewShell(on: boolean): void {
  try {
    storage()?.setItem(SHELL_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn());
}

export function onRolloutChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------------------------------------------------------------- Discovery (fishfinder upload + review passes)
const DISCOVERY_KEY = "bc_flag_discovery";

/** Fishfinder import and Review passes (also needs DISCOVERY_ENABLED on the server). ?discovery=on|off. */
export function discoveryEnabled(): boolean {
  const v = storage()?.getItem(DISCOVERY_KEY);
  if (v === "1") return true;
  if (v === "0") return false;
  try {
    return String((import.meta as any).env?.VITE_DISCOVERY ?? "") === "1";
  } catch {
    return false;
  }
}

export function setDiscovery(on: boolean): void {
  try {
    storage()?.setItem(DISCOVERY_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn());
}

export function applyDiscoveryParam(search: string): void {
  const v = new URLSearchParams(search).get("discovery");
  if (v === "on" || v === "off") setDiscovery(v === "on");
}
