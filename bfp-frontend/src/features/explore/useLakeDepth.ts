// src/features/explore/useLakeDepth.ts
//
// The depth layer on the Explore map (Kevin, Jan 1: depth shouldn't need a fake trip). For the
// selected water, when it has a chart: shading and contours at today's lake level. Tapping the
// water shows the depth at that point, beside a dot on the map (tap = depth, as in Fish mode).
// A chart lookup, not sonar: estimated cells on your own scans carry ~. On/off is remembered.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import { waterKey, type Water } from "@/lib/my-waters";
import {
  CONF, DepthModel, fetchDepthLakes, fetchLakeLevel, loadBottom, loadConfidence, surfaceFt, type DepthLake, type LakeLevel,
} from "@/lib/depth-maps";
import { chartForWater } from "@/lib/depth-chart-match";
import { drawDepthLayers, removeDepthLayers } from "@/components/depth/depth-layers";

const LS_ON = "bc_explore_depth";
const LEVEL_REFRESH_MS = 15 * 60 * 1000;
const readOn = () => { try { return localStorage.getItem(LS_ON) === "1"; } catch { return false; } };

/** Where today's depths come from, in one line. */
export function levelText(chart: DepthLake, lv: LakeLevel | null): string | null {
  if (!lv) return null;
  if (lv.source === "scan_day") return `Depths as of ${chart.scan_date || "your scan"}`;
  if (lv.source === "usgs_gauge") return `Lake level ${lv.level_ft.toFixed(1)} ft, USGS gauge${lv.stale ? " (last known)" : ""}`;
  return "Lake level from the survey day";
}

export function useLakeDepth(map: mapboxgl.Map | null, ready: boolean, water: Water | null) {
  const [charts, setCharts] = useState<DepthLake[] | null>(null);
  const [on, setOnState] = useState(readOn);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [level, setLevel] = useState<LakeLevel | null>(null);
  const model = useRef<DepthModel | null>(null);
  const marker = useRef<mapboxgl.Marker | null>(null);

  // An empty list means the list couldn't be loaded (there is always at least one public chart):
  // unknown, never "no chart". It's asked for again with the next water.
  const key = water ? waterKey(water) : null;
  const known = !!charts?.length;
  useEffect(() => { if (!known) void fetchDepthLakes().then(setCharts); }, [known, key]);
  const chart = useMemo(() => (water && charts ? chartForWater(charts, water) : null), [charts, water]);

  const setOn = useCallback((v: boolean) => {
    setOnState(v);
    try { localStorage.setItem(LS_ON, v ? "1" : "0"); } catch { /* */ }
  }, []);

  useEffect(() => {
    if (!map || !ready || !on || !chart) return;
    let live = true;
    setState("loading");
    const draw = () => { if (live && model.current) drawDepthLayers(map, model.current); };
    void (async () => {
      const [bed, lv, conf] = await Promise.all([loadBottom(chart), fetchLakeLevel(chart), loadConfidence(chart)]);
      if (!live) return;
      if (!bed) { setState("failed"); return; }
      model.current = new DepthModel(chart, bed, surfaceFt(lv), conf);
      setLevel(lv);
      setState("ready");
      draw();
    })();
    map.on("style.load", draw);
    const timer = window.setInterval(async () => {
      const lv = await fetchLakeLevel(chart);
      if (!live || !model.current) return;
      setLevel(lv);
      model.current.levelFt = surfaceFt(lv);
      draw();
    }, LEVEL_REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
      map.off("style.load", draw);
      removeDepthLayers(map);
      model.current = null;
      marker.current?.remove();
      marker.current = null;
      setLevel(null);
      setState("idle");
    };
  }, [map, ready, on, chart]);

  /** A tap on the map: true when it landed on the chart (and its depth is now shown). */
  const tap = useCallback((lng: number, lat: number): boolean => {
    const m = model.current;
    const r = m && map ? m.depthAt(lng, lat, 5) : null;
    marker.current?.remove();
    marker.current = null;
    if (!m || !map || !r) return false;
    const est = r.confidence === CONF.ESTIMATED ? "~" : "";
    const el = document.createElement("div");
    // Right half of the screen: the label goes to the left of the dot, clear of the zoom pill
    el.className = `c2-depthtap${map.project([lng, lat]).x > map.getContainer().clientWidth / 2 ? " is-left" : ""}`;
    el.setAttribute("role", "status");
    const text = document.createElement("span");
    const main = document.createElement("strong");
    main.textContent = r.depthFt <= 0 ? "Dry today" : `${est}${Math.round(r.depthFt)} ft`;
    text.append(main);
    if (r.depthFt > 0 && Math.round(r.highFt) > Math.round(r.lowFt)) {
      const near = document.createElement("small");
      near.textContent = `${Math.round(r.lowFt)}–${Math.round(r.highFt)} nearby`;
      text.append(near);
    }
    el.append(text);
    marker.current = new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat([lng, lat]).addTo(map);
    return true;
  }, [map]);

  return { chart, checked: charts != null, known, on, setOn, state, level, tap };
}
