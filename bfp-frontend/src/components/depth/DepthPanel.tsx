// src/components/depth/DepthPanel.tsx
//
// Depth on the map for PLANNING (no session): a "Depth" button appears when a
// depth-mapped lake is in view; on, it draws shading + 5 ft contours at today's
// lake level, and tapping the water shows a small depth label there.
// Live depth under you (Follow), depth checks and instruments live in Finder
// sessions (FinderOverlay); Members hides this panel while a session is shown.
//
// Depth band: a "Band" button under the Depth toggle opens DepthBandControl;
// the band (shared with Finder) highlights a bottom-depth range + its edge lines.
//
// While on, map taps belong to this panel (Members' tap handler checks
// isDepthTapActive() and steps aside).

import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import {
  DepthLake, DepthModel, LakeLevel, confidenceLabel, fetchDepthLakes, fetchLakeLevel, lakeInView, loadBottom,
  loadConfidence, surfaceFt,
} from "@/lib/depth-maps";
import { drawDepthLayers, removeDepthLayers } from "./depth-layers";
import DepthBandControl from "./DepthBandControl";
import { bandLabel, bandStatus, getDepthBand, useDepthBand } from "@/lib/depth-band";
import { ABOVE_DOCK } from "@/components/finder/FinderOverlay";
import { waypointAt } from "@/components/waypoints/waypoint-layers";

const MIN_ZOOM = 11;
const LEVEL_REFRESH_MS = 15 * 60 * 1000;

let tapActive = false;
/** True while depth mode owns map taps. */
export function isDepthTapActive(): boolean {
  return tapActive;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** "· in your 8–12 ft band" etc. for the tap label (empty when the band is off). */
function bandNote(depthFt: number): string {
  const b = getDepthBand();
  const s = bandStatus(depthFt, b);
  return !s ? "" : s === "in" ? `\nIn your ${bandLabel(b)} band` : `\n${s === "shallower" ? "Shallower" : "Deeper"} than your ${bandLabel(b)} band`;
}

type Props = { map: mapboxgl.Map | null; mapReady: boolean; email?: string | null };

export default function DepthPanel({ map, mapReady }: Props) {
  const [lakes, setLakes] = useState<DepthLake[]>([]);
  const [visibleLake, setVisibleLake] = useState<DepthLake | null>(null);
  const [on, setOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [level, setLevel] = useState<LakeLevel | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);   // card closed; the next tap reopens it
  const [bandOpen, setBandOpen] = useState(false);
  const band = useDepthBand();
  const modelRef = useRef<DepthModel | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);

  useEffect(() => {
    void fetchDepthLakes().then(setLakes);
  }, []);

  // Which depth-mapped lake (if any) is in view.
  useEffect(() => {
    if (!map || !mapReady || !lakes.length) return;
    const update = () => {
      const b = map.getBounds();
      if (!b) return;
      const lake = map.getZoom() >= MIN_ZOOM || tapActive
        ? lakeInView(lakes, { w: b.getWest(), s: b.getSouth(), e: b.getEast(), n: b.getNorth() })
        : null;
      setVisibleLake((prev) => (prev?.id === lake?.id ? prev : lake));
    };
    update();
    map.on("moveend", update);
    return () => {
      map.off("moveend", update);
    };
  }, [map, mapReady, lakes]);

  // On: load + draw. Off: clean up.
  useEffect(() => {
    tapActive = on;
    if (!map || !on || !visibleLake) return;
    let cancelled = false;
    const lake = visibleLake;
    setLoading(true);
    setFailed(false);
    void (async () => {
      const [bed, lv, conf] = await Promise.all([loadBottom(lake), fetchLakeLevel(lake), loadConfidence(lake)]);
      if (cancelled) return;
      setLoading(false);
      if (!bed) {
        setFailed(true);
        return;
      }
      setLevel(lv);
      modelRef.current = new DepthModel(lake, bed, surfaceFt(lv), conf);
      drawDepthLayers(map, modelRef.current, getDepthBand());
    })();
    const redraw = () => modelRef.current && drawDepthLayers(map, modelRef.current, getDepthBand());
    map.on("style.load", redraw);
    const timer = window.setInterval(async () => {
      const lv = await fetchLakeLevel(lake);
      const m = modelRef.current;
      if (cancelled || !m) return;
      setLevel(lv);
      if (Math.abs(surfaceFt(lv) - m.levelFt) >= 0.05) {
        m.levelFt = surfaceFt(lv);
        drawDepthLayers(map, m, getDepthBand());
      }
    }, LEVEL_REFRESH_MS);
    const onTap = (e: mapboxgl.MapMouseEvent) => {
      if (waypointAt(map, e.point)) return;   // WaypointsPanel owns taps on waypoints
      const m = modelRef.current;
      if (!m) return;
      const r = m.depthAt(e.lngLat.lng, e.lngLat.lat, 5);
      const personal = !!m.lake.personal;
      setLabel(!r ? (personal ? "Not charted yet. Scan here to add it." : "Outside the depth map")
        : r.depthFt <= 0 ? "Dry at today's lake level"
        : `${Math.round(r.depthFt)} ft · nearby ${Math.round(r.lowFt)}–${Math.round(r.highFt)} ft${r.highFt - r.lowFt > 6 ? " · transition" : ""}` +
          (personal && confidenceLabel(r.confidence) ? `\n${confidenceLabel(r.confidence)}` : "") +
          bandNote(r.depthFt));
      if (!markerRef.current) {
        const el = document.createElement("div");
        el.style.cssText = "width:14px;height:14px;border-radius:50%;background:#4fb3ff;border:3px solid #fff";
        markerRef.current = new mapboxgl.Marker({ element: el });
      }
      markerRef.current.setLngLat(e.lngLat).addTo(map);
      setHidden(false);
    };
    map.on("click", onTap);
    return () => {
      cancelled = true;
      tapActive = false;
      window.clearInterval(timer);
      map.off("style.load", redraw);
      map.off("click", onTap);
      removeDepthLayers(map);
      modelRef.current = null;
      markerRef.current?.remove();
      markerRef.current = null;
      setLabel(null);
      setHidden(false);
      setBandOpen(false);
    };
  }, [map, on, visibleLake]);

  // Band changed: redraw the shading and edge lines.
  useEffect(() => {
    if (map && on && modelRef.current) drawDepthLayers(map, modelRef.current, band);
  }, [map, on, band]);

  // Leaving the lake turns depth off.
  useEffect(() => {
    if (!visibleLake && on) setOn(false);
  }, [visibleLake, on]);

  if (!visibleLake) return null;

  const levelLine = level
    ? level.source === "scan_day"
      ? `Your chart · depths as of ${visibleLake.scan_date || "your scan"}`
      : level.source === "usgs_gauge"
      ? `Lake ${level.level_ft.toFixed(1)} ft · USGS ${fmtTime(level.observed_at)}${level.stale ? " (last known)" : ""}`
      : "Survey-day level (no gauge)"
    : "";

  return (
    <>
      <button onClick={() => setOn((v) => !v)} style={{ ...st.toggle, ...(on ? st.toggleOn : {}) }} aria-label="Depth map">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M3 7c3 0 3-2 6-2s3 2 6 2 3-2 6-2" /><path d="M3 12c3 0 3-2 6-2s3 2 6 2 3-2 6-2" /><path d="M12 15v6m-3-3 3 3 3-3" />
        </svg>
        Depth
      </button>
      {on && !loading && !failed && (
        <button onClick={() => setBandOpen((v) => !v)} style={{ ...st.bandBtn, ...(band.on ? st.bandBtnOn : {}) }} aria-label="Depth band">
          <span style={st.bandSwatch} />
          {band.on ? bandLabel(band) : "Band"}
        </button>
      )}
      {on && bandOpen && (
        <DepthBandControl bottom={ABOVE_DOCK} personal={!!visibleLake.personal} onClose={() => setBandOpen(false)} />
      )}
      {on && !hidden && !bandOpen && (
        <div style={st.label}>
          <button
            onClick={() => { setHidden(true); markerRef.current?.remove(); }}
            style={st.close} aria-label="Close depth label"
          >×</button>
          <div style={{ fontWeight: 700, whiteSpace: "pre-line" }}>
            {loading ? "Loading depth map…" : failed ? "Depth map unavailable offline" : label || "Tap the water for depth"}
          </div>
          {levelLine && !failed && <div style={st.sub}>{levelLine}</div>}
        </div>
      )}
    </>
  );
}

