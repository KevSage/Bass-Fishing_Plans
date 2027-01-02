// src/features/explore/ExploreMap.tsx
//
// Explore, map first (Clarity 2.0, Dec 28 update). One live map; tapping water
// selects it (blue shoreline + the lake drawer, collapsed); tapping land clears it.
// The drawer rises to Lake Home: Tie This On, plan, Fish, history, tools.
//
// State kept apart: the selection here never changes the home water, a plan, the
// Fish session or a catch draft. Selection answers are tokened, so a late answer
// for lake A can't land under lake B. Deselecting sticks while browsing.

import { safeTop } from "@/lib/safe-area";
import { AccountButton } from "@/components/shell/AccountButton";
import contoursUrl from "@/assets/lake-contours.svg";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  carousel, findWater, homeWater, loadMyWaters, remember, saveWater, setHome, useMyWaters, waterKey, type Water,
} from "@/lib/my-waters";
import { catalogToWater, officialToWater, outlineRing, pointInRing, resolveTapLocal, tokens, type CatalogLake } from "@/lib/explore-selection";
import { fetchOfficialWater, fetchOfficialWaterById } from "@/lib/official-water";
import type { Detent } from "@/lib/sheet-snap";
import { getLakesSync } from "@/hooks/useLakes";
import { useMapboxSearch, type MapboxFeature } from "@/hooks/useMapboxSearch";
import { useLakeHome } from "@/lib/lake-home-api";
import { fishAction } from "@/lib/shell-nav";
import { openFishSheet, setExploreChosen } from "@/lib/session/start-flow";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import { useDiscovery } from "@/hooks/useDiscovery";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { raiseAlert, resolveAlert } from "@/lib/alerts";
import { catchRef } from "@/lib/catch-alert";
import { CatchLogModal, createCatchMarkers, removeCatchMarkers, useCatchLog } from "@/components/CatchLog";
import { setFishLayer, useFishLayers } from "@/lib/fish-layers";
import { getCurrentPosition } from "@/lib/platform";
import { heroImageUrl } from "@/lib/static-map";
import { ActivityBadge } from "@/design/ActivityBadge";
import { Arrow, Chevron, Close, Layers, Locate, Pin, Plus, Search, Sonar, Star } from "@/design/icons";
import { HighlightsGallery, HighlightsTile } from "@/features/highlights/Highlights";
import type { ClipItem } from "@/lib/highlights/api";
import { catchesForWater, CatchesBlock, ConditionsStrip, InsightRow, TieThisOnBlock, TodaySheet, WaypointsRow } from "@/features/explore/LakeModules";
import { LureSheet } from "@/features/lures/LureSheet";
import { BuildPlanSheet } from "@/features/plans/BuildPlanSheet";
import { ConditionsPro } from "@/features/conditions/ConditionsPro";
import { useWaypoints } from "@/lib/waypoints";
import { openWaypointList } from "@/lib/map-tools";
import { openCapture } from "@/lib/capture";
import { unsaveWater } from "@/lib/my-waters";
import { LakeSheet } from "@/features/explore/LakeSheet";
import { Overlay } from "@/design/Overlay";
import WaypointsPanel from "@/components/waypoints/WaypointsPanel";
import { CatchPeekHost, showCatchPeek } from "@/components/CatchPeek";
import { onCatchPin } from "@/lib/pin-hold";
import { skyOf } from "@/lib/insights/engine";
import { seasonOf } from "@/lib/insights/journey";
import { waypointAt } from "@/components/waypoints/waypoint-layers";
import { ZoomPill } from "@/features/explore/ZoomPill";
import { levelText, useLakeDepth } from "@/features/explore/useLakeDepth";
import { MAP_STYLES, mapStyleIndex, saveMapStyle } from "@/lib/map-style";
import { markLakeSubpage, takeLakeSubpage } from "@/lib/explore-return";

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const CURATED_MIN_POINTS = 60;   // same rule as the server (services/my_waters.py)
const STYLES = MAP_STYLES.map((s) => s.url);
const CAM_KEY = "bc_explore_camera";          // sessionStorage: where the map was
const CLEARED_KEY = "bc_explore_cleared";     // sessionStorage: the angler cleared the selection
const DETENT_KEY = "bc_explore_detent";       // sessionStorage: drawer height, restored on return from a lake sub-page
const SRC = "c2-selected-water";

type Sel =
  | { kind: "water"; water: Water; key: string }
  | { kind: "pending"; lat: number; lng: number }
  | { kind: "unknown"; lat: number; lng: number; label: string | null };

const place = (w: Water) => [w.city, w.state].filter(Boolean).join(", ");
const ss = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* */ } },
};

function isWaterFeature(f: mapboxgl.MapboxGeoJSONFeature): boolean {
  if (f.sourceLayer === "water") return true;
  return (f.layer?.id || "").toLowerCase().includes("water") || (f.sourceLayer || "").toLowerCase().includes("water");
}

function ringGeoJSON(outline: number[][]): GeoJSON.Feature<GeoJSON.Polygon> {
  const c = outline.slice();
  if (c.length && (c[0][0] !== c[c.length - 1][0] || c[0][1] !== c[c.length - 1][1])) c.push(c[0]);
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [c] } };
}

function drawSelection(map: mapboxgl.Map, outline: number[][] | null) {
  try {
    const data: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: outline && outline.length >= 3 ? [ringGeoJSON(outline)] : [] };
    const src = map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined;
    if (src) { src.setData(data); return; }
    map.addSource(SRC, { type: "geojson", data });
    map.addLayer({ id: `${SRC}-fill`, type: "fill", source: SRC, paint: { "fill-color": "#38BDF8", "fill-opacity": 0.1 } });
    map.addLayer({ id: `${SRC}-glow`, type: "line", source: SRC, paint: { "line-color": "#38BDF8", "line-width": 10, "line-opacity": 0.35, "line-blur": 6 } });
    map.addLayer({ id: `${SRC}-line`, type: "line", source: SRC, paint: { "line-color": "#5AC8FA", "line-width": 2.8 } });
  } catch {
    /* style still loading: drawn again on style.load */
  }
}

