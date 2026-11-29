// src/components/depth/DepthPanel.tsx
//
// Depth on the Members map, for lakes with a survey depth map (src/lib/depth-maps.ts).
//
//  - A "Depth" button appears when a depth-mapped lake is in view.
//  - On: depth shading + 5 ft contours on the map, and a glance card:
//      Tap   - depth where you tap
//      Follow - depth under you (GPS), with the range within GPS error
//  - "Log check": type what your sonar reads here; saved (or queued offline)
//    with our estimate, so we can measure accuracy on the water.
//
// While depth mode is on, map taps belong to this panel (Members' tap handler
// checks isDepthTapActive() and steps aside).

import { useCallback, useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import { isNativePlatform } from "@/lib/platform";
import { Geolocation } from "@capacitor/geolocation";
import {
  DepthLake, DepthModel, DepthReading, LakeLevel, depthColor, fetchDepthLakes, fetchLakeLevel,
  lakeInView, loadBottom, pendingDepthChecks, saveDepthCheck,
} from "@/lib/depth-maps";

const SRC_IMG = "depth-shade";
const SRC_LINES = "depth-lines";
const MIN_ZOOM = 11;
const LEVEL_REFRESH_MS = 15 * 60 * 1000;
const ON_LAKE_M = 30; // Follow me needs you on the water or this close to it (bank, dock)
// Sit above Members' bottom toolbar (.members-navigation-container: ~80px tall,
// 10px above the safe area on iOS, 30px on web).
const ABOVE_DOCK = isNativePlatform() ? 102 : 122;

let tapActive = false;
/** True while depth mode owns map taps. */
export function isDepthTapActive(): boolean {
  return tapActive;
}

function firstSymbolLayer(map: mapboxgl.Map): string | undefined {
  return map.getStyle()?.layers?.find((l) => l.type === "symbol")?.id;
}

function removeLayers(map: mapboxgl.Map) {
  try {
    for (const id of [`${SRC_LINES}-major`, `${SRC_LINES}-minor`, SRC_IMG]) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_LINES, SRC_IMG]) if (map.getSource(id)) map.removeSource(id);
  } catch {
    /* style reloading */
  }
}

function drawLayers(map: mapboxgl.Map, model: DepthModel) {
  const url = model.renderImage();
  const coords = model.lake.corners as [[number, number], [number, number], [number, number], [number, number]];
  const lines = model.contours(5);
  try {
    const img = map.getSource(SRC_IMG) as mapboxgl.ImageSource | undefined;
    if (img) {
      img.updateImage({ url, coordinates: coords });
      (map.getSource(SRC_LINES) as mapboxgl.GeoJSONSource).setData(lines);
      return;
    }
    const before = firstSymbolLayer(map);
    map.addSource(SRC_IMG, { type: "image", url, coordinates: coords });
    map.addLayer({ id: SRC_IMG, type: "raster", source: SRC_IMG,
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0 } }, before);
    map.addSource(SRC_LINES, { type: "geojson", data: lines });
    map.addLayer({ id: `${SRC_LINES}-minor`, type: "line", source: SRC_LINES, filter: ["!", ["get", "major"]],
      paint: { "line-color": "rgba(255,255,255,0.55)", "line-width": 0.6 } }, before);
    map.addLayer({ id: `${SRC_LINES}-major`, type: "line", source: SRC_LINES, filter: ["get", "major"],
      paint: { "line-color": "rgba(255,255,255,0.85)", "line-width": 1.5 } }, before);
  } catch {
    /* style not ready: style.load re-draws */
  }
}

function fmtTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

type Props = { map: mapboxgl.Map | null; mapReady: boolean; email?: string | null };

