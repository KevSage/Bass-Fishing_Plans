// src/components/waypoints/useLiveFix.ts
//
// Where am I, for Cast Guide. During a recording Finder session the session's
// fixes are used (one GPS owner, keeps recording while locked). Otherwise, only
// while `active`, a foreground GPS watch runs. No network needed. A test
// position (lib/sim-position) overrides both. In a preview (fishing a lake from elsewhere) the
// preview spot on that lake is the position: phone GPS would measure from home (Kevin, Dec 30:
// Cast Guide said 28 miles to a Parkers Lake waypoint).

import { useEffect, useState } from "react";
import { Geolocation } from "@capacitor/geolocation";
import { useSession } from "@/lib/session/useSession";
import { useSimPosition } from "@/lib/sim-position";

export type LiveFix = { lat: number; lng: number; acc: number | null; ts: number; simulated?: boolean; preview?: boolean };

export const STALE_MS = 15_000;

export function useLiveFix(active: boolean): { fix: LiveFix | null; ageMs: number | null; denied: boolean } {
  const s = useSession();
  const sim = useSimPosition();
  const sessionFix = s.status === "active" && !s.preview && s.lastFix ? s.lastFix : null;
  const previewFix = s.status === "active" && s.preview && s.lastFix ? s.lastFix : null;
  const [own, setOwn] = useState<LiveFix | null>(null);
  const [denied, setDenied] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!active || sessionFix || previewFix) return;
    let id: string | null = null;
    let cancelled = false;
    void Geolocation.watchPosition({ enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }, (pos, err) => {
      if (cancelled) return;
      if (err || !pos) {
        if (String((err as any)?.message || err || "").toLowerCase().includes("denied")) setDenied(true);
        return;
      }
      setDenied(false);
      setOwn({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy ?? null, ts: pos.timestamp || Date.now() });
    }).then((wid) => {
      if (cancelled) void Geolocation.clearWatch({ id: wid });
      else id = wid;
    }).catch(() => setDenied(true));
    return () => {
      cancelled = true;
      if (id) void Geolocation.clearWatch({ id });
    };
  }, [active, !!sessionFix, !!previewFix]);

  // Re-render every second so "last fix 20 s ago" stays honest.
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);

  // A test position from "Set my position" wins over GPS (always fresh, ±3 m).
  const fix: LiveFix | null = sim
    ? { lat: sim.lat, lng: sim.lng, acc: 3, ts: now, simulated: true }
    : previewFix
      ? { lat: previewFix.lat, lng: previewFix.lng, acc: 3, ts: now, simulated: true, preview: true }
    : sessionFix
      ? { lat: sessionFix.lat, lng: sessionFix.lng, acc: sessionFix.acc, ts: sessionFix.ts }
      : own;
  return { fix, ageMs: fix ? Math.max(0, now - fix.ts) : null, denied };
}