/** Frame a water above the drawer, never zooming in past street level or way out. */
/** The water's extent: its box, else its outline, else null. */
function waterBounds(w: Water): [[number, number], [number, number]] | null {
  const b = w.bbox;
  if (b && b.length === 4 && b.every(Number.isFinite)) return [[b[0], b[1]], [b[2], b[3]]];
  const ring = outlineRing(w.outline);
  if (ring.length < 3) return null;
  let W = Infinity, S = Infinity, E = -Infinity, N = -Infinity;
  for (const p of ring) { W = Math.min(W, p.lng); E = Math.max(E, p.lng); S = Math.min(S, p.lat); N = Math.max(N, p.lat); }
  return [[W, S], [E, N]];
}

const FRAME_TOP = 100;     // below Saved / Activity, from the top of the screen's safe area
const FRAME_RIGHT = 84;    // the zoom pill
const FRAME_MAX_ZOOM = 15;
const RAIL_H = 220;        // the zoom rail's height

/**
 * Fit the water inside the visible map: below the title row, above the sheet (whose top is
 * `visibleBottom` px from the map's top) and clear of the zoom pill. cameraForBounds sizes the
 * zoom for the padding but centers on the box, so the center is moved with a one-off offset
 * (padding would stick to the camera and skew Locate later).
 * onlyZoomIn: a tap on the map zooms in to a small lake but never pulls back from one you're in.
 */
function frame(map: mapboxgl.Map, w: Water, visibleBottom: number, opts: { animate?: boolean; onlyZoomIn?: boolean } = {}) {
  const h = map.getContainer().clientHeight;
  const pad = { top: safeTop() + FRAME_TOP, bottom: Math.max(24, h - visibleBottom + 16), left: 24, right: FRAME_RIGHT };
  const offset: [number, number] = [Math.round((pad.left - pad.right) / 2), Math.round((pad.top - pad.bottom) / 2)];
  const duration = opts.animate === false ? 0 : 700;
  const b = waterBounds(w);
  let center: [number, number] | null = null;
  let zoom: number | null = null;
  if (b) {
    const cam = map.cameraForBounds(b, { padding: pad, maxZoom: FRAME_MAX_ZOOM });
    if (cam?.center && cam.zoom != null) {
      const c = mapboxgl.LngLat.convert(cam.center);
      center = [c.lng, c.lat];
      zoom = cam.zoom;
    }
  }
  if (!center && w.lat != null && w.lng != null) {
    center = [w.lng, w.lat];
    zoom = 13.5;              // no extent known: a lake-sized view (was "never zoom out")
  }
  if (!center || zoom == null) return;
  if (opts.onlyZoomIn && zoom <= map.getZoom() + 0.5) return;
  map.easeTo({ center, zoom, offset, duration, essential: true });
}

/** A waypoint belongs to this water when it's inside the outline, else inside its box, else near its center. */
function onWater(p: { lat: number; lng: number; lake_id?: string | null }, w: Water): boolean {
  if (p.lake_id && p.lake_id === w.lake_id) return true;
  const ring = outlineRing(w.outline);
  if (ring.length >= 3) return pointInRing(p, ring);
  const b = w.bbox;
  if (b && b.length === 4) return p.lng >= b[0] - 0.003 && p.lng <= b[2] + 0.003 && p.lat >= b[1] - 0.003 && p.lat <= b[3] + 0.003;
  if (w.lat == null || w.lng == null) return false;
  const dy = (p.lat - w.lat) * 111, dx = (p.lng - w.lng) * 111 * Math.cos((w.lat * Math.PI) / 180);
  return Math.sqrt(dx * dx + dy * dy) < 1.5;
}

