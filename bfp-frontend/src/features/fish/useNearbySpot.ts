// src/features/fish/useNearbySpot.ts
//
// The saved spot Fish mode is pointing out, if any (rules: lib/nearby-spot.ts). One buzz per
// approach. Silent while guiding, paused, in a preview, with weak GPS, or switched off in Tools.

import { useEffect, useRef, useState } from "react";
import { distanceM } from "@/lib/geo";
import { useFishLayers } from "@/lib/fish-layers";
import { setMapTools } from "@/lib/map-tools";
import { FISH_HERE_YD, nextNearby, NOBODY, spotReason, type NearbyState } from "@/lib/nearby-spot";
import { useSession } from "@/lib/session/useSession";
import { CATEGORIES, useWaypoints } from "@/lib/waypoints";
import type { CatchEntry } from "@/components/CatchLog";

const YD = 1.09361;
export type Nearby = { id: string; name: string; yd: number; reason: string };

export function useNearbySpot(weakGps: boolean, catches: CatchEntry[]): Nearby | null {
  const s = useSession();
  const { waypoints, target } = useWaypoints();
  const { nearby: wanted } = useFishLayers();
  const [st, setSt] = useState<NearbyState>(NOBODY);
  const ref = useRef<NearbyState>(NOBODY);
  const known = useRef<Set<string> | null>(null);   // spots that existed at the last look: anything else was just saved
  const fix = s.lastFix;

  useEffect(() => { ref.current = NOBODY; known.current = null; setSt(NOBODY); }, [s.id]);
  useEffect(() => {
    if (!fix) return;
    const off = !wanted || s.preview || s.status !== "active" || s.recoverable || weakGps;
    const spots = off ? [] : waypoints.map((w) => ({ id: w.id, yd: distanceM(fix, w) * YD, fresh: !!known.current && !known.current.has(w.id) }));
    known.current = new Set(waypoints.map((w) => w.id));
    const next = nextNearby(ref.current, spots, off ? "off" : target ? "guiding" : null, fix.ts ?? Date.now());
    ref.current = { id: next.id, seen: next.seen, away: next.away };
    setSt((p) => (p.id === next.id ? p : ref.current));
    if (next.announce) void import("@capacitor/haptics").then((h) => h.Haptics.notification({ type: h.NotificationType.Success })).catch(() => {});
  }, [fix?.lat, fix?.lng, fix?.ts, waypoints, target?.id, weakGps, wanted, s.status, s.preview, s.recoverable]);

  const w = st.id ? waypoints.find((x) => x.id === st.id) ?? null : null;
  useEffect(() => { setMapTools({ nearbyId: w?.id ?? null }); return () => setMapTools({ nearbyId: null }); }, [w?.id]);
  if (!w || !fix) return null;
  const fish = catches.filter((c) => c.catchLat != null && c.catchLng != null
    && distanceM({ lat: c.catchLat, lng: c.catchLng }, w) * YD <= FISH_HERE_YD).length;
  const kind = CATEGORIES.find((c) => c.id === w.category)?.label;
  return { id: w.id, name: w.name, yd: Math.round(distanceM(fix, w) * YD),
    reason: spotReason(w.note, fish, w.tags[0] ? w.tags[0][0].toUpperCase() + w.tags[0].slice(1) : kind && kind !== "Other" ? kind : "Saved spot") };
}
