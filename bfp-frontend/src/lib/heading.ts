// src/lib/heading.ts
//
// Phone compass heading for Cast Guide's clock direction. 12 o'clock = where
// the top of the phone points (hold or mount it pointing at the bow).
//
// iOS: DeviceOrientationEvent.webkitCompassHeading (degrees from magnetic
// north, already tilt-compensated), after DeviceOrientationEvent.requestPermission()
// from a tap. Magnetic vs true differs by ~5° in Georgia, well under a 30° clock
// hour, so no declination correction. Untested near the motor/battery: the field
// test decides whether the clock stays.

import { useEffect, useState } from "react";

export type CompassStatus = "off" | "asking" | "on" | "denied" | "unavailable";

type OrientationEventWithCompass = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };

let status: CompassStatus = "off";
let heading: number | null = null;   // smoothed, 0–360
let lastAt = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function onOrientation(e: Event) {
  const ev = e as OrientationEventWithCompass;
  let h: number | null = null;
  if (typeof ev.webkitCompassHeading === "number" && ev.webkitCompassHeading >= 0) h = ev.webkitCompassHeading;
  else if ((ev as any).absolute && typeof ev.alpha === "number") h = (360 - ev.alpha) % 360;   // Android/Chrome
  if (h == null) return;
  heading = heading == null ? h : smoothAngle(heading, h, 0.25);
  lastAt = Date.now();
}

/** Exponential smoothing on a circle (no jump at 359° -> 0°). */
export function smoothAngle(prev: number, next: number, k: number): number {
  const d = ((next - prev + 540) % 360) - 180;
  return (prev + d * k + 360) % 360;
}

/** Must be called from a tap (iOS permission prompt). */
export async function startCompass(): Promise<CompassStatus> {
  if (status === "on") return status;
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") {
    status = "unavailable";
    emit();
    return status;
  }
  status = "asking";
  emit();
  try {
    const req = (DeviceOrientationEvent as any).requestPermission;
    if (typeof req === "function") {
      const r = await req.call(DeviceOrientationEvent);
      if (r !== "granted") {
        status = "denied";
        emit();
        return status;
      }
    }
    window.addEventListener("deviceorientation", onOrientation, true);
    window.addEventListener("deviceorientationabsolute" as any, onOrientation, true);
    status = "on";
  } catch {
    status = "denied";
  }
  emit();
  return status;
}

export function stopCompass() {
  window.removeEventListener("deviceorientation", onOrientation, true);
  window.removeEventListener("deviceorientationabsolute" as any, onOrientation, true);
  status = "off";
  heading = null;
  emit();
}

/** Heading, or null if off / no reading in the last 3 s. Polls at 4 Hz while on. */
export function useHeading(): { status: CompassStatus; heading: number | null } {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    const t = window.setInterval(l, 250);
    return () => {
      listeners.delete(l);
      window.clearInterval(t);
    };
  }, []);
  const fresh = status === "on" && heading != null && Date.now() - lastAt < 3000;
  return { status, heading: fresh ? heading : null };
}
