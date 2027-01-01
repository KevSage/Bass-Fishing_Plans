// src/components/finder/FinderOverlay.tsx
//
// Finder mode on the existing map (spec v2 §2.3). Renders while a session is
// running, awaiting resume, or showing its end summary. One map, one session;
// switching display modes never touches GPS, the timer or the trace.
//
//   Instruments  big depth, nearby range, mapped-bottom trace, 4 tiles (map covered)
//   Hybrid       map follows you + compact instrument panel (default)
//   Map          map-first, one collapsed depth line
//
// Layering: everything here sits below the toolbar (z-index 1000) and the
// weather/catch modals; no new stacking contexts on shared containers.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import mapboxgl from "mapbox-gl";
import { bestFive, sizeText } from "@/lib/bag";
import { addLit } from "@/lib/map-lit";
import { useLocation, useNavigate } from "react-router-dom";
import { isNativePlatform } from "@/lib/platform";
import { currentWind } from "@/lib/live-weather";
import {
  dismissEndedSession, dismissLeftLake, dismissNamePrompt, endSession, getSessionDepthModel, getSessionState, pauseSession, startSession,
  resumeRecovered, resumeSession, sessionDurations, setPreviewPoint, setSessionIdentity, setSessionKeepAwake,
  type Reading, type SessionState, type TracePoint,
} from "@/lib/session/session-service";
import { sessionVisible, useSession } from "@/lib/session/useSession";
import { drawDepthLayers, removeDepthLayers } from "@/components/depth/depth-layers";
import { CONF, pendingDepthChecks, saveDepthCheck } from "@/lib/depth-maps";
import DepthBandControl from "@/components/depth/DepthBandControl";
import { bandLabel, bandStatus, getDepthBand, useDepthBand, type DepthBand } from "@/lib/depth-band";
import { waypointAt } from "@/components/waypoints/waypoint-layers";
import { setMapTools, useMapTools } from "@/lib/map-tools";
import { useFishLayers } from "@/lib/fish-layers";
import { FishTop, type FishStatus } from "@/features/fish/FishTop";
import { FishDrawer } from "@/features/fish/FishDrawer";
import { CastRow, NearbyRow, NowBody, NoChartCast, NowHead, type NowDepth, type NowState, type Reading as NowReading } from "@/features/fish/FishNow";
import { BandSheet, CheckSheet, EndTrip, FishSheetFrame, TripSaved, TripSheet, type TripTotals } from "@/features/fish/FishSheets";
import { centreOffset, fitLake, locateMe, NO_PADDING } from "@/features/fish/fish-map";
import { useNearbySpot } from "@/features/fish/useNearbySpot";
import { routeMapUrl } from "@/lib/static-map";
import { resetFishUi, setFishSheet, useFishUi } from "@/features/fish/fish-ui";
import { useWaypoints } from "@/lib/waypoints";
import type { CatchEntry } from "@/components/CatchLog";

type Mode = "instruments" | "hybrid" | "map";
const LS_MODE = "bc_finder_mode";
const LS_AWAKE = "bc_finder_keep_awake";
const LS_NAMING = "bc_finder_naming";
const LS_PREVIEW_HINT = "bc_preview_hint_done";   // the preview hint shows until the first hold, once
const HOLD_MS = 500;                              // press-and-hold on the map to stand there (preview)
const HOLD_SLOP_PX = 10;
const TAP_MS = 12_000;                            // a tapped depth stays long enough to compare, then clears
const TRAIL_SRC = "session-trail";
const STALE_FIX_MS = 15 * 1000;

// Bottom toolbar (.members-navigation-container) is ~80px tall; see members.css.
export const DOCK_BOTTOM = isNativePlatform() ? "max(6px, calc(env(safe-area-inset-bottom, 0px) - 4px))" : "calc(env(safe-area-inset-bottom, 0px) + 30px)";
export const ABOVE_DOCK = `calc(${DOCK_BOTTOM} + 88px)`;
export const BELOW_HEADER = "calc(env(safe-area-inset-top, 0px) + 66px)";

function lsGet(k: string, d: string) {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
}
function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* optional */
  }
}