const st: Record<string, React.CSSProperties> = {
  toggle: {
    position: "fixed", left: 14, top: "40%", transform: "translateY(-50%)", zIndex: 20,
    display: "flex", alignItems: "center", gap: 6, padding: "9px 12px", borderRadius: 999,
    background: "rgba(20,24,32,0.92)", color: "#eef2f7", border: "1px solid rgba(79,179,255,0.5)",
    fontSize: 14, fontWeight: 600, boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  },
  bandBtn: {
    position: "fixed", left: 14, top: "calc(40% + 26px)", zIndex: 20,
    display: "flex", alignItems: "center", gap: 7, padding: "7px 12px", borderRadius: 999,
    background: "rgba(20,24,32,0.92)", color: "#eef2f7", border: "1px solid rgba(255,176,32,0.5)",
    fontSize: 13, fontWeight: 700, fontVariantNumeric: "tabular-nums", boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  },
  bandBtnOn: { background: "rgba(255,176,32,0.92)", color: "#1a1204", border: "1px solid #ffb020" },
  bandSwatch: { width: 12, height: 8, borderRadius: 2, background: "linear-gradient(#ffd166 0 30%, #ffb020 30% 70%, #ff7a1a 70%)" },
  toggleOn: { background: "rgba(79,179,255,0.9)", color: "#06121f", border: "1px solid #4fb3ff" },
  label: {
    position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: ABOVE_DOCK, zIndex: 20,
    background: "rgba(16,20,28,0.94)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14,
    padding: "8px 34px 8px 14px", fontSize: 13.5, textAlign: "center", maxWidth: "86vw", boxShadow: "0 6px 18px rgba(0,0,0,0.4)",
  },
  close: {
    position: "absolute", top: 4, right: 6, width: 26, height: 26, borderRadius: 13, border: "none",
    background: "transparent", color: "rgba(255,255,255,0.6)", fontSize: 20, lineHeight: "24px", padding: 0,
  },
  sub: { fontSize: 11, color: "rgba(255,255,255,0.55)", marginTop: 2 },
};