export function ExploreMap({ initialDetent = "collapsed" }: { initialDetent?: Detent } = {}) {
  const navigate = useNavigate();
  const s = useMyWaters();
  const discovery = useDiscovery();
  const catchLog = useCatchLog(null, { disableListView: true });
  const catches = catchLog.entries;
  const layers = useFishLayers();   // the Catches layer is shared with Fish Mode
  const { status } = useMemberStatus();
  const pro = !!status?.is_member;
  const session = useSession();
  const fishing = sessionRunning(session) && !session.preview;

  const box = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const tok = useRef(tokens());
  // Returning from the lake's own page (Lake Builder, import) keeps the drawer where it was; any
  // other return (a plan, Insights, Account...) opens the lake collapsed: weather only, pull up for more.
  const fromSubpage = useRef<boolean | null>(null);
  if (fromSubpage.current === null) fromSubpage.current = takeLakeSubpage();
  const firstDetent = useRef<Detent>(fromSubpage.current ? ((ss.get(DETENT_KEY) as Detent | null) || initialDetent) : initialDetent);
  const [ready, setReady] = useState(false);
  const [gallery, setGallery] = useState<ClipItem[] | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [detent, setDetentState] = useState<Detent>(firstDetent.current);
  const setDetent = useCallback((d: Detent) => { setDetentState(d); ss.set(DETENT_KEY, d); }, []);
  const [panel, setPanel] = useState<null | "search" | "lakes" | "nearby" | "layers" | "saved">(null);
  const [lureId, setLureId] = useState<string | null>(null);
  const [sheetY, setSheetY] = useState<number | null>(null);
  const { waypoints } = useWaypoints();
  const [today, setToday] = useState(false);
  const [busy, setBusy] = useState(false);
  const [styleIdx, setStyleIdx] = useState(mapStyleIndex);
  const sheetTop = useRef<number | null>(null);
  const userMoved = useRef(false);   // the angler panned or zoomed since choosing the lake
  const savedRef = useRef<Water[]>([]);
  savedRef.current = useMemo(() => [...s.saved, ...s.temporary.map((t) => t.water)], [s.saved, s.temporary]);
  const outlineRef = useRef<number[][] | null>(null);

  useEffect(() => { void loadMyWaters(); }, []);

  // Depth chart of the selected water (Layers > Depth); with it on, a tap on the water is a depth
  const depth = useLakeDepth(mapRef.current, ready, sel?.kind === "water" ? sel.water : null);
  const depthTap = useRef(depth.tap);
  depthTap.current = depth.tap;

  // ---- selection
  const showOutline = useCallback((outline: number[][] | null) => {
    outlineRef.current = outline;
    if (mapRef.current) drawSelection(mapRef.current, outline);
  }, []);

  const select = useCallback((w: Water, opts: { frame?: boolean; at?: { lat: number; lng: number } } = {}) => {
    const t = tok.current.next();
    const key = waterKey(w);
    setSel({ kind: "water", water: w, key });
    setDetent(firstDetent.current);
    // Every selection opens collapsed: name, place and conditions; pull up for Tie this on and the
    // fishing actions (Kevin, Jan 1 2027: opening at the middle height showed too much).
    firstDetent.current = "collapsed";
    ss.set(CLEARED_KEY, null);
    remember(w);
    showOutline(w.outline && w.outline.length >= 3 ? w.outline : null);
    const map = mapRef.current;
    userMoved.current = false;
    if (opts.frame && map) frame(map, w, sheetTop.current ?? (box.current?.clientHeight || 600) - 200);
    // Index lakes (search results, saved USGS waters) may have no outline in hand yet
    const gnis = w.lake_key?.startsWith("gnis:") ? w.lake_key.slice(5) : null;
    if (!(w.outline && w.outline.length >= 3) && gnis) {
      void fetchOfficialWaterById(gnis).then((o) => {
        if (o && tok.current.current(t)) showOutline(o.anchors.map((a) => [a.lng, a.lat]));
      });
    } else if (opts.at && w.lake_type === "known" && !((w.outline?.length ?? 0) >= CURATED_MIN_POINTS)) {
      // A catalog lake with a rough trace (a few points): draw the official shoreline under the
      // tap when there is one; the lake stays the same. Your own lakes and detailed traces
      // (60+ points, like a hand-drawn 500-point shoreline) are drawn as traced.
      void fetchOfficialWater(opts.at.lat, opts.at.lng).then((o) => {
        if (o && tok.current.current(t)) showOutline(o.anchors.map((a) => [a.lng, a.lat]));
      });
    }
  }, [showOutline]);

  const clear = useCallback(() => {
    tok.current.next();
    setSel(null);
    setToday(false);
    ss.set(CLEARED_KEY, "1");
    showOutline(null);
  }, [showOutline]);

  // ---- map
  useEffect(() => {
    if (!el.current || !TOKEN || mapRef.current) return;
    mapboxgl.accessToken = TOKEN;
    let cam: { center: [number, number]; zoom: number } | null = null;
    try { cam = JSON.parse(ss.get(CAM_KEY) || "null"); } catch { /* */ }
    const m = new mapboxgl.Map({
      container: el.current,
      style: STYLES[styleIdx],
      center: cam?.center || [-84.39, 33.75],
      zoom: cam?.zoom ?? 6,
      attributionControl: false,
      pitchWithRotate: false,
    });
    m.dragRotate.disable();
    m.touchZoomRotate.disableRotation();
    mapRef.current = m;
    if (import.meta.env.DEV) (window as any).__xmap = m;     // dev: lets the browser harness tap real coordinates
    m.on("load", () => setReady(true));
    const moved = (e: any) => { if (e?.originalEvent) userMoved.current = true; };   // gestures only
    m.on("dragstart", moved);
    m.on("zoomstart", moved);
    m.on("style.load", () => drawSelection(m, outlineRef.current));
    m.on("moveend", () => {
      const c = m.getCenter();
      ss.set(CAM_KEY, JSON.stringify({ center: [c.lng, c.lat], zoom: m.getZoom() }));
    });
    return () => { m.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Taps: saved outline → traced catalog lake → official water → unrecognized; land clears
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    const onClick = (e: mapboxgl.MapMouseEvent) => {
      // A waypoint owns its tap (WaypointsPanel). A catch pin doesn't: it opens on a hold, so a tap is for the map
      if (waypointAt(m, e.point)) return;
      const p = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      if (depthTap.current(p.lng, p.lat)) return;
      const local = resolveTapLocal(p, savedRef.current, getLakesSync() as CatalogLake[]);
      if (local) {
        select(local, { at: p });
        frame(m, local, sheetTop.current ?? m.getContainer().clientHeight - 200, { onlyZoomIn: true });
        return;
      }
      const feats = m.queryRenderedFeatures(e.point);
      const water = feats.find(isWaterFeature);
      if (!water) { if (!onCatchPin(e)) clear(); return; }   // a stray tap on a pin never closes the lake
      const t = tok.current.next();
      setSel({ kind: "pending", ...p });
      setDetent("collapsed");
      showOutline(null);
      const label = (water.properties?.name as string | undefined) || null;
      void fetchOfficialWater(p.lat, p.lng).then((o) => {
        if (!tok.current.current(t)) return;
        if (o) {
          const w = officialToWater(o, savedRef.current);
          tok.current.next();          // select() takes a fresh token
          select(o.name ? w : { ...w, name: label || w.name });
          frame(m, w, sheetTop.current ?? m.getContainer().clientHeight - 200, { onlyZoomIn: true });
        } else {
          setSel({ kind: "unknown", ...p, label });
        }
      });
    };
    m.on("click", onClick);
    return () => { m.off("click", onClick); };
  }, [ready, select, clear, showOutline]);

  const started = useRef(false);    // the start water was chosen (or a catch focus replaced it)

  // Catch pins: every catch with its own position (none for catches saved without one).
  // Press and hold shows the catch (lib/pin-hold.ts). The Catches layer (Layers) hides them; nothing stored changes.
  const pins = useRef<mapboxgl.Marker[]>([]);
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    removeCatchMarkers(pins.current);
    pins.current = [];
    if (!layers.catches) return;
    const placed = catches.filter((c) => c.source !== "demo" && c.catchLat != null && c.catchLng != null &&
      !(c.catchLat === 0 && c.catchLng === 0));
    pins.current = createCatchMarkers(m, placed, { onHold: showCatchPeek, onRelease: () => showCatchPeek(null), onOpen: (entry) => catchLog.showDetail(entry) });
    return () => { removeCatchMarkers(pins.current); pins.current = []; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, catches, layers.catches]);

  // "View on Map" from a catch (Insights): open on its water, collapsed, at the catch
  const location = useLocation();
  const focused = useRef<string | null>(null);
  useEffect(() => {
    const f = (location.state as any)?.focusCatch;
    const m = mapRef.current;
    if (!f || !m || !ready || !(s.loaded || s.offline)) return;
    if (focused.current === location.key) return;                   // selecting below changes `s`: run once
    focused.current = location.key;
    navigate(location.pathname, { replace: true, state: null });
    started.current = true;                                         // the catch wins over the start water
    const name = String(f.lake || "").trim().toLowerCase();
    const w = name ? carousel(s).find((x) => x.name.trim().toLowerCase() === name) : null;
    if (w) {
      firstDetent.current = "collapsed";
      select(w);
    }
    m.flyTo({ center: [f.lng, f.lat], zoom: Math.max(m.getZoom(), 15.5), duration: 900, essential: true });
  }, [location.state, location.key, ready, s, select, navigate, location.pathname]);

  // Start: the water Explore was last on (or Lake Builder just saved), else home — unless
  // the angler cleared the selection this session. Opens collapsed.
  useEffect(() => {
    if (started.current || !(s.loaded || s.offline)) return;
    started.current = true;
    if (ss.get(CLEARED_KEY)) return;
    const w = findWater(s.currentKey, s) || homeWater(s);
    if (!w) return;
    if (!fromSubpage.current) firstDetent.current = "collapsed";   // re-entering Explore: the general lake view
    select(w);
    if (mapRef.current) frame(mapRef.current, w, (box.current?.clientHeight || 600) - 200, { animate: false });   // collapsed drawer ~200 px; refined when it settles
  }, [s, select]);

  // Map style (Layers)
  const pickStyle = (i: number) => {
    setStyleIdx(i);
    saveMapStyle(i);
    mapRef.current?.setStyle(STYLES[i]);
  };

  const locate = async () => {
    try {
      const pos = await getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
      mapRef.current?.easeTo({ center: [pos.longitude, pos.latitude], zoom: Math.max(mapRef.current.getZoom(), 12), duration: 800 });
    } catch {
      raiseAlert({ id: "locate", kind: "blocked", title: "Location is off", sub: "Search for a water or move the map." });
    }
  };

  // The sheet settled at a new height: keep the whole lake in view above it, unless the
  // angler has moved the map since choosing the lake (then their view stays). Expanded
  // covers the map, so nothing moves. (This used to re-center on the lake's point without a
  // zoom, which cancelled the framing animation: picking a lake while zoomed in elsewhere
  // left the map zoomed in on part of it.)
  const onVisibleTop = useCallback((y: number, d: Detent) => {
    sheetTop.current = y;
    setSheetY(y);
    const m = mapRef.current;
    if (!m || d === "expanded" || sel?.kind !== "water" || userMoved.current) return;
    frame(m, sel.water, y);
  }, [sel]);

  // ---- data for the drawer
  const water = sel?.kind === "water" ? sel.water : null;
  const home = useLakeHome(water ? waterKey(water) : null, water?.name || "", water?.lat, water?.lng);
  const mine = useMemo(() => (water ? catchesForWater(catches, water.lake_key, water.name) : []), [catches, water]);
  const savedRec = water ? s.saved.find((x) => waterKey(x) === waterKey(water)) : undefined;
  const here = useMemo(() => (water ? waypoints.filter((p) => onWater(p, water)) : []), [waypoints, water]);
  const live = !!home.data && !home.error;
  // The account button rides above the zoom rail when there's room between the rail and the
  // top controls (short screens: it moves under Activity instead).
  const railBottom = sel && sheetY != null ? sheetY - 12 : (box.current?.clientHeight || 0) - 20;
  const acctOnRail = railBottom - RAIL_H - 54 >= safeTop() + 108;
  const fitLake = () => {
    if (!water || !mapRef.current) return;
    userMoved.current = false;
    frame(mapRef.current, water, sheetTop.current ?? (box.current?.clientHeight || 600) - 400);
  };
  const viewCatches = () => navigate("/insights", { state: { lake: water?.name } });
  const openWaypoints = () => openWaypointList();   // waypoints open on this map (Dec 31: never the old map)
  const isHome = !!savedRec?.is_home;

  const run = async (fn: () => Promise<void>, fail: string) => {
    setBusy(true);
    try { await fn(); resolveAlert("water"); } catch (e: any) {
      setPanel(null);      // the drawer says it, with Retry
      if (e?.code === "limit") raiseAlert({ id: "water", kind: "blocked", title: "Free accounts can save one water", sub: "Upgrade to Pro to save more." });
      else raiseAlert({ id: "water", kind: "failed", title: fail, retry: () => void run(fn, fail) });
    } finally { setBusy(false); }
  };

  const item = water ? { ...(savedRec || water), key: waterKey(water), kind: savedRec ? (isHome ? "home" : "saved") : "temporary" } as const : null;
  const [building, setBuilding] = useState(false);
  const onPlan = () => { if (water) setBuilding(true); };
  const onFish = () => {
    if (fishing) { const a = fishAction(true); navigate(a.path, { state: a.state }); return; }
    openFishSheet(water && water.lat != null && water.lng != null ? { name: water.name, lat: water.lat, lng: water.lng } : null);
  };

  // The Fish tab offers the selected lake first
  useEffect(() => {
    setExploreChosen(water && water.lat != null && water.lng != null ? { name: water.name, lat: water.lat, lng: water.lng } : null);
    return () => setExploreChosen(null);
  }, [water]);

  // "Choose another lake" from the Fish sheet lands on Explore with search open
  useEffect(() => {
    if ((location.state as any)?.openSearch) setPanel("search");
  }, [location.state]);

  const addInBuilder = (lat: number, lng: number, label: string | null) => {
    markLakeSubpage();
    navigate("/lake-builder", { state: { mode: "add", lat, lng, suggestedName: label || "", returnTo: "/explore" } });
  };

  return (
    <div className="c2 c2-xmap" ref={box}>
      <h1 className="c2-visually-hidden">Explore</h1>
      <div ref={el} className="c2-xmap__map" />
      {/* No header on Explore: a short fade keeps the system status icons readable */}
      <div className="c2-xmap__scrim" aria-hidden />
      {!TOKEN && <div className="c2-page c2-muted" style={{ paddingTop: 40 }}>The map needs a Mapbox token.</div>}

      {/* No selection: search and the two shortcuts */}
      {!sel && (
        <div className="c2-xmap__top">
          <button className="c2-xmap__search" onClick={() => setPanel("search")}><Search /> <span>Search waters</span></button>
          <div className="c2-xmap__chips">
            <button className="c2-glass-chip" onClick={() => setPanel("lakes")}><Star filled size={16} color="var(--blue)" /> My Lakes</button>
            <button className="c2-glass-chip" onClick={() => setPanel("nearby")}><Pin size={17} color="var(--blue)" /> Nearby Waters</button>
          </div>
        </div>
      )}

      {/* Selected: save / home on the map, the activity label beside it */}
      {water && detent !== "expanded" && (
        <div className="c2-xmap__save">
          {isHome ? (
            <span className="c2-chip c2-chip--home"><Star filled size={15} /> Home water</span>
          ) : savedRec ? (
            <button className="c2-chip c2-chip--action" onClick={() => setPanel("saved")} aria-label="Saved. Options"><Star filled size={15} /> Saved</button>
          ) : (
            <button className="c2-chip c2-chip--action" disabled={busy} onClick={() => run(() => saveWater(water), "Couldn't save this water")}
              aria-label="Save to My Lakes"><Star size={15} /> {busy ? "Saving…" : "Save"}</button>
          )}
        </div>
      )}
      {water && home.data && detent !== "expanded" && (
        <div className="c2-xmap__badge"><ActivityBadge label={home.data.activity.label} onClick={() => setToday(true)} /></div>
      )}

      {(!sel || detent === "collapsed") ? (
        <div className="c2-xmap__controls" style={sel && sheetY != null ? { bottom: (box.current?.clientHeight || 0) - sheetY + 12 } : undefined}>
          {acctOnRail && <AccountButton className="c2-xmap__acct c2-glass" />}
          <ZoomPill map={mapRef.current} onLayers={() => setPanel("layers")} onLocate={locate} onFit={water ? fitLake : undefined} />
        </div>
      ) : null}
      {detent !== "expanded" && !((!sel || detent === "collapsed") && acctOnRail) && (
        // Rail hidden (sheet up) or no room above it: the account button sits under Activity
        <div className="c2-xmap__accttop"><AccountButton className="c2-xmap__acct c2-glass" /></div>
      )}

      {sel && (
        <LakeSheet
          detent={detent}
          onDetent={setDetent}
          label={water ? `${water.name} details` : "Selected water"}
          onVisibleTop={onVisibleTop}
          onCatch={(ref) => { const e = catches.find((x) => catchRef(x) === ref || x.id === ref); if (e) catchLog.showDetail(e); }}
          header={
            sel.kind === "water" ? (
              <div className="c2-sheet2__header">
                {/* The lake's identity, with decorative contour rings behind it (not depth data) */}
                <div className="c2-lakeid">
                  <div className="c2-lakeart" aria-hidden><img src={contoursUrl} alt="" draggable={false} /></div>
                  <div className="c2-lakeid__content">
                    <div className="c2-row-between" style={{ alignItems: "flex-start", gap: 10 }}>
                      <button className="c2-sheet2__name" onClick={() => setPanel("lakes")} aria-haspopup="dialog"
                        aria-label={`${sel.water.name}. Open My Lakes`}>
                        {sel.water.name}<Chevron size={20} />
                      </button>
                      <button className="c2-icon-btn" onClick={clear} aria-label="Close lake"><Close /></button>
                    </div>
                    <div className="c2-sheet2__place">
                      <span>{place(sel.water) || (sel.water.acres ? `${Math.round(sel.water.acres).toLocaleString()} acres` : "")}</span>
                      {live && <span className="c2-live" aria-label="Live conditions">● LIVE</span>}
                    </div>
                  </div>
                </div>
                <ConditionsStrip data={home.data} loading={home.loading} error={home.error} onMore={() => setToday(true)} />
              </div>
            ) : sel.kind === "pending" ? (
              <div className="c2-sheet2__header"><div className="c2-sheet2__name">Finding this water…</div>
                <div className="c2-sheet2__place">Checking the official lake records</div></div>
            ) : (
              <div className="c2-sheet2__header">
                <div className="c2-row-between">
                  <div className="c2-sheet2__name">{sel.label || "Unnamed water"}</div>
                  <button className="c2-icon-btn" onClick={clear} aria-label="Close"><Close /></button>
                </div>
                <div className="c2-sheet2__place">Not in the official lake records yet</div>
                <button className="c2-btn c2-btn--primary" style={{ marginTop: 10 }} onClick={() => addInBuilder(sel.lat, sel.lng, sel.label)}>
                  <Plus /> Add this water
                </button>
              </div>
            )
          }
        >
          {water && item && (
            <div className="c2-stack" style={{ paddingTop: 4 }}>
              <TieThisOnBlock data={home.data} onOpen={setLureId} lakeKey={waterKey(water)} />
              <div style={{ display: "flex", gap: 10 }} data-sheet-middle-end>
                <button className="c2-btn c2-btn--outline" onClick={onPlan}>Build a plan</button>
                <button className="c2-btn c2-btn--primary" onClick={onFish}>{fishing ? "Back to fishing" : "Start fishing"} <Arrow /></button>
              </div>
              <InsightRow catches={mine} pro={pro} onOpen={viewCatches} />
              {mine.length > 0 && (() => {
                const sky = skyOf(home.data?.weather?.sky_condition || home.data?.weather?.description || null);
                const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
                const q = { lake: (water.lake_key || water.name || "").toLowerCase(), lakeName: water.name, season: seasonOf(today).name, sky: sky ? [sky] : null, label: "Today", from: "explore" as const };
                return (
                  <button className="c2-simcard" onClick={() => navigate("/insights", { state: { similar: q } })}>
                    <span className="c2-lib__eyebrow" style={{ margin: 0 }}>Similar days · Pro</span>
                    <strong>Your catches here on days like today</strong>
                    <span>{q.season}{sky ? ` · ${sky}` : ""}</span>
                    <Chevron size={18} />
                  </button>
                );
              })()}
              <CatchesBlock catches={mine} onViewAll={viewCatches} onImport={() => openCapture("library")} />
              <HighlightsTile lakeKey={waterKey(water)} onSeeAll={setGallery} />
              <WaypointsRow count={here.length} onOpen={openWaypoints} onSave={openWaypoints} />
            </div>
          )}
        </LakeSheet>
      )}

      {building && water && <BuildPlanSheet water={water} home={home.data} onClose={() => setBuilding(false)} />}
      {today && home.data && (home.data.hourly_locked || !home.data.hourly
        ? <Overlay><TodaySheet data={home.data} onClose={() => setToday(false)} /></Overlay>
        : <ConditionsPro data={home.data} lakeName={water?.name || ""} onClose={() => setToday(false)} />)}
      <WaypointsPanel map={mapRef.current} mapReady={ready} inSession={false} lake={water ? { name: water.name, spots: here } : null} />
      <CatchPeekHost />
      <CatchLogModal {...catchLog} disableListView
        onFlyToLocation={(lat, lng) => { catchLog.close(); mapRef.current?.flyTo({ center: [lng, lat], zoom: Math.max(mapRef.current.getZoom(), 15.5), duration: 800 }); }} />
      {gallery && <HighlightsGallery items={gallery} title={`${water?.name || "Lake"} highlights`} onClose={() => setGallery(null)} />}
      {lureId && <Overlay><LureSheet lureId={lureId} onClose={() => setLureId(null)}
        onLibrary={() => { setLureId(null); navigate("/lure-library"); }} /></Overlay>}
      {panel === "layers" && (
        <Panel title="Map" onClose={() => setPanel(null)} compact>
          <div className="c2-micro" style={{ margin: "4px 0 6px" }}>Style</div>
          <div className="c2-seg" role="radiogroup" aria-label="Map style">
            {MAP_STYLES.map(({ label }, i) => (
              <button key={label} role="radio" aria-checked={i === styleIdx} className={i === styleIdx ? "is-on" : ""} onClick={() => pickStyle(i)}>{label}</button>
            ))}
          </div>
          {water && depth.chart && (
            <button className="c2-list-row" role="switch" aria-checked={depth.on} style={{ marginTop: 10 }} onClick={() => depth.setOn(!depth.on)}>
              <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ display: "block" }}>Depth</span>
                <span className="c2-list-row__sub" style={{ display: "block" }}>{depth.chart.survey}</span>
                {depth.on && <span className="c2-list-row__sub" role="status" style={{ display: "block" }}>
                  {depth.state === "failed" ? "Couldn't load the depth chart. Check your connection."
                    : depth.state !== "ready" ? "Loading…" : ["Tap the water for depth", levelText(depth.chart, depth.level)].filter(Boolean).join(" · ")}
                </span>}</span>
              <span className={`c2-switch${depth.on ? " is-on" : ""}`} aria-hidden><span /></span>
            </button>
          )}
          {water && depth.checked && !depth.chart && (
            <div className="c2-list-row" style={{ marginTop: 10 }}>
              <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ display: "block" }}>Depth</span>
                <span className="c2-list-row__sub">{depth.known ? `No depth chart for ${water.name} yet` : "Couldn't check for a depth chart. Check your connection."}</span></span>
            </div>
          )}
          <button className="c2-list-row" role="switch" aria-checked={layers.catches} style={{ marginTop: water && depth.checked ? -1 : 10 }}
            onClick={() => setFishLayer("catches", !layers.catches)}>
            <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ display: "block" }}>Catches</span>
              <span className="c2-list-row__sub">Pins for your catches with a location</span></span>
            <span className={`c2-switch${layers.catches ? " is-on" : ""}`} aria-hidden><span /></span>
          </button>
          {discovery && water && savedRec && (
            <button className="c2-list-row" style={{ marginTop: 10 }} onClick={() => { setPanel(null); markLakeSubpage(); navigate(`/depth/import?lake=${encodeURIComponent(waterKey(water))}`); }}>
              <Sonar />
              <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ display: "block" }}>Map the bottom of {water.name}</span>
                <span className="c2-list-row__sub">Add fishfinder data · review your scans</span></span>
              <Chevron color="var(--muted)" />
            </button>
          )}
        </Panel>
      )}
      {panel === "saved" && water && savedRec && (
        <Panel title={water.name} onClose={() => setPanel(null)} compact>
          <button className="c2-list-row" disabled={busy} onClick={() => run(async () => { await setHome(savedRec); setPanel(null); }, "Couldn't change your home water")}>
            <Star size={22} />
            <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ display: "block" }}>Make this my home water</span>
              <span className="c2-list-row__sub">Explore opens here</span></span>
          </button>
          <button className="c2-list-row" disabled={busy} onClick={() => run(async () => { await unsaveWater(savedRec); setPanel(null); }, "Couldn't remove this water")}>
            <Close size={22} />
            <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ display: "block" }}>Remove from My Lakes</span>
              <span className="c2-list-row__sub">Your catches, plans and waypoints here stay</span></span>
          </button>
        </Panel>
      )}

      {panel === "search" && (
        <SearchPanel saved={carousel(s)} recent={s.recent} onClose={() => setPanel(null)}
          onPick={(w) => { setPanel(null); select(w, { frame: true }); }}
          onPlace={(c) => { setPanel(null); mapRef.current?.easeTo({ center: c, zoom: 11, duration: 800 }); }} />
      )}
      {panel === "lakes" && (
        <MyLakesPanel waters={carousel(s)} current={sel?.kind === "water" ? sel.key : null} onClose={() => setPanel(null)}
          onPick={(w) => { setPanel(null); select(w, { frame: true }); }}
          onSearch={() => setPanel("search")} />
      )}
      {panel === "nearby" && (
        <NearbyPanel map={mapRef.current} saved={savedRef.current} onClose={() => setPanel(null)}
          onPick={(w) => { setPanel(null); select(w, { frame: true }); }} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ panels

function Thumb({ w }: { w: Water }) {
  const src = heroImageUrl({ bbox: w.bbox, lat: w.lat, lng: w.lng, outline: w.outline || null, size: "112x112@2x", padding: "10" });
  return <span className="c2-thumb">{src && <img src={src} alt="" loading="lazy" />}</span>;
}

function WaterRow({ w, tag, sub, onPick }: { w: Water; tag?: string | null; sub?: string | null; onPick: () => void }) {
  return (
    <button className="c2-list-row c2-list-row--water" onClick={onPick}>
      <Thumb w={w} />
      <span className="c2-list-row__body">
        <span className="c2-list-row__title" style={{ display: "block" }}>{w.name}</span>
        <span className="c2-list-row__sub">{[tag, sub ?? place(w)].filter(Boolean).join(" · ")}</span>
      </span>
      <Chevron color="var(--muted)" />
    </button>
  );
}

function Panel({ title, onClose, children, compact }: { title: string; onClose: () => void; children: React.ReactNode; compact?: boolean }) {
  return (
    <Overlay>
    <div role="dialog" aria-label={title} className="c2-sheet-backdrop" onClick={onClose}>
      <div className={`c2-sheet${compact ? "" : " c2-sheet--tall"}`} onClick={(e) => e.stopPropagation()}>
        <div className="c2-row-between" style={{ marginBottom: 6 }}>
          <div className="c2-sheet__title" style={{ margin: 0 }}>{title}</div>
          <button className="c2-icon-btn" onClick={onClose} aria-label={`Close ${title}`}><Close /></button>
        </div>
        {children}
      </div>
    </div>
    </Overlay>
  );
}

function MyLakesPanel({ waters, current, onClose, onPick, onSearch }: {
  waters: ReturnType<typeof carousel>; current: string | null; onClose: () => void; onPick: (w: Water) => void; onSearch: () => void;
}) {
  const list = waters.filter((w) => w.kind !== "temporary");
  return (
    <Panel title="My Lakes" onClose={onClose}>
      {list.length === 0 ? (
        <div className="c2-stack" style={{ padding: "8px 0" }}>
          <p className="c2-muted" style={{ lineHeight: 1.45, margin: 0 }}>No saved lakes yet. Search for one, or tap a lake on the map and save it.</p>
          <button className="c2-btn c2-btn--primary" onClick={onSearch}><Search size={18} /> Search waters</button>
        </div>
      ) : list.map((w) => (
        <WaterRow key={w.key} w={w} tag={w.kind === "home" ? "Home water" : w.key === current ? "Selected" : null} onPick={() => onPick(w)} />
      ))}
    </Panel>
  );
}

function featureToWater(f: MapboxFeature, saved: Water[]): Water | null {
  const pr = f.properties || {};
  const [lng, lat] = f.center;
  if (pr.customLakeId) {
    return saved.find((w) => w.lake_type === "custom" && w.lake_id === pr.customLakeId)
      || { lake_type: "custom", lake_id: pr.customLakeId, lake_key: `custom:${pr.customLakeId}`, name: f.text, lat, lng };
  }
  if (pr.gnisId) {
    return saved.find((w) => w.lake_key === `gnis:${pr.gnisId}`) || {
      lake_type: "usgs", lake_id: pr.gnisId, lake_key: `gnis:${pr.gnisId}`, name: f.text, lat, lng,
      state: pr.state ?? null, bbox: pr.bbox ?? null, acres: pr.acres ?? null, has_outline: true,
    };
  }
  if (f.place_type?.includes("place")) return null;
  const c = (getLakesSync() as CatalogLake[]).find((l) => l.name === f.text &&
    Math.abs(l.latitude - lat) < 0.05 && Math.abs(l.longitude - lng) < 0.05);
  return c ? catalogToWater(c, saved) : null;
}

function SearchPanel({ saved, recent, onClose, onPick, onPlace }: {
  saved: ReturnType<typeof carousel>; recent: Water[]; onClose: () => void;
  onPick: (w: Water) => void; onPlace: (c: [number, number]) => void;
}) {
  const [q, setQ] = useState("");
  const { results, loading, search, clear } = useMapboxSearch();
  useEffect(() => {
    const t = setTimeout(() => (q.trim().length >= 2 ? void search(q) : clear()), 220);
    return () => clearTimeout(t);
  }, [q, search, clear]);
  // Before typing: home, then waters actually visited (recent), then the rest saved — no duplicates
  const suggestions = useMemo(() => {
    const seen = new Set<string>();
    const out: { w: Water; tag: string | null }[] = [];
    const add = (w: Water, tag: string | null) => { const k = waterKey(w); if (!seen.has(k)) { seen.add(k); out.push({ w, tag }); } };
    saved.filter((w) => w.kind === "home").forEach((w) => add(w, "Home water"));
    recent.slice(0, 6).forEach((w) => add(w, "Recent"));
    saved.filter((w) => w.kind === "saved").forEach((w) => add(w, "Saved"));
    return out;
  }, [saved, recent]);
  const all = [...saved, ...recent];
  return (
    <Panel title="Search waters" onClose={onClose}>
      <label className="c2-search-field">
        <Search size={18} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Lake, reservoir or town" aria-label="Search waters" />
      </label>
      {q.trim().length < 2 ? (
        suggestions.length ? suggestions.map(({ w, tag }) => <WaterRow key={waterKey(w)} w={w} tag={tag} onPick={() => onPick(w)} />)
          : <p className="c2-caption" style={{ padding: "8px 2px" }}>Type a lake name, or a town to move the map there.</p>
      ) : (
        <>
          {loading && !results.length && <p className="c2-caption" style={{ padding: "8px 2px" }}>Searching…</p>}
          {!loading && !results.length && (
            <p className="c2-caption" style={{ padding: "8px 2px" }}>No match. Close search and tap the water on the map to add it.</p>
          )}
          {results.map((f) => {
            const w = featureToWater(f, all);
            return (
              <button key={f.id} className="c2-list-row" onClick={() => (w ? onPick(w) : onPlace(f.center))}>
                {w ? <Pin size={20} color="var(--blue)" /> : <MapIconish />}
                <span className="c2-list-row__body">
                  <span className="c2-list-row__title" style={{ display: "block" }}>{f.text}</span>
                  <span className="c2-list-row__sub">{f.place_name}</span>
                </span>
                <Chevron color="var(--muted)" />
              </button>
            );
          })}
        </>
      )}
    </Panel>
  );
}

const MapIconish = () => <Locate size={18} color="var(--muted)" />;

// ------------------------------------------------------------------ nearby

const RADII = [5, 10, 25, 50, 100];

type NearbyRow = { gnis_id: string; name: string; state: string; county?: string | null; lat: number; lng: number;
  acres?: number | null; bbox?: [number, number, number, number] | null; miles: number };

function NearbyPanel({ map, saved, onClose, onPick }: { map: mapboxgl.Map | null; saved: Water[]; onClose: () => void; onPick: (w: Water) => void }) {
  const [radius, setRadius] = useState(() => Number(ss.get("bc_nearby_radius")) || 10);
  const [origin, setOrigin] = useState<{ lat: number; lng: number; mine: boolean } | null>(null);
  const [rows, setRows] = useState<NearbyRow[] | null>(null);
  const [err, setErr] = useState(false);

  // Origin: the phone's location when allowed, else the middle of the map
  useEffect(() => {
    let live = true;
    getCurrentPosition({ enableHighAccuracy: false, timeout: 6000, maximumAge: 300000 })
      .then((p) => live && setOrigin({ lat: p.latitude, lng: p.longitude, mine: true }))
      .catch(() => {
        const c = map?.getCenter();
        if (live && c) setOrigin({ lat: c.lat, lng: c.lng, mine: false });
      });
    return () => { live = false; };
  }, [map]);

  useEffect(() => {
    if (!origin) return;
    ss.set("bc_nearby_radius", String(radius));
    let live = true;
    setRows(null);
    setErr(false);
    void import("@/lib/platform").then(({ getApiBaseUrl }) =>
      fetch(`${getApiBaseUrl()}/lakes/nearby?lat=${origin.lat.toFixed(4)}&lng=${origin.lng.toFixed(4)}&radius_mi=${radius}&limit=60`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => live && setRows(d.results || []))
        .catch(() => live && setErr(true)));
    return () => { live = false; };
  }, [origin, radius]);

  const toWater = (r: NearbyRow): Water => saved.find((w) => w.lake_key === `gnis:${r.gnis_id}`) || {
    lake_type: "usgs", lake_id: r.gnis_id, lake_key: `gnis:${r.gnis_id}`, name: r.name, state: r.state,
    city: r.county ? `${r.county} Co.` : null, lat: r.lat, lng: r.lng, bbox: r.bbox ?? null, acres: r.acres ?? null, has_outline: true,
  };

  return (
    <Panel title="Nearby Waters" onClose={onClose}>
      <div className="c2-seg" role="radiogroup" aria-label="Distance">
        {RADII.map((r) => (
          <button key={r} role="radio" aria-checked={r === radius} className={r === radius ? "is-on" : ""} onClick={() => setRadius(r)}>{r} mi</button>
        ))}
      </div>
      <p className="c2-caption" style={{ margin: "8px 2px" }}>
        {origin ? (origin.mine ? "Straight-line distance from you." : "Straight-line distance from the middle of the map.") : "Finding your location…"}
        {" "}Not driving distance or public access.
      </p>
      {err && <p className="c2-caption" style={{ color: "var(--amber)" }}>Couldn't load nearby waters. Check your connection.</p>}
      {rows && rows.length === 0 && (
        <div className="c2-stack" style={{ padding: "4px 0" }}>
          <p className="c2-muted" style={{ margin: 0 }}>No named lakes within {radius} miles.</p>
          {radius < 100 && <button className="c2-btn c2-btn--secondary" onClick={() => setRadius(RADII[RADII.indexOf(radius) + 1])}>Search {RADII[RADII.indexOf(radius) + 1]} miles</button>}
        </div>
      )}
      {rows?.map((r) => {
        const w = toWater(r);
        return <WaterRow key={r.gnis_id} w={w} tag={`${r.miles < 10 ? r.miles.toFixed(1) : Math.round(r.miles)} mi`}
          sub={[r.county ? `${r.county} Co.` : null, r.state, r.acres ? `${Math.round(r.acres).toLocaleString()} ac` : null].filter(Boolean).join(", ")}
          onPick={() => onPick(w)} />;
      })}
    </Panel>
  );
}
