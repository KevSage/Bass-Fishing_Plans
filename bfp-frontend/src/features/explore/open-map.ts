// src/features/explore/open-map.ts
// Open the full fishing map (/members) at a water; its header Back returns to Explore.
// The lake panel there is where plans are built and sessions start until those screens move.

import type { useNavigate } from "react-router-dom";
import { MAP_RETURN_KEY } from "@/lib/shell-nav";
import type { Water } from "@/lib/my-waters";

export function openMapAt(w: Water & { kind?: string }, navigate: ReturnType<typeof useNavigate>, state?: Record<string, unknown>) {
  try {
    sessionStorage.setItem(MAP_RETURN_KEY, "/explore");
  } catch {
    /* ignore */
  }
  const saved = w.kind !== "temporary" && (w.lake_type === "known" || w.lake_type === "custom");
  if (saved) {
    try {
      sessionStorage.setItem("aiq_active_lake_id", w.lake_id);   // the map restores this saved lake
    } catch {
      /* ignore */
    }
    navigate("/members", { state });
  } else if (w.lat != null && w.lng != null) {
    navigate(`/members?lat=${w.lat}&lng=${w.lng}&lake=${encodeURIComponent(w.name)}`, { state });
  } else {
    navigate("/members", { state });
  }
}
