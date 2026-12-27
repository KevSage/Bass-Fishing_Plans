// src/lib/depth-profile.ts
//
// Depth chart lookups for Cast Guide: the bottom depth at the target and the
// bottom profile along the cast (boat -> target). Uses the same charts as the
// depth map and Finder (survey or the user's own), cached on the phone, so it
// works offline once the chart has been opened. No chart -> nothing shown.

import { useEffect, useState } from "react";
import {
  DepthModel, fetchDepthLakes, fetchLakeLevel, lakeInView, loadBottom, loadConfidence, surfaceFt,
} from "./depth-maps";
import { getSessionDepthModel } from "./session/session-service";
import { distanceM, metersToYards, type LatLng } from "./geo";

export type ProfilePoint = { yd: number; depthFt: number | null };

type DepthLookup = Pick<DepthModel, "depthAt">;

/** Bottom depth every few yards from `from` to `to` (null = dry / off the chart). */
export function profileAlong(model: DepthLookup, from: LatLng, to: LatLng, samples = 48): ProfilePoint[] {
  const totalYd = metersToYards(distanceM(from, to));
  const out: ProfilePoint[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const lat = from.lat + (to.lat - from.lat) * t;
    const lng = from.lng + (to.lng - from.lng) * t;
    const r = model.depthAt(lng, lat, 1);
    out.push({ yd: totalYd * t, depthFt: r && Number.isFinite(r.depthFt) ? Math.max(0, r.depthFt) : null });
  }
  return out;
}

/** Bottom depth at a target: what you entered on the waypoint, else the chart. */
export function targetDepth(w: LatLng & { depth_ft: number | null }, chart: DepthLookup | null): { ft: number; from: "you" | "chart" } | null {
  if (w.depth_ft != null) return { ft: w.depth_ft, from: "you" };
  const r = chart?.depthAt(w.lng, w.lat, 3);
  return r && Number.isFinite(r.depthFt) ? { ft: Math.max(0, r.depthFt), from: "chart" } : null;
}

const cache = new Map<string, Promise<DepthModel | null>>();

function contains(m: DepthModel, p: LatLng) {
  const [w, s, e, n] = m.lake.bbox;
  return p.lng >= w && p.lng <= e && p.lat >= s && p.lat <= n;
}

/** The depth chart that covers `p`, or null. Prefers the running Finder session's model. */
export async function chartAt(p: LatLng): Promise<DepthModel | null> {
  const live = getSessionDepthModel();
  if (live && contains(live, p)) return live;
  const lakes = await fetchDepthLakes();
  const d = 0.0005;
  const lake = lakeInView(lakes, { w: p.lng - d, s: p.lat - d, e: p.lng + d, n: p.lat + d });
  if (!lake) return null;
  let m = cache.get(lake.id);
  if (!m) {
    m = (async () => {
      const [bed, level, conf] = await Promise.all([loadBottom(lake), fetchLakeLevel(lake), loadConfidence(lake)]);
      return bed ? new DepthModel(lake, bed, surfaceFt(level), conf) : null;
    })().catch(() => null);
    cache.set(lake.id, m);
    void m.then((v) => {
      if (!v) cache.delete(lake.id);   // retry later (offline, not cached yet)
    });
  }
  return m;
}

/** Hook: the chart covering the target (re-looked-up when the target moves). */
export function useChartAt(p: LatLng | null): DepthModel | null {
  const [model, setModel] = useState<DepthModel | null>(null);
  const key = p ? `${p.lat.toFixed(5)},${p.lng.toFixed(5)}` : "";
  useEffect(() => {
    if (!p) {
      setModel(null);
      return;
    }
    let alive = true;
    void chartAt(p).then((m) => {
      if (alive) setModel(m);
    }).catch(() => {
      if (alive) setModel(null);
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return model;
}