function fmtDuration(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
function fmtLong(s: number) {
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m} min`;
}
const inHg = (mb: number) => (mb * 0.02953).toFixed(2);
const trendArrow = (t: string | null | undefined) => (!t ? "" : /fall/i.test(t) ? "↓" : /ris/i.test(t) ? "↑" : "→");

// ---------------------------------------------------------------- depth copy
const CONF_SUFFIX: Record<number, string> = { 3: " · measured", 2: " · within 8 m of your scan", 1: " · estimated ±3–4 ft" };

function depthCopy(r: Reading, stale: boolean, personal = false): { big: string; unit: string; line: string; tone: "ok" | "warn" | "muted" } {
  const base = depthCopyBase(r, stale, personal);
  if (personal && r.confidence != null && (r.state === "valid" || r.state === "gps_weak")) {
    return { ...base, line: base.line + (CONF_SUFFIX[r.confidence] || ""), tone: r.confidence === 1 ? "warn" : base.tone };
  }
  return base;
}

function depthCopyBase(r: Reading, stale: boolean, personal: boolean): { big: string; unit: string; line: string; tone: "ok" | "warn" | "muted" } {
  if (stale && (r.state === "valid" || r.state === "gps_weak")) {
    return { big: r.depthFt != null ? String(Math.round(r.depthFt)) : "--", unit: "ft", line: "No recent GPS fix · last reading", tone: "muted" };
  }
  switch (r.state) {
    case "valid":
      return {
        big: String(Math.round(r.depthFt!)), unit: "ft",
        line: `Nearby depth range ${Math.round(r.lowFt!)}–${Math.round(r.highFt!)} ft` + (r.transition ? " · depth transition" : ""),
        tone: r.transition ? "warn" : "ok",
      };
    case "gps_weak":
      return {
        big: String(Math.round(r.depthFt!)), unit: "ft",
        line: `GPS weak (±${Math.round(r.radiusM || 0)} m) · range ${Math.round(r.lowFt!)}–${Math.round(r.highFt!)} ft`, tone: "warn",
      };
    case "gps_suppressed": return { big: "--", unit: "", line: "Waiting for better GPS", tone: "muted" };
    case "dry": return { big: "Dry", unit: "", line: "Exposed at today's lake level", tone: "muted" };
    case "no_data": return { big: "--", unit: "", line: personal ? "Not charted yet · scan here to add it" : "Outside the depth map", tone: "muted" };
    case "unmapped": return { big: "--", unit: "", line: "No depth chart for this lake yet", tone: "muted" };
    default: return { big: "…", unit: "", line: "Loading depth map", tone: "muted" };
  }
}

/** Where the bottom under you sits relative to the depth band (null when off or no valid reading). */
function bandReadout(r: Reading, stale: boolean, band: DepthBand): string | null {
  if (stale || (r.state !== "valid" && r.state !== "gps_weak")) return null;
  const pos = bandStatus(r.depthFt, band);
  if (!pos) return null;
  return pos === "in" ? `Over your ${bandLabel(band)} band`
    : pos === "shallower" ? `Band is deeper (${bandLabel(band)})` : `Band is shallower (${bandLabel(band)})`;
}

function levelNote(s: SessionState): string | null {
  if (!s.depthLake || !s.level) return null;
  if (s.level.source === "scan_day") return `Your chart · depths as of ${s.depthLake.scan_date || "your scan"} (no level gauge)`;
  if (s.level.source === "survey") return "Lake level unknown · using survey-day level";
  const age = s.level.observed_at ? Date.now() - new Date(s.level.observed_at).getTime() : 0;
  if (s.level.stale || age > 24 * 3600 * 1000) return `Lake level from ${new Date(s.level.observed_at || 0).toLocaleDateString([], { month: "short", day: "numeric" })} (last known)`;
  return null;
}

// ---------------------------------------------------------------- trace
function Trace({ points, height }: { points: TracePoint[]; height: number }) {
  const now = points.length ? points[points.length - 1].ts : Date.now();
  const W = 300, H = height, windowMs = 120000;
  const valid = points.filter((p) => p.depth != null) as { ts: number; depth: number }[];
  const maxD = Math.max(10, ...valid.map((p) => p.depth)) * 1.15;
  const x = (ts: number) => W - ((now - ts) / windowMs) * W;
  const y = (d: number) => 4 + (d / maxD) * (H - 8);
  const segs: { ts: number; depth: number }[][] = [];
  let cur: { ts: number; depth: number }[] = [];
  for (const p of points) {
    if (p.depth == null) {
      if (cur.length) segs.push(cur);
      cur = [];
    } else cur.push(p as { ts: number; depth: number });
  }
  if (cur.length) segs.push(cur);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height, display: "block" }} aria-label="Mapped bottom, last 2 minutes">
      <defs>
        <linearGradient id="fdr-bottom" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4fb3ff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#0b1a33" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      {segs.map((sg, i) => {
        const line = sg.map((p, j) => `${j ? "L" : "M"}${x(p.ts).toFixed(1)},${y(p.depth).toFixed(1)}`).join("");
        const area = sg.length > 1 ? `${line}L${x(sg[sg.length - 1].ts).toFixed(1)},${H}L${x(sg[0].ts).toFixed(1)},${H}Z` : "";
        return (
          <g key={i}>
            {area && <path d={area} fill="url(#fdr-bottom)" />}
            <path d={line} fill="none" stroke="#9fd6ff" strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
      {!valid.length && <text x={W / 2} y={H / 2 + 4} textAnchor="middle" fill="rgba(255,255,255,0.35)" fontSize="11">mapped bottom</text>}
    </svg>
  );
}

/** A tapped depth, as on Explore: a dot on the point with the number beside it. Whole feet; an
 *  estimated cell on your own scans carries ~. */
function depthTapMarker(map: mapboxgl.Map, at: mapboxgl.LngLat, r: { depthFt: number; lowFt: number; highFt: number; confidence?: number | null }, band: DepthBand): mapboxgl.Marker {
  const el = document.createElement("div");
  el.className = `c2-depthtap${map.project(at).x > map.getContainer().clientWidth / 2 ? " is-left" : ""}`;
  el.setAttribute("role", "status");
  const text = document.createElement("span");
  const main = document.createElement("strong");
  main.textContent = r.depthFt <= 0 ? "Dry today" : `${r.confidence === CONF.ESTIMATED ? "~" : ""}${Math.round(r.depthFt)} ft`;
  text.append(main);
  const pos = bandStatus(r.depthFt, band);
  const lo = Math.round(r.lowFt), hi = Math.round(r.highFt);
  const sub = pos === "in" ? `In your ${bandLabel(band)} band` : r.depthFt > 0 && hi > lo ? `${lo}–${hi} nearby` : null;
  if (sub) { const small = document.createElement("small"); small.textContent = sub; text.append(small); }
  el.append(text);
  return new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat(at).addTo(map);
}

// ---------------------------------------------------------------- component
type Props = {
  map: mapboxgl.Map | null;
  mapReady: boolean;
  onOpenOverview: () => void;
  /** Clarity 2.0 Fish Mode: header and one drawer (features/fish/FishDrawer); the dock is FishDock.
   *  Off: the original glass header and panel. */
  dock?: boolean;
  /** Fish mode: today's catches on this lake (the trip's are picked by session id) and the catch log. */
  catches?: CatchEntry[];
  onCatchLog?: () => void;
  /** Development preview only (/dev/fish): show the Pro plan signed out. */
  devPro?: boolean;
};

export default function FinderOverlay({ map, mapReady, onOpenOverview, dock = false, catches = [], onCatchLog, devPro }: Props) {
  const s = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setModeState] = useState<Mode>(() => (lsGet(LS_MODE, "hybrid") as Mode));
  const [keepAwake, setKeepAwakeState] = useState(() => lsGet(LS_AWAKE, "1") === "1");
  const [menu, setMenu] = useState(false);
  // Follow lives in map-tools so the Fish Mode rail (Locate, Fit lake) can change it
  const { follow, bandOpen: bandRequested } = useMapTools();
  const setFollow = (v: boolean) => setMapTools({ follow: v });
  const layers = useFishLayers();
  const [, tick] = useState(0);
  const [tapped, setTapped] = useState<{ text: string; until: number } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [checkValue, setCheckValue] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; until: number } | null>(null);
  const [bandOpen, setBandOpen] = useState(false);
  const band = useDepthBand();
  // Fish mode's Depth map and Depth band switches are separate: the band can show on its own
  const bandOnly = dock && !layers.depth;
  const depthShown = !bandOnly || band.on;
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const followedRef = useRef(false);   // the zoom-in happens once when following starts, not on every fix
  const [previewHint, setPreviewHint] = useState(() => lsGet(LS_PREVIEW_HINT, "") !== "1");
  const visible = sessionVisible(s);
  const running = s.status === "active" || s.status === "paused";
  const fishUi = useFishUi();
  const fishSheet = fishUi.sheet;
  const { target } = useWaypoints();
  // Too uncertain to say where you are: position, depth, distance, speed and guide all go together
  const weakGps = !s.preview && (s.reading.state === "gps_suppressed" || (!!s.lastFix && (s.lastFix.acc ?? 0) > 30));
  const nearby = useNearbySpot(weakGps || !dock, catches);
  useEffect(() => { if (dock && s.id) resetFishUi(); }, [dock, s.id]);
  const tapMarker = useRef<mapboxgl.Marker | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [saved, setSaved] = useState<{ text: string; sub: string; until: number } | null>(null);
  const [ending, setEnding] = useState(false);
  const seenCatches = useRef<Set<string> | null>(null);
  const tripCatches = useMemo(() => (s.id ? catches.filter((e) => e.session?.session_id === s.id) : []), [catches, s.id]);

  // Offline banner: GPS keeps working, the weather shown is the last one fetched
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  // "Catch saved" once a new catch from this trip is in the log (written on the phone first)
  useEffect(() => {
    const ids = new Set(tripCatches.map((e) => e.id));
    if (seenCatches.current) {
      const fresh = tripCatches.find((e) => !seenCatches.current!.has(e.id));
      if (fresh) {
        const w = sizeText(fresh);
        const sp = fresh.species ? fresh.species.charAt(0).toUpperCase() + fresh.species.slice(1) : "Bass";
        const lure = fresh.lure ? fresh.lure.replace(/\b\w/g, (c) => c.toUpperCase()) : null;
        setSaved({ text: `Catch saved${w ? ` · ${w}` : ""}`, sub: [sp, lure].filter(Boolean).join(" · "), until: Date.now() + 6000 });
      }
    }
    seenCatches.current = ids;
  }, [tripCatches]);

  const setMode = (m: Mode) => {
    setModeState(m);
    lsSet(LS_MODE, m);
  };

  // 1 s clock for the timer and stale-fix detection
  useEffect(() => {
    if (!visible) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [visible]);

  // Keep screen on (preference) while a session runs
  useEffect(() => {
    if (!running || s.preview) return;
    void setSessionKeepAwake(keepAwake);
  }, [running, keepAwake, s.preview]);

  // Return from Lake Builder after naming unidentified water
  useEffect(() => {
    const st: any = location.state;
    if (!st?.refresh || !st?.lakeId) return;
    try {
      const pending = JSON.parse(sessionStorage.getItem(LS_NAMING) || "null");
      if (pending && pending.sessionId === s.id) {
        setSessionIdentity({ lakeType: "custom", lakeId: String(st.lakeId), lakeName: pending.name, source: "named" });
        sessionStorage.removeItem(LS_NAMING);
      }
    } catch {
      /* ignore */
    }
  }, [location.state, s.id]);

  // Depth layers for the session's lake
  const depthKey = s.depthLake ? `${s.depthLake.id}:${s.level?.surface_ft ?? s.level?.level_ft ?? ""}` : "";
  useEffect(() => {
    if (!map || !mapReady || !visible) return;
    if (!depthShown) {
      removeDepthLayers(map);
      return;
    }
    const m = getSessionDepthModel();
    if (!m) return;
    drawDepthLayers(map, m, getDepthBand(), bandOnly);
    const redraw = () => {
      const mm = getSessionDepthModel();
      if (mm) drawDepthLayers(map, mm, getDepthBand(), bandOnly);
    };
    map.on("style.load", redraw);
    return () => {
      map.off("style.load", redraw);
      removeDepthLayers(map);
    };
  }, [map, mapReady, visible, depthKey, s.reading.state === "loading", depthShown, bandOnly]);

  // Band changed: redraw in place (no layer teardown).
  useEffect(() => {
    if (!map || !mapReady || !visible || !depthShown) return;
    const m = getSessionDepthModel();
    if (m) drawDepthLayers(map, m, band, bandOnly);
  }, [map, mapReady, visible, band, depthShown]);

  // Fish Mode's Layers sheet asks for the depth band editor
  useEffect(() => {
    if (!dock || !bandRequested) return;
    setBandOpen(true);
    setMapTools({ bandOpen: false });
  }, [dock, bandRequested]);

  // A new session starts by following you
  useEffect(() => {
    if (s.id) setMapTools({ follow: true });
  }, [s.id]);

  // Trail line
  const trailGeo = useMemo(() => ({
    type: "Feature" as const, properties: {},
    geometry: { type: "LineString" as const, coordinates: s.trail.filter((p) => (p.acc ?? 0) <= 30).map((p) => [p.lng, p.lat]) },
  }), [s.trail]);
  useEffect(() => {
    if (!map || !mapReady || !visible) return;
    const add = () => {
      try {
        const src = map.getSource(TRAIL_SRC) as mapboxgl.GeoJSONSource | undefined;
        if (src) src.setData(trailGeo);
        else {
          map.addSource(TRAIL_SRC, { type: "geojson", data: trailGeo });
          addLit(map, { id: TRAIL_SRC, type: "line", source: TRAIL_SRC,
            paint: { "line-color": "#ffffff", "line-width": 3, "line-opacity": 0.8, "line-dasharray": [0, 2.4] }, layout: { "line-cap": "round", "line-join": "round" } },   // dots, so it never reads as the guide line
            ["cast-guide-ring", "waypoints-target"].find((id) => map.getLayer(id)));   // under the guide line and the spots
        }
      } catch {
        /* style reloading */
      }
    };
    add();
    map.on("style.load", add);
    return () => {
      map.off("style.load", add);
    };
  }, [map, mapReady, visible, trailGeo]);
  useEffect(() => {
    if (visible || !map) return;
    try {
      if (map.getLayer(TRAIL_SRC)) map.removeLayer(TRAIL_SRC);
      if (map.getSource(TRAIL_SRC)) map.removeSource(TRAIL_SRC);
    } catch {
      /* ignore */
    }
  }, [visible, map]);

  // Position marker + follow
  useEffect(() => {
    if (!map || !visible) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    const f = s.lastFix;
    if (!f) return;
    if (dock && weakGps) {       // no dot where you might not be
      markerRef.current?.remove();
      return;
    }
    if (!markerRef.current) {
      const el = document.createElement("div");
      el.style.cssText = "width:18px;height:18px;border-radius:50%;background:#4fb3ff;border:3px solid #fff;box-shadow:0 0 0 6px rgba(79,179,255,.25)";
      markerRef.current = new mapboxgl.Marker({ element: el });
    }
    markerRef.current.setLngLat([f.lng, f.lat]).addTo(map);
    const following = follow && (dock || mode !== "instruments") && running && !s.preview;   // a preview never moves the map
    if (following) {
      // Zoom in once when following starts; after that keep the angler's zoom (zooming out to look
      // around no longer snaps back in on the next fix)
      map.easeTo({ center: [f.lng, f.lat], ...(followedRef.current ? {} : { zoom: Math.max(map.getZoom(), 15.5) }),
        ...(dock ? { offset: centreOffset(map), padding: NO_PADDING } : {}), duration: 600 });   // the middle of the map you can see, above the drawer
    }
    followedRef.current = following;
  }, [map, visible, s.lastFix, follow, mode, running, dock, weakGps, dock ? fishUi.mapBottom : null]);

  // Manual pan stops following; taps show depth there (Kevin, Jan 1: tap = depth). Press and hold:
  // in a preview, stand there (the map pans freely, "you" stay put); on a trip, save a spot there.
  useEffect(() => {
    if (!map || !visible) return;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let holdStart: { x: number; y: number } | null = null;
    let heldAt = 0;
    let held = false;                        // this touch was a hold: letting go isn't a tap, however long it was
    const cancelHold = () => { if (holdTimer) clearTimeout(holdTimer); holdTimer = null; holdStart = null; };
    const standAt = (lngLat: mapboxgl.LngLat) => {
      if (Date.now() - heldAt < 700) return;   // some phones also send contextmenu for the same hold
      heldAt = Date.now();
      held = true;
      void import("@capacitor/haptics").then((h) => h.Haptics.impact({ style: h.ImpactStyle.Medium })).catch(() => {});
      if (!s.preview) {   // a trip: WaypointsPanel saves a spot here and opens it to name
        setMapTools({ holdSpot: { lat: lngLat.lat, lng: lngLat.lng, n: heldAt } });
        return;
      }
      setPreviewPoint({ lat: lngLat.lat, lng: lngLat.lng });
      setPreviewHint(false);
      lsSet(LS_PREVIEW_HINT, "1");
    };
    const onDrag = () => { setFollow(false); cancelHold(); };
    const onTouchStart = (e: mapboxgl.MapTouchEvent) => {
      cancelHold();
      held = false;
      if (e.originalEvent.touches.length !== 1 || waypointAt(map, e.point)) return;
      const at = e.lngLat;
      holdStart = { x: e.point.x, y: e.point.y };
      holdTimer = setTimeout(() => { holdTimer = null; standAt(at); }, HOLD_MS);
    };
    const onTouchMove = (e: mapboxgl.MapTouchEvent) => {
      if (!holdStart) return;
      if (e.originalEvent.touches.length !== 1 || Math.hypot(e.point.x - holdStart.x, e.point.y - holdStart.y) > HOLD_SLOP_PX) cancelHold();
    };
    const onContext = (e: mapboxgl.MapMouseEvent) => standAt(e.lngLat);   // mouse: right-click
    const onTap = (e: mapboxgl.MapMouseEvent) => {
      if (held || Date.now() - heldAt < 700) { held = false; return; }   // the end of a hold isn't a tap
      if (waypointAt(map, e.point)) return;   // WaypointsPanel owns taps on waypoints
      const m = getSessionDepthModel();
      if (!m) return;
      const r = m.depthAt(e.lngLat.lng, e.lngLat.lat, 5);
      if (dock) {      // the number goes on the map, at the point; the drawer stays where it is
        tapMarker.current?.remove();
        const mk = r ? depthTapMarker(map, e.lngLat, r, getDepthBand()) : null;
        tapMarker.current = mk;
        if (mk) window.setTimeout(() => mk.remove(), TAP_MS);
        return;
      }
      const bs = r && r.depthFt > 0 ? bandStatus(r.depthFt, getDepthBand()) : null;
      const text = !r ? "Outside the depth map" : r.depthFt <= 0 ? "Dry at today's level"
        : `${Math.round(r.depthFt)} ft there · ${Math.round(r.lowFt)}–${Math.round(r.highFt)} nearby` +
          (bs === "in" ? " · in band" : bs ? ` · ${bs} than band` : "");
      setTapped({ text, until: Date.now() + 5000 });
    };
    map.on("dragstart", onDrag);
    map.on("touchstart", onTouchStart);
    map.on("touchmove", onTouchMove);
    map.on("touchend", cancelHold);
    map.on("touchcancel", cancelHold);
    map.on("zoomstart", cancelHold);
    map.on("contextmenu", onContext);
    map.on("click", onTap);
    return () => {
      cancelHold();
      map.off("dragstart", onDrag);
      map.off("touchstart", onTouchStart);
      map.off("touchmove", onTouchMove);
      map.off("touchend", cancelHold);
      map.off("touchcancel", cancelHold);
      map.off("zoomstart", cancelHold);
      map.off("contextmenu", onContext);
      map.off("click", onTap);
    };
  }, [map, visible, s.preview, dock]);
  useEffect(() => () => { tapMarker.current?.remove(); tapMarker.current = null; }, [map, s.id, visible]);

  if (!visible) return null;

  const d = sessionDurations();
  const stale = !!s.lastFix && Date.now() - s.lastFix.ts > STALE_FIX_MS && !s.preview;
  const dc = depthCopy(s.reading, stale, !!s.depthLake?.personal);
  const ln = levelNote(s);
  const br = bandReadout(s.reading, stale, band);
  const bandLine = br && (
    <div style={st.bandLine} onClick={(e) => { e.stopPropagation(); setBandOpen(true); }}>
      <span style={st.bandDot} />{br}
    </div>
  );
  const bandSheet = bandOpen && (
    <DepthBandControl bottom={ABOVE_DOCK} personal={!!s.depthLake?.personal} onClose={() => setBandOpen(false)} />
  );
  const w = s.weather?.data;
  const wind = currentWind(w);
  const wxAge = s.weather?.stale ? Math.round((Date.now() - s.weather.fetchedAt) / 60000) : 0;
  const waterT = w ? (w.water_temp_f ?? w.estimated_water_temp_f ?? null) : null;
  const waterMeasured = w?.water_temp_source?.type === "usgs";
  const lakeName = s.identity?.lakeName || "Session";
  const unidentified = s.identity?.lakeType === "unidentified";
  const noChart = s.reading.state === "unmapped" || (s.reading.state === "no_data" && !s.depthLake?.personal);
  const toneColor = dc.tone === "warn" ? "#fbbf24" : dc.tone === "muted" ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.7)";

  const tiles = (
    <div style={{ ...st.tiles, ...(mode === "instruments" ? st.tilesBig : {}) }}>
      <button style={st.tile} onClick={onOpenOverview}>
        <span style={st.tileLabel}>Water</span>
        <span style={st.tileValue}>{waterT != null ? `${Math.round(waterT)}°` : "--"}</span>
        <span style={st.tileSub}>{waterT == null ? "no reading" : waterMeasured ? "measured" : "estimated"}</span>
      </button>
      <div style={st.tile}>
        <span style={st.tileLabel}>Speed</span>
        <span style={st.tileValue}>{s.speedMph != null && !stale ? s.speedMph.toFixed(1) : "--"}</span>
        <span style={st.tileSub}>mph</span>
      </div>
      <button style={st.tile} onClick={onOpenOverview}>
        <span style={st.tileLabel}>Wind</span>
        <span style={st.tileValue}>
          {wind.mph != null ? Math.round(wind.mph) : "--"}
          {wind.deg != null && <span style={{ display: "inline-block", marginLeft: 4, fontSize: "0.7em", transform: `rotate(${wind.deg + 180}deg)` }}>↑</span>}
        </span>
        <span style={st.tileSub}>{wind.dir || ""}{wind.gust != null && wind.mph != null && wind.gust > wind.mph + 4 ? ` · G${Math.round(wind.gust)}` : ""}{wxAge ? ` · ${wxAge}m ago` : ""}</span>
      </button>
      <button style={st.tile} onClick={onOpenOverview}>
        <span style={st.tileLabel}>Pressure</span>
        <span style={st.tileValue}>{w?.pressure_mb ? inHg(w.pressure_mb) : "--"}<span style={{ fontSize: "0.65em", marginLeft: 3 }}>{trendArrow(w?.pressure_trend)}</span></span>
        <span style={st.tileSub}>{w?.pressure_trend ? String(w.pressure_trend).replace(/\s*\(.*\)/, "") : "inHg"}</span>
      </button>
    </div>
  );

  const drawOutline = () => {
    const at = s.lastFix || s.trail[Math.floor(s.trail.length / 2)];
    if (!at || !naming?.trim()) return;
    try {
      sessionStorage.setItem(LS_NAMING, JSON.stringify({ sessionId: s.id, name: naming.trim() }));
    } catch { /* ignore */ }
    setNaming(null);
    navigate("/lake-builder", { state: { lat: at.lat, lng: at.lng, suggestedName: naming.trim(), returnTo: "/members" } });
  };

  // ---- prompts (non-modal cards above the panel)
  let prompt: JSX.Element | null = null;
  if (s.recoverable) {
    prompt = (
      <div style={st.prompt}>
        <div style={st.promptTitle}>Resume your session on {lakeName}?</div>
        <div style={st.promptText}>The app closed while recording. Time since your last fix won't count as fishing time.</div>
        <div style={st.promptRow}>
          <button style={st.secondary} onClick={() => void endSession()}>End it</button>
          <button style={st.primary} onClick={() => void resumeRecovered()}>Resume</button>
        </div>
      </div>
    );
  } else if (s.leftLake && running) {
    prompt = (
      <div style={st.prompt}>
        <div style={st.promptTitle}>You've left {lakeName}</div>
        <div style={st.promptRow}>
          <button style={st.secondary} onClick={dismissLeftLake}>Keep going</button>
          <button style={st.primary} onClick={() => void endSession()}>End session</button>
        </div>
      </div>
    );
  } else if (checkValue !== null) {
    prompt = (
      <div style={st.prompt}>
        <div style={st.promptTitle}>Log a depth check</div>
        <div style={st.promptText}>
          Clarity reads {s.reading.depthFt != null ? `${s.reading.depthFt.toFixed(1)} ft` : "no depth"} here. What does your sonar read?
        </div>
        <input autoFocus inputMode="decimal" value={checkValue} onChange={(e) => setCheckValue(e.target.value)} placeholder="Sonar depth (ft)" style={st.input} />
        <div style={st.promptRow}>
          <button style={st.secondary} onClick={() => setCheckValue(null)}>Cancel</button>
          <button style={st.primary} disabled={!checkValue.trim() || !s.lastFix || !s.depthLake} onClick={async () => {
            const observed = parseFloat(checkValue);
            const f = s.lastFix;
            if (!f || !s.depthLake || !Number.isFinite(observed) || observed < 0) return;
            const r = s.reading;
            const sent = await saveDepthCheck({
              lake_id: s.depthLake.id, lat: f.lat, lng: f.lng, gps_accuracy_m: f.acc,
              estimate_ft: r.depthFt != null ? Math.round(r.depthFt * 10) / 10 : null,
              range_low_ft: r.lowFt != null ? Math.round(r.lowFt * 10) / 10 : null,
              range_high_ft: r.highFt != null ? Math.round(r.highFt * 10) / 10 : null,
              level_ft: s.level?.level_ft ?? s.depthLake.survey_level_ft, observed_ft: observed,
              note: `session:${s.id} state:${r.state}`, client_time: new Date().toISOString(),
            });
            setCheckValue(null);
            setToast({ text: sent ? "Check saved" : `Saved offline (${pendingDepthChecks()} to send)`, until: Date.now() + 2500 });
          }}>Save</button>
        </div>
      </div>
    );
  } else if (naming !== null) {
    prompt = (
      <div style={st.prompt}>
        <div style={st.promptTitle}>Name this water</div>
        <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="e.g. Grandpa's pond" style={st.input} />
        <div style={st.promptText}>Next, trace its shoreline in Lake Builder so catches and sessions here stay together.</div>
        <div style={st.promptRow}>
          <button style={st.secondary} onClick={() => setNaming(null)}>Cancel</button>
          <button style={st.primary} disabled={!naming.trim()} onClick={drawOutline}>Draw outline</button>
        </div>
      </div>
    );
  }

  // ---- Fish mode (Jan 1 2027, ChatGPT Fish and Waters boards 01–13)
  if (dock) {
    const r = s.reading;
    const personal = !!s.depthLake?.personal;
    const readable = (r.state === "valid" || r.state === "gps_weak") && !weakGps;
    const state: NowState = weakGps ? "weak" : r.state === "unmapped" || (r.state === "no_data" && !s.depthLake) ? "nochart" : "ok";
    const lo = r.lowFt != null ? Math.round(r.lowFt) : null, hi = r.highFt != null ? Math.round(r.highFt) : null;
    const depth: NowDepth = {
      big: readable && r.depthFt != null ? `${personal && r.confidence === CONF.ESTIMATED ? "~" : ""}${Math.round(r.depthFt)}` : r.state === "dry" ? "Dry" : "—",
      unit: readable ? "ft" : "",
      label: readable ? (stale ? "Last reading" : "Chart depth") : r.state === "dry" ? "At today's lake level" : r.state === "no_data" ? "Outside the chart"
        : r.state === "loading" ? "Loading the chart" : "Waiting for GPS",
      source: s.depthLake ? (personal ? "Your scans" : "Public chart") : null,
      nearby: readable && lo != null && hi != null && hi > lo ? `${lo}–${hi} ft nearby` : null,
      note: r.state === "gps_weak" && readable ? `GPS ±${Math.round(r.radiusM || 0)} m`
        : readable && personal && r.confidence === CONF.ESTIMATED ? "estimated ±3–4 ft" : null,
      tone: !readable || stale ? "muted" : r.state === "gps_weak" ? "warn" : "ok",
    };
    const waterTxt = waterT != null ? `${waterMeasured ? "" : "~"}${Math.round(waterT)}°F` : "–";
    const speedTxt = s.speedMph != null && !stale ? `${s.speedMph.toFixed(1)} mph` : "–";
    const windTxt = wind.mph != null ? `${Math.round(wind.mph)} mph` : "–";
    const press = w?.pressure_mb ? inHg(w.pressure_mb) : "–";
    const readings: NowReading[] = [
      { label: waterT == null ? "Water" : waterMeasured ? "Water · measured" : "Water · estimated", short: waterT == null || waterMeasured ? "Water" : "Water · est.", value: waterTxt, shortValue: waterTxt, onTap: onOpenOverview },
      // Speed means nothing standing in a preview, and nothing true with weak GPS
      ...(s.preview || weakGps ? [] : [{ label: "GPS speed", short: "Speed", value: speedTxt, shortValue: speedTxt }]),
      { label: wind.dir ? `Wind from ${wind.dir}` : "Wind", short: wind.dir ? `${wind.dir} wind` : "Wind", value: windTxt, shortValue: windTxt, onTap: onOpenOverview },
      { label: "Pressure", short: "inHg", value: press === "–" ? press : `${press} inHg ${trendArrow(w?.pressure_trend)}`.trim(), shortValue: press, onTap: onOpenOverview },
    ];
    const notesList = [ln, !s.preview && s.locationSource === "foreground" ? "Recording pauses if you lock your phone or leave the app." : null,
      !s.preview && !s.precise ? "Precise Location is off for Clarity. Depth needs it (Settings › Clarity › Location)." : null].filter(Boolean) as string[];
    const fishSeconds = d.elapsed_s - d.paused_s;
    const wxTime = s.weather ? new Date(s.weather.fetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;

    // One status, the most important first
    const status: FishStatus = s.preview ? { text: "Preview", tone: "preview" }
      : s.status === "paused" ? { text: "Paused", tone: "warn" }
      : weakGps ? { text: "Weak GPS", tone: "warn" }
      : !online ? { text: "Offline", tone: "warn" }
      : state === "nochart" ? { text: "Live · no chart", tone: "live" }
      : { text: "Live", tone: "live" };
    const toastText = toast && toast.until > Date.now() ? toast.text : null;

    const totals: TripTotals = (() => {
      const ws = tripCatches.map((e) => Number(e.weight)).filter((x) => x > 0);
      return { fish: tripCatches.length, weighed: ws.length, bagLb: ws.reduce((a, b) => a + b, 0) };
    })();

    const fishPrompt = prompt && <div className="c2-fprompt">{prompt}</div>;

    if (s.status === "ended" && s.endedReason !== "left_lake") {
      // Trip saved (recap boards 05–06): from what's on the phone; the recap opens from the server
      const segs: { lat: number; lng: number }[][] = [];
      let prevTs: number | null = null;
      for (const p of s.trail) {
        if ((p.acc ?? 0) > 30) continue;
        if (!segs.length || (prevTs != null && p.ts - prevTs > 120000)) segs.push([]);
        segs[segs.length - 1].push({ lat: p.lat, lng: p.lng });
        prevTs = p.ts;
      }
      const ordered = [...tripCatches].sort((a, b) => a.caughtAt.localeCompare(b.caughtAt));
      const pins = ordered.map((e, i) => ({ e, n: i + 1 })).filter(({ e }) => e.catchLat != null && e.catchLng != null).map(({ e, n }) => ({ lat: e.catchLat!, lng: e.catchLng!, n }));
      const sid = s.id;
      return (
        <TripSaved lake={lakeName} seconds={d.recorded_s} distanceMi={s.distanceM / 1609.34} fish={totals.fish} weighed={totals.weighed} bagLb={totals.bagLb}
          bag={tripCatches.length > 1 ? [bestFive(tripCatches, "weight"), bestFive(tripCatches, "length")].filter(Boolean).join(" · ") || null : null}
          mapUrl={routeMapUrl({ segments: segs.filter((x) => x.length >= 2), pins })} hasRoute={segs.some((x) => x.length >= 2)}
          syncing={!online || s.pendingSync > 0}
          extra={<>
            {unidentified && !s.nameDismissed && naming === null && (
              <div className="c2-fended__row"><button onClick={() => setNaming("")}>Name this water</button><button onClick={dismissNamePrompt}>Not now</button></div>
            )}
            {fishPrompt}
          </>}
          onRecap={() => { dismissEndedSession(); navigate("/insights", { state: { trip: `s_${sid}` } }); }}
          onDone={dismissEndedSession} />
      );
    }
    if (s.status === "ended") {
      return (
        <div className="c2 c2-fended" role="status">
          <strong>Trip saved · {lakeName}</strong>
          <span>{fmtLong(d.recorded_s)} fished · {(s.distanceM / 1609.34).toFixed(1)} mi{d.paused_s > 60 ? ` · ${fmtLong(d.paused_s)} paused` : ""}</span>
          {s.endedAt && <span>Ended when you left at {new Date(s.endedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</span>}
          {s.pendingSync > 0 && <span>Saved on this phone · uploads when you have signal</span>}
          {fishPrompt}
          {s.identity && s.lastFix ? (
            <div className="c2-fended__row">
              <button onClick={dismissEndedSession}>Done</button>
              <button className="is-primary" onClick={() => { const id = s.identity!, at = { lat: s.lastFix!.lat, lng: s.lastFix!.lng }; dismissEndedSession(); void startSession(id, at); }}>Keep fishing</button>
            </div>
          ) : <button className="c2-btn c2-ins__primary" onClick={dismissEndedSession}>Done</button>}
        </div>
      );
    }

    const guiding = !!target;
    return (
      <>
        <FishTop lakeName={lakeName} status={status} preview={s.preview} seconds={fishSeconds} following={follow && !weakGps}
          onLeave={() => navigate("/explore")}
          onLocate={() => void locateMe(map).then((t) => t && setToast({ text: t, until: Date.now() + 3500 }))}
          onFit={() => { const t = fitLake(map); if (t) setToast({ text: t, until: Date.now() + 3500 }); }} />
        <div className="c2 c2-fcards" aria-live="polite">
          {saved && saved.until > Date.now() && <button className="c2-fcard is-ok" onClick={onCatchLog}><strong>{saved.text}</strong>{saved.sub && <span>{saved.sub}</span>}</button>}
          {toastText && <div className="c2-fcard is-plain"><span>{toastText}</span></div>}
        </div>
        <FishDrawer
          head={<NowHead state={state} depth={depth} guiding={guiding} devPro={devPro} />}
          peek={guiding ? null : nearby ? <NearbyRow n={nearby} /> : state === "nochart" ? null : <CastRow compact devPro={devPro} />}
          body={(expanded) => (
            <NowBody expanded={expanded} state={state} guiding={guiding} preview={s.preview} previewHint={previewHint}
              noChartText={online ? "No depth chart for this lake yet." : "No depth chart on this phone. It will check again when you're online."}
              lead={<NoChartCast devPro={devPro} />}
              depth={depth} band={s.depthLake ? { on: band.on, range: bandLabel(band), where: readable && !stale ? bandStatus(r.depthFt, band) : null } : null}
              readings={readings} trace={s.trace} notes={notesList}
              offline={online ? (wxAge > 30 && wxTime ? `Weather from ${wxTime}.` : null) : `Catches and spots save on this phone.${wxTime ? ` Weather from ${wxTime}.` : " No weather until you're back online."}`}
              cast={nearby ? <NearbyRow n={nearby} /> : state === "nochart" && !guiding ? null : <CastRow cue={expanded} devPro={devPro} />} onClosePreview={() => void endSession()} />
          )} />
        {nearby && fishUi.frames.length > 0 && fishUi.guideHost && createPortal(<NearbyRow n={nearby} line />, fishUi.guideHost)}

        {/* These need an answer before anything else */}
        {s.recoverable ? (
          <FishSheetFrame sticky title={`Resume on ${lakeName}?`} onClose={() => {}}>
            <p className="c2-fsheet__note">The app closed while recording. Time since your last fix won't count as fishing time.</p>
            <button className="c2-btn c2-ins__primary" onClick={() => void resumeRecovered()}>Resume trip</button>
            <button className="c2-btn c2-fsoft" onClick={() => void endSession()}>End and save it</button>
          </FishSheetFrame>
        ) : s.leftLake && running ? (
          <FishSheetFrame title={`You've left ${lakeName}`} onClose={dismissLeftLake}>
            <button className="c2-btn c2-ins__primary" onClick={() => void endSession()}>End and save trip</button>
            <button className="c2-btn c2-fsoft" onClick={dismissLeftLake}>Keep going</button>
          </FishSheetFrame>
        ) : naming !== null ? (
          <FishSheetFrame title="Name this water" onClose={() => setNaming(null)}>
            <div className="c2-fedit"><label className="c2-fedit__row"><span>Name</span><input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="e.g. Grandpa's pond" aria-label="Name" /></label></div>
            <p className="c2-fsheet__meta">Next, trace its shoreline so catches and trips here stay together.</p>
            <button className="c2-btn c2-ins__primary" disabled={!naming.trim()} onClick={drawOutline}>Draw outline</button>
          </FishSheetFrame>
        ) : null}

        {fishSheet === "trip" && !s.preview && (
          <TripSheet status={s.status === "paused" ? "paused" : "active"} seconds={fishSeconds} startedAt={s.startedAt} fish={tripCatches.length}
            keepAwake={keepAwake} toggleAwake={() => { const v = !keepAwake; setKeepAwakeState(v); lsSet(LS_AWAKE, v ? "1" : "0"); }}
            recordingNote={s.locationSource === "foreground"}
            onName={unidentified && !s.nameDismissed ? () => { setFishSheet(null); setNaming(""); } : undefined}
            pause={pauseSession} resume={resumeSession} onEnd={() => setFishSheet("end")} onClose={() => setFishSheet(null)} />
        )}
        {fishSheet === "end" && !s.preview && (
          <EndTrip paused={s.status === "paused"} seconds={fishSeconds} fish={totals.fish} savedOnPhone={!online || s.pendingSync > 0} busy={ending}
            onKeep={() => setFishSheet(null)}
            onEnd={async () => {
              setEnding(true);
              try {
                await endSession();      // written on the phone first; the Trip saved screen follows
                setFishSheet(null);
              } finally { setEnding(false); }
            }} />
        )}
        {fishSheet === "band" && <BandSheet personal={personal} onClose={() => setFishSheet(null)} />}
        {fishSheet === "check" && (
          <CheckSheet chartFt={readable && !stale && r.depthFt != null ? r.depthFt : null}
            canSave={!!s.lastFix && !!s.depthLake && !weakGps}
            reason={!s.lastFix ? "Waiting for GPS." : weakGps ? "GPS is too weak to place a check." : !s.depthLake ? "Checks need a depth chart for this lake." : null}
            onClose={() => setFishSheet(null)}
            onSave={async (observed) => {
              const f = s.lastFix;
              if (!f || !s.depthLake) return;
              const sent = await saveDepthCheck({
                lake_id: s.depthLake.id, lat: f.lat, lng: f.lng, gps_accuracy_m: f.acc,
                estimate_ft: r.depthFt != null ? Math.round(r.depthFt * 10) / 10 : null,
                range_low_ft: r.lowFt != null ? Math.round(r.lowFt * 10) / 10 : null,
                range_high_ft: r.highFt != null ? Math.round(r.highFt * 10) / 10 : null,
                level_ft: s.level?.level_ft ?? s.depthLake.survey_level_ft, observed_ft: observed,
                note: `session:${s.id} state:${r.state}`, client_time: new Date().toISOString(),
              });
              setFishSheet(null);
              setToast({ text: sent ? "Depth check saved" : `Check saved on this phone (${pendingDepthChecks()} to send)`, until: Date.now() + 3000 });
            }} />
        )}
      </>
    );
  }

  // ---- end summary
  if (s.status === "ended") {
    return (
      <div style={{ ...st.panel, bottom: ABOVE_DOCK }}>
        <div style={st.promptTitle}>Session ended · {lakeName}</div>
        {s.endedReason === "left_lake" && s.endedAt && (
          <div style={st.promptText}>
            Ended automatically when you left at {new Date(s.endedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
            {" "}Still fishing? Start again and this trip stays as recorded.
          </div>
        )}
        <div style={st.summary}>
          <span>{fmtLong(d.recorded_s)} recorded</span>
          <span>{(s.distanceM / 1609.34).toFixed(1)} mi</span>
          {d.paused_s > 60 && <span>{fmtLong(d.paused_s)} paused</span>}
        </div>
        {s.pendingSync > 0 && <div style={st.promptText}>Saved on your phone · will upload when you have signal</div>}
        {unidentified && !s.nameDismissed && naming === null && (
          <div style={st.nameLine}>
            Name this water?
            <button style={st.link} onClick={() => setNaming("")}>Name it</button>
            <button style={st.linkMuted} onClick={dismissNamePrompt}>Not now</button>
          </div>
        )}
        {prompt}
        {s.endedReason === "left_lake" && s.identity && s.lastFix ? (
          <div style={st.promptRow}>
            <button style={st.secondary} onClick={dismissEndedSession}>Done</button>
            <button style={st.primary} onClick={() => {
              const id = s.identity!, at = { lat: s.lastFix!.lat, lng: s.lastFix!.lng };
              dismissEndedSession();
              void startSession(id, at);
            }}>Keep fishing</button>
          </div>
        ) : (
          <button style={{ ...st.primary, marginTop: 10, width: "100%" }} onClick={dismissEndedSession}>Done</button>
        )}
      </div>
    );
  }

  const header = (
    <div style={st.header}>
      <span style={{ ...st.liveDot, background: s.preview ? "#a78bfa" : s.status === "paused" ? "#fbbf24" : "#22c55e" }} />
      <span style={st.headerName}>{s.preview ? "Preview · " : ""}{lakeName}</span>
      <span style={st.headerTime}>{s.status === "paused" ? "Paused" : fmtDuration(d.elapsed_s - d.paused_s)}</span>
      {unidentified && !s.nameDismissed && !s.preview && (
        <button style={st.chip} onClick={() => setNaming("")}>Name it</button>
      )}
      <div style={{ flex: 1 }} />
      <div style={st.modeSwitch}>
        {(["instruments", "hybrid", "map"] as Mode[]).map((m) => (
          <button key={m} onClick={() => setMode(m)} style={{ ...st.modeBtn, ...(mode === m ? st.modeOn : {}) }} aria-label={`${m} view`}>
            {m === "instruments" ? "◉" : m === "hybrid" ? "◧" : "▢"}
          </button>
        ))}
      </div>
      <button style={st.menuBtn} onClick={() => setMenu((v) => !v)} aria-label="Session menu">⋯</button>
      {menu && (
        <div style={st.menu} onClick={() => setMenu(false)}>
          {s.status === "paused"
            ? <button style={st.menuItem} onClick={resumeSession}>Resume</button>
            : !s.preview && <button style={st.menuItem} onClick={pauseSession}>Pause</button>}
          <button style={st.menuItem} onClick={onOpenOverview}>Conditions & plan</button>
          {s.depthLake && (
            <button style={st.menuItem} onClick={() => setBandOpen(true)}>
              Depth band{band.on ? ` · ${bandLabel(band)}` : "…"}
            </button>
          )}
          {!s.preview && s.depthLake && <button style={st.menuItem} onClick={() => setCheckValue("")}>Log depth check</button>}
          {!s.preview && (
            <button style={st.menuItem} onClick={() => { const v = !keepAwake; setKeepAwakeState(v); lsSet(LS_AWAKE, v ? "1" : "0"); }}>
              {keepAwake ? "Let screen sleep" : "Keep screen on"}
            </button>
          )}
          <button style={{ ...st.menuItem, color: "#f87171" }} onClick={() => void endSession()}>{s.preview ? "Exit preview" : "End session"}</button>
        </div>
      )}
    </div>
  );

  const notes = (
    <>
      {ln && <div style={st.note}>{ln}</div>}
      {!s.preview && s.locationSource === "foreground" && <div style={st.note}>Recording pauses if you lock your phone or leave the app.</div>}
      {!s.preview && !s.precise && <div style={st.note}>Precise Location is off for Clarity. Depth needs it (Settings › Clarity › Location).</div>}
    </>
  );

  const recenter = !follow && running && mode !== "instruments" && (
    <button style={st.recenter} onClick={() => setFollow(true)}>◎ Follow me</button>
  );
  const tapChip = (toast && toast.until > Date.now() && <div style={st.tapChip}>{toast.text}</div>) ||
    (tapped && tapped.until > Date.now() && mode !== "instruments" && <div style={st.tapChip}>{tapped.text}</div>);

  if (mode === "instruments") {
    return (
      <>
        {header}
        {tapChip}
        <div style={st.instruments}>
          {prompt}
          {noChart ? (
            <div style={st.noChart}>
              <div style={st.noChartTitle}>No depth chart here</div>
              <div style={st.noChartBody}>
                This screen shows the bottom depth under your boat from a depth chart, and how it changed over the last
                2 minutes. {s.identity?.lakeType === "unidentified" ? "This spot isn't on a charted lake." : "This lake has no chart yet."} Conditions still work.
              </div>
            </div>
          ) : (
            <>
              <div style={st.instrDepth}>
                <span style={st.instrBig}>{dc.big}</span><span style={st.instrUnit}>{dc.unit}</span>
              </div>
              <div style={{ ...st.depthLine, color: toneColor, textAlign: "center" }}>{dc.line}</div>
              {bandLine && <div style={{ display: "flex", justifyContent: "center" }}>{bandLine}</div>}
              <div style={st.traceBox}><Trace points={s.trace} height={130} /></div>
              <div style={st.traceLabel}>bottom under your boat (from the chart) · last 2 min</div>
            </>
          )}
          {tiles}
          {notes}
        </div>
        {bandSheet}
      </>
    );
  }

  if (mode === "map") {
    return (
      <>
        {header}
        {tapChip}
        <div style={{ ...st.collapsed, bottom: ABOVE_DOCK }} onClick={() => setMode("hybrid")}>
          <span style={{ fontWeight: 800, fontSize: 20 }}>{dc.big}{dc.unit && <span style={{ fontSize: 13, marginLeft: 2, color: "rgba(255,255,255,0.6)" }}>{dc.unit}</span>}</span>
          <span style={{ color: br ? "#ffd88a" : toneColor, fontSize: 12, flex: 1, marginLeft: 10, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{br || dc.line}</span>
          <span style={{ fontSize: 12, color: "rgba(255,255,255,0.6)" }}>{s.speedMph != null && !stale ? `${s.speedMph.toFixed(1)} mph` : ""} ▴</span>
        </div>
        {recenter && <div style={{ position: "fixed", right: 14, bottom: `calc(${ABOVE_DOCK} + 58px)`, zIndex: 31 }}>{recenter}</div>}
        {prompt && <div style={{ position: "fixed", left: 12, right: 12, bottom: `calc(${ABOVE_DOCK} + 60px)`, zIndex: 32 }}>{prompt}</div>}
        {bandSheet}
      </>
    );
  }

  // hybrid
  return (
    <>
      {header}
      {tapChip}
      <div style={{ ...st.panel, bottom: ABOVE_DOCK }}>
        {prompt}
        {recenter && <div style={{ position: "absolute", right: 12, top: -46 }}>{recenter}</div>}
        <div style={st.depthRow} onClick={() => setMode("instruments")}>
          <span style={st.big}>{dc.big}</span><span style={st.unit}>{dc.unit}</span>
          <div style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
            <div style={{ ...st.depthLine, color: toneColor }}>{dc.line}</div>
            {bandLine}
            <Trace points={s.trace} height={40} />
          </div>
        </div>
        {tiles}
        {notes}
      </div>
      {bandSheet}
    </>
  );
}

// ---------------------------------------------------------------- styles
const glass = "rgba(16,20,28,0.94)";
const st: Record<string, React.CSSProperties> = {
  header: {
    position: "fixed", left: 10, right: 10, top: BELOW_HEADER, zIndex: 31, display: "flex", alignItems: "center", gap: 8,
    background: glass, border: "1px solid rgba(255,255,255,0.08)", borderRadius: 16, padding: "8px 10px", color: "#eef2f7",
    boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
  },
  liveDot: { width: 9, height: 9, borderRadius: 5, flexShrink: 0, boxShadow: "0 0 8px currentColor" },
  headerName: { fontWeight: 700, fontSize: 15, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "38vw" },
  headerTime: { fontSize: 13, color: "rgba(255,255,255,0.65)", fontVariantNumeric: "tabular-nums" },
  chip: { background: "rgba(79,179,255,0.15)", color: "#4fb3ff", border: "1px solid rgba(79,179,255,0.4)", borderRadius: 999, padding: "3px 9px", fontSize: 11, fontWeight: 700 },
  modeSwitch: { display: "flex", background: "rgba(255,255,255,0.06)", borderRadius: 10, padding: 2 },
  modeBtn: { background: "none", border: "none", color: "rgba(255,255,255,0.55)", width: 30, height: 26, borderRadius: 8, fontSize: 15 },
  modeOn: { background: "rgba(79,179,255,0.25)", color: "#fff" },
  menuBtn: { background: "rgba(255,255,255,0.06)", border: "none", color: "#eef2f7", width: 30, height: 30, borderRadius: 10, fontSize: 17, lineHeight: "28px" },
  menu: { position: "absolute", right: 6, top: 46, background: "#1b212c", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, padding: 6,
    display: "flex", flexDirection: "column", minWidth: 190, boxShadow: "0 12px 30px rgba(0,0,0,0.5)" },
  menuItem: { background: "none", border: "none", color: "#eef2f7", textAlign: "left", padding: "10px 12px", fontSize: 15, borderRadius: 10 },
  panel: {
    position: "fixed", left: 10, right: 10, zIndex: 30, maxWidth: 520, margin: "0 auto", background: glass,
    border: "1px solid rgba(255,255,255,0.08)", borderRadius: 20, padding: "12px 12px 10px", color: "#eef2f7", boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
  },
  depthRow: { display: "flex", alignItems: "center", cursor: "pointer" },
  big: { fontSize: 46, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1, fontVariantNumeric: "tabular-nums" },
  unit: { fontSize: 17, color: "rgba(255,255,255,0.6)", fontWeight: 600, marginLeft: 3, alignSelf: "flex-end", marginBottom: 6 },
  depthLine: { fontSize: 12, marginBottom: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  tiles: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginTop: 10 },
  tilesBig: { gridTemplateColumns: "repeat(2, 1fr)", gap: 10, marginTop: 16 },
  tile: { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 12, padding: "7px 4px",
    display: "flex", flexDirection: "column", alignItems: "center", color: "#eef2f7", minWidth: 0 },
  tileLabel: { fontSize: 11, color: "rgba(255,255,255,0.5)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em" },
  tileValue: { fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", lineHeight: 1.2 },
  tileSub: { fontSize: 11, color: "rgba(255,255,255,0.5)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" },
  note: { fontSize: 11, color: "rgba(255,255,255,0.5)", marginTop: 7, textAlign: "center" },
  collapsed: {
    position: "fixed", left: 10, right: 10, zIndex: 30, maxWidth: 520, margin: "0 auto", background: glass, border: "1px solid rgba(255,255,255,0.08)",
    borderRadius: 16, padding: "10px 14px", color: "#eef2f7", display: "flex", alignItems: "center",
  },
  instruments: {
    position: "fixed", left: 0, right: 0, top: `calc(${BELOW_HEADER} + 50px)`, bottom: ABOVE_DOCK, zIndex: 29, background: "#0a0e15",
    padding: "10px 16px", color: "#eef2f7", display: "flex", flexDirection: "column", overflowY: "auto",
  },
  instrDepth: { display: "flex", alignItems: "baseline", justifyContent: "center", marginTop: 6 },
  instrBig: { fontSize: 104, fontWeight: 800, letterSpacing: -4, lineHeight: 1, fontVariantNumeric: "tabular-nums" },
  instrUnit: { fontSize: 28, color: "rgba(255,255,255,0.55)", fontWeight: 600, marginLeft: 6 },
  traceBox: { marginTop: 14, borderRadius: 14, overflow: "hidden", background: "rgba(79,179,255,0.05)", border: "1px solid rgba(255,255,255,0.06)" },
  noChart: { marginTop: 18, padding: "16px 16px", borderRadius: 14, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)", textAlign: "center" },
  noChartTitle: { fontSize: 17, fontWeight: 700 },
  noChartBody: { fontSize: 13, color: "rgba(255,255,255,0.6)", marginTop: 6, lineHeight: 1.45 },
  traceLabel: { fontSize: 11, color: "rgba(255,255,255,0.4)", textAlign: "center", marginTop: 4 },
  prompt: { background: "#1b2230", border: "1px solid rgba(79,179,255,0.3)", borderRadius: 14, padding: "10px 12px", marginBottom: 10 },
  promptTitle: { fontWeight: 700, fontSize: 15 },
  promptText: { fontSize: 12, color: "rgba(255,255,255,0.6)", marginTop: 4 },
  promptRow: { display: "flex", gap: 8, marginTop: 10 },
  primary: { flex: 1, background: "#4A90E2", color: "#fff", border: "none", borderRadius: 12, padding: "10px", fontSize: 15, fontWeight: 700 },
  secondary: { flex: 1, background: "rgba(255,255,255,0.07)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: "10px", fontSize: 15, fontWeight: 600 },
  input: { width: "100%", marginTop: 8, background: "#0f141c", color: "#eef2f7", border: "1px solid #2f3747", borderRadius: 10, padding: "9px 10px", fontSize: 16, boxSizing: "border-box" },
  summary: { display: "flex", gap: 14, fontSize: 13, color: "rgba(255,255,255,0.75)", marginTop: 6, flexWrap: "wrap" },
  nameLine: { display: "flex", alignItems: "center", gap: 10, marginTop: 10, fontSize: 13 },
  link: { background: "none", border: "none", color: "#4fb3ff", fontWeight: 700, fontSize: 13, padding: 0 },
  linkMuted: { background: "none", border: "none", color: "rgba(255,255,255,0.5)", fontSize: 13, padding: 0 },
  recenter: { background: glass, color: "#4fb3ff", border: "1px solid rgba(79,179,255,0.4)", borderRadius: 999, padding: "7px 12px", fontSize: 13, fontWeight: 700 },
  bandLine: { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "#ffd88a", marginBottom: 3, cursor: "pointer" },
  bandDot: { width: 8, height: 8, borderRadius: 2, background: "#ffb020", flexShrink: 0 },
  tapChip: { position: "fixed", left: "50%", transform: "translateX(-50%)", top: `calc(${BELOW_HEADER} + 56px)`, zIndex: 31, background: glass,
    color: "#eef2f7", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 999, padding: "7px 14px", fontSize: 13, whiteSpace: "nowrap" },
};