export default function DepthPanel({ map, mapReady, email }: Props) {
  const [lakes, setLakes] = useState<DepthLake[]>([]);
  const [visibleLake, setVisibleLake] = useState<DepthLake | null>(null);
  const [on, setOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [level, setLevel] = useState<LakeLevel | null>(null);
  const [mode, setMode] = useState<"tap" | "follow">("tap");
  const [point, setPoint] = useState<{ lng: number; lat: number; acc: number | null } | null>(null);
  const [reading, setReading] = useState<DepthReading | null | undefined>(undefined);
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkValue, setCheckValue] = useState("");
  const [toast, setToast] = useState("");
  const modelRef = useRef<DepthModel | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const watchRef = useRef<string | null>(null);

  // Which depth lake (if any) is in view.
  useEffect(() => {
    void fetchDepthLakes().then(setLakes);
  }, []);
  useEffect(() => {
    if (!map || !mapReady || !lakes.length) return;
    const update = () => {
      const b = map.getBounds();
      if (!b) return;
      const lake = map.getZoom() >= MIN_ZOOM || tapActive // once on, only leaving the lake turns it off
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

  // Turn on: load grid + level, draw. Turn off: clean up everything.
  useEffect(() => {
    tapActive = on;
    if (!map || !on || !visibleLake) return;
    let cancelled = false;
    const lake = visibleLake;
    setLoading(true);
    setFailed(false);
    (async () => {
      const [bed, lv] = await Promise.all([loadBottom(lake), fetchLakeLevel(lake)]);
      if (cancelled) return;
      setLoading(false);
      if (!bed) {
        setFailed(true);
        return;
      }
      setLevel(lv);
      modelRef.current = new DepthModel(lake, bed, lv.level_ft);
      drawLayers(map, modelRef.current);
    })();
    const redraw = () => modelRef.current && drawLayers(map, modelRef.current);
    map.on("style.load", redraw);
    const timer = window.setInterval(async () => {
      const lv = await fetchLakeLevel(lake);
      const m = modelRef.current;
      if (cancelled || !m) return;
      setLevel(lv);
      if (Math.abs(lv.level_ft - m.levelFt) >= 0.05) {
        m.levelFt = lv.level_ft;
        drawLayers(map, m);
      }
    }, LEVEL_REFRESH_MS);
    return () => {
      cancelled = true;
      tapActive = false;
      window.clearInterval(timer);
      map.off("style.load", redraw);
      removeLayers(map);
      modelRef.current = null;
    };
  }, [map, on, visibleLake]);

  // Leaving the lake turns depth mode off.
  useEffect(() => {
    if (!visibleLake && on) setOn(false);
  }, [visibleLake, on]);

  // Reading for the current point.
  useEffect(() => {
    const m = modelRef.current;
    if (!point || !m) {
      setReading(undefined);
      return;
    }
    const radius = point.acc ? Math.min(25, Math.max(5, point.acc)) : 5;
    setReading(m.depthAt(point.lng, point.lat, radius));
    if (!markerRef.current && map) {
      const el = document.createElement("div");
      el.style.cssText = "width:16px;height:16px;border-radius:50%;background:#4fb3ff;border:3px solid #fff;box-shadow:0 0 0 4px rgba(79,179,255,.3)";
      markerRef.current = new mapboxgl.Marker({ element: el });
    }
    if (map && markerRef.current) markerRef.current.setLngLat([point.lng, point.lat]).addTo(map);
  }, [point, level, map, loading]);

  // Tap mode: map taps set the point.
  useEffect(() => {
    if (!map || !on || mode !== "tap") return;
    const onTap = (e: mapboxgl.MapMouseEvent) => setPoint({ lng: e.lngLat.lng, lat: e.lngLat.lat, acc: null });
    map.on("click", onTap);
    return () => {
      map.off("click", onTap);
    };
  }, [map, on, mode]);

  // Follow mode: GPS sets the point, but only on (or right beside) this lake.
  // Off the lake it never starts (and pauses if the angler leaves), instead of
  // panning the map to wherever the phone happens to be.
  useEffect(() => {
    if (!on || mode !== "follow") return;
    let stopped = false;
    let started = false;
    let offLake = 0;
    const lakeName = visibleLake?.name || "the lake";
    const stop = (msg: string) => {
      stopped = true;
      setToast(msg);
      setMode("tap");
      setPoint(null);
    };
    void (async () => {
      try {
        const id = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 2000 },
          (pos) => {
            const m = modelRef.current;
            if (stopped || !pos || !m) return;
            const acc = pos.coords.accuracy ?? null;
            if (acc != null && acc > 100) return; // too rough to place on the water: wait
            const p = { lng: pos.coords.longitude, lat: pos.coords.latitude, acc };
            const near = m.depthAt(p.lng, p.lat, ON_LAKE_M);
            const onLake = !!near && near.highFt > 0; // within ON_LAKE_M of water at today's level
            if (!onLake) {
              if (!started) return stop(`Follow me works on ${lakeName}. You're not there right now.`);
              if (++offLake >= 3) return stop(`You've left ${lakeName}. Follow me paused.`);
              return;
            }
            started = true;
            offLake = 0;
            setPoint(p);
            if (map && !map.getBounds()?.contains([p.lng, p.lat])) map.easeTo({ center: [p.lng, p.lat], duration: 600 });
          },
        );
        if (stopped) void Geolocation.clearWatch({ id });
        else watchRef.current = id;
      } catch {
        setToast("Location unavailable");
        setMode("tap");
      }
    })();
    return () => {
      stopped = true;
      if (watchRef.current) void Geolocation.clearWatch({ id: watchRef.current });
      watchRef.current = null;
    };
  }, [on, mode, map, visibleLake]);

  const close = useCallback(() => {
    setOn(false);
    setPoint(null);
    setCheckOpen(false);
    setMode("tap");
    markerRef.current?.remove();
    markerRef.current = null;
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 2500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const submitCheck = async () => {
    const observed = parseFloat(checkValue);
    const m = modelRef.current;
    if (!point || !m || !Number.isFinite(observed) || observed < 0) return;
    const sent = await saveDepthCheck({
      lake_id: m.lake.id,
      lat: point.lat,
      lng: point.lng,
      gps_accuracy_m: point.acc,
      estimate_ft: reading ? Math.round(reading.depthFt * 10) / 10 : null,
      range_low_ft: reading ? Math.round(reading.lowFt * 10) / 10 : null,
      range_high_ft: reading ? Math.round(reading.highFt * 10) / 10 : null,
      level_ft: m.levelFt,
      observed_ft: observed,
      client_time: new Date().toISOString(),
      email: email || undefined,
    });
    setCheckOpen(false);
    setCheckValue("");
    setToast(sent ? "Check saved" : `Saved offline (${pendingDepthChecks()} to send)`);
  };

  if (!visibleLake) return null;

  if (!on) {
    return (
      <button onClick={() => setOn(true)} style={styles.toggle} aria-label="Show depth">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M3 7c3 0 3-2 6-2s3 2 6 2 3-2 6-2" /><path d="M3 12c3 0 3-2 6-2s3 2 6 2 3-2 6-2" /><path d="M12 15v6m-3-3 3 3 3-3" />
        </svg>
        Depth
      </button>
    );
  }

  const lvlLine = level
    ? level.source === "usgs_gauge"
      ? `Lake ${level.level_ft.toFixed(1)} ft · USGS gauge ${fmtTime(level.observed_at)}${level.stale ? " (last known)" : ""}`
      : `Lake level unknown · using survey level ${level.level_ft.toFixed(1)} ft`
    : "";

  let big = "--", unit = "", sub = mode === "follow" ? "Waiting for GPS…" : "Tap the water for depth";
  if (loading) sub = "Loading depth map…";
  else if (failed) sub = "Depth map unavailable offline. Open it once with reception.";
  else if (point && reading === null) sub = "No survey data here";
  else if (point && reading) {
    if (reading.depthFt <= 0) {
      big = "Dry";
      sub = `Exposed at today's lake level`;
    } else {
      big = String(Math.round(reading.depthFt));
      unit = "ft";
      sub = `${Math.round(reading.lowFt)}–${Math.round(reading.highFt)} ft within ${Math.round(reading.radiusM)} m` +
        (reading.dropOff ? " · drop-off" : "");
    }
  }

  return (
    <>
      {toast && <div style={styles.toast}>{toast}</div>}
      <div style={styles.card}>
        <div style={styles.head}>
          <div style={{ minWidth: 0 }}>
            <div style={styles.title}>{visibleLake.name} · depth</div>
            <div style={styles.muted}>{lvlLine}</div>
          </div>
          <button onClick={close} style={styles.close} aria-label="Close depth">×</button>
        </div>

        <div style={styles.depthRow}>
          <span style={styles.big}>{big}</span>
          <span style={styles.unit}>{unit}</span>
        </div>
        <div style={{ ...styles.muted, fontSize: 13, color: reading?.dropOff ? "#fbbf24" : styles.muted.color }}>{sub}</div>

        {checkOpen ? (
          <div style={styles.row}>
            <input
              autoFocus inputMode="decimal" placeholder="Sonar reads (ft)" value={checkValue}
              onChange={(e) => setCheckValue(e.target.value)} style={styles.input}
            />
            <button onClick={submitCheck} style={styles.primary} disabled={!checkValue}>Save</button>
            <button onClick={() => setCheckOpen(false)} style={styles.chip}>Cancel</button>
          </div>
        ) : (
          <div style={styles.row}>
            <button onClick={() => setMode("tap")} style={{ ...styles.chip, ...(mode === "tap" ? styles.chipOn : {}) }}>Tap</button>
            <button onClick={() => setMode("follow")} style={{ ...styles.chip, ...(mode === "follow" ? styles.chipOn : {}) }}>Follow me</button>
            <div style={{ flex: 1 }} />
            <button onClick={() => setCheckOpen(true)} style={styles.chip} disabled={!point || !reading}>Log check</button>
          </div>
        )}

        <div style={styles.legend}>
          {Array.from({ length: 20 }, (_, i) => (
            <span key={i} style={{ flex: 1, background: `rgb(${depthColor((i * 50) / 19).join(",")})` }} />
          ))}
        </div>
        <div style={styles.ticks}><span>0</span><span>10</span><span>20</span><span>30</span><span>40</span><span>50+ ft</span></div>
        <div style={styles.src}>{visibleLake.survey} · estimate, not a substitute for sonar</div>
      </div>
    </>
  );
}

const styles: Record<string, React.CSSProperties> = {
  toggle: {
    position: "fixed", left: 14, top: "40%", transform: "translateY(-50%)", zIndex: 20,
    display: "flex", alignItems: "center", gap: 6, padding: "9px 12px", borderRadius: 999,
    background: "rgba(20,24,32,0.92)", color: "#eef2f7", border: "1px solid rgba(79,179,255,0.5)",
    fontSize: 14, fontWeight: 600, boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  },
  card: {
    position: "fixed", left: 12, right: 12, zIndex: 30, maxWidth: 460, margin: "0 auto",
    bottom: `calc(${ABOVE_DOCK}px + env(safe-area-inset-bottom))`, background: "rgba(20,24,32,0.96)",
    border: "1px solid rgba(255,255,255,0.08)", borderRadius: 20, padding: "14px 16px 12px",
    color: "#eef2f7", boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
  },
  head: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  title: { fontWeight: 700, fontSize: 15 },
  muted: { color: "#9aa6b8", fontSize: 12 },
  close: { background: "rgba(255,255,255,0.08)", color: "#eef2f7", border: "none", borderRadius: 999,
    width: 30, height: 30, fontSize: 20, lineHeight: "28px", flexShrink: 0 },
  depthRow: { display: "flex", alignItems: "baseline", gap: 8, marginTop: 4 },
  big: { fontSize: 52, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1.05 },
  unit: { fontSize: 20, color: "#9aa6b8", fontWeight: 600 },
  row: { display: "flex", alignItems: "center", gap: 8, marginTop: 12 },
  chip: { background: "#262d3a", color: "#eef2f7", border: "1px solid #2f3747", borderRadius: 999,
    padding: "7px 12px", fontSize: 13, fontWeight: 600 },
  chipOn: { borderColor: "#4fb3ff", color: "#4fb3ff" },
  primary: { background: "#4fb3ff", color: "#0b1220", border: "none", borderRadius: 999,
    padding: "8px 14px", fontSize: 13, fontWeight: 700 },
  input: { flex: 1, minWidth: 0, background: "#0f141c", color: "#eef2f7", border: "1px solid #2f3747",
    borderRadius: 10, padding: "8px 10px", fontSize: 16 },
  legend: { display: "flex", height: 6, borderRadius: 3, overflow: "hidden", marginTop: 12 },
  ticks: { display: "flex", justifyContent: "space-between", fontSize: 10, color: "#9aa6b8", marginTop: 3 },
  src: { fontSize: 10, color: "#7d889a", marginTop: 6 },
  toast: { position: "fixed", left: "50%", transform: "translateX(-50%)", zIndex: 40,
    bottom: `calc(${ABOVE_DOCK + 250}px + env(safe-area-inset-bottom))`, background: "rgba(20,24,32,0.95)", color: "#eef2f7",
    padding: "8px 14px", borderRadius: 999, fontSize: 13, border: "1px solid rgba(255,255,255,0.1)" },
};
