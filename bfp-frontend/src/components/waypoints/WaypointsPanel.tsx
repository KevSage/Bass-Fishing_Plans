// src/components/waypoints/WaypointsPanel.tsx
//
// Private waypoints + Cast Guide on the map, in planning mode and during Finder
// sessions. Works with no depth chart, no AI and no connection (lib/waypoints.ts
// saves on the phone and syncs later).
//
//   - Opened from the Map tools menu (components/MapToolsMenu): list (nearest
//     first, search), add at my location, add on the map (crosshair), and the
//     points as dots on the map.
//   - Cast Guide card -> "Full screen" (CastGuideFocus): casting clock + data.
//   - The screen stays on while guiding (lib/keep-awake).
//   - Tap a dot: details, Fish this, edit, move, delete.
//   - Fish this = Cast Guide: line to the target, casting-range ring, distance in
//     yards, in/out of range, bottom depth at the target and a depth profile
//     along the cast (when a chart covers it). Direction is a true bearing, or a
//     clock direction from the phone compass once you turn Clock on (test).
//   - "Set my position": a test position on the map instead of GPS (memory only).
//
// Map taps on a waypoint belong to this panel: Members, DepthPanel and
// FinderOverlay call waypointAt() and step aside.

import { PinIcon as WaypointPin } from "./pin-glyphs";
import { useEffect, useMemo, useState } from "react";
import type mapboxgl from "mapbox-gl";
import {
  CATEGORIES, TAGS, createWaypoint, deleteWaypoint, setTarget, suggestName, updateWaypoint, useWaypoints,
  type Category, type Waypoint,
} from "@/lib/waypoints";
import { bearingDeg, compassPoint, distanceM, formatDistance } from "@/lib/geo";
import { isShown, onlyType, showAllTypes, toggleType, useHiddenTypes } from "@/lib/waypoint-filter";
import { RANGE_LIMITS_YD, RANGE_PRESETS_YD, clockFor, guidance, loadRangeYd, saveRangeYd, GPS_UNUSABLE_M } from "@/lib/cast-guide";
import { startCompass, stopCompass, useHeading } from "@/lib/heading";
import { profileAlong, targetDepth, useChartAt, type ProfilePoint } from "@/lib/depth-profile";
import ProfileChart from "./ProfileChart";
import CastGuideFocus from "./CastGuideFocus";
import { setMapTools, useMapTools } from "@/lib/map-tools";
import { setAwakeReason } from "@/lib/keep-awake";
import { useDepthBand } from "@/lib/depth-band";
import { setSimPosition, useSimPosition } from "@/lib/sim-position";
import type { DepthModel } from "@/lib/depth-maps";
import { drawGuide, drawHighlight, drawSim, drawWaypoints, removeWaypointLayers, waypointAt, CATEGORY_COLOR, SIM_COLOR } from "./waypoint-layers";
import { useLiveFix } from "./useLiveFix";
import { useKeyboardInset } from "./useKeyboardInset";
import { ABOVE_DOCK, BELOW_HEADER } from "@/components/finder/FinderOverlay";
import { useFishLayers } from "@/lib/fish-layers";

type Props = {
  map: mapboxgl.Map | null; mapReady: boolean; inSession: boolean;
  /** Fish Mode (features/fish): Layers can hide waypoints; the top card leaves room for the map rail. */
  dock?: boolean;
};

type Sheet =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string; isNew: boolean }
  | { kind: "profile" };

type Placing = { mode: "new" } | { mode: "move"; id: string } | { mode: "sim" };

export default function WaypointsPanel({ map, mapReady, inSession, dock = false }: Props) {
  const layers = useFishLayers();
  const pinsOn = !(dock && inSession) || layers.waypoints;
  const { waypoints, target, pending, lastSyncOk } = useWaypoints();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [rangeYd, setRangeYd] = useState(loadRangeYd);
  const [notice, setNotice] = useState<string | null>(null);
  const sim = useSimPosition();
  const { waypointsNonce, focus } = useMapTools();
  const hiddenTypes = useHiddenTypes();
  const [hl, setHl] = useState<string | null>(null);   // highlighted waypoint (picked in the list / tapped)
  const guiding = !!target;
  const needFix = guiding || sheet?.kind === "list" || sheet?.kind === "detail" || sheet?.kind === "profile";
  const { fix, ageMs, denied } = useLiveFix(needFix);
  const chart = useChartAt(target);

  // "Waypoints" in the Map tools menu opens the list.
  useEffect(() => {
    if (waypointsNonce > 0) setSheet({ kind: "list" });
  }, [waypointsNonce]);

  // Full screen needs a target.
  useEffect(() => {
    if (!guiding && focus) setMapTools({ focus: false });
  }, [guiding, focus]);

  // Screen stays on while guiding (shared with Finder's "Keep screen on").
  useEffect(() => {
    void setAwakeReason("guiding", guiding);
  }, [guiding]);
  useEffect(() => () => void setAwakeReason("guiding", false), []);

  // Compass runs only while guiding (Clock on); off when you stop or leave.
  useEffect(() => {
    if (!guiding) stopCompass();
  }, [guiding]);
  useEffect(() => () => stopCompass(), []);

  // Test position marker.
  useEffect(() => {
    if (!map || !mapReady) return;
    const draw = () => drawSim(map, sim);
    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, mapReady, sim?.lat, sim?.lng]);

  // Dots on the map (and again after a style reload). Hidden types are left
  // out, except the Cast Guide target and the highlighted point.
  const shown = useMemo(
    () => waypoints.filter((w) => (pinsOn && isShown(w, hiddenTypes)) || w.id === target?.id || w.id === hl),
    [waypoints, hiddenTypes, target?.id, hl, pinsOn],
  );
  useEffect(() => {
    if (!map || !mapReady) return;
    const draw = () => drawWaypoints(map, shown, target?.id ?? null);
    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, mapReady, shown, target?.id]);

  // Target line + range ring follow the latest usable fix.
  const usableFix = fix && (fix.acc == null || fix.acc <= GPS_UNUSABLE_M) ? fix : null;
  useEffect(() => {
    if (!map || !mapReady) return;
    const draw = () => drawGuide(map, usableFix, target, rangeYd * 0.9144);
    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, mapReady, target, usableFix?.lat, usableFix?.lng, rangeYd]);

  useEffect(() => () => {
    if (map) removeWaypointLayers(map);
  }, [map]);

  // Tap a dot -> details (+ highlight).
  useEffect(() => {
    if (!map || !mapReady) return;
    const onTap = (e: mapboxgl.MapMouseEvent) => {
      if (placing) return;
      const id = waypointAt(map, e.point);
      if (id) {
        setHl(id);
        setSheet({ kind: "detail", id });
      }
    };
    map.on("click", onTap);
    return () => {
      map.off("click", onTap);
    };
  }, [map, mapReady, placing]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const byId = useMemo(() => new Map(waypoints.map((w) => [w.id, w])), [waypoints]);

  // Highlight: pulse + dashed line from you + "85 yd · NE". Lasts while its
  // details are open; Fish this hands over to the Cast Guide line.
  useEffect(() => {
    if (sheet?.kind !== "detail" || sheet.id !== hl) setHl(null);
  }, [sheet, hl]);
  const hlW = hl ? byId.get(hl) ?? null : null;
  const hlFrom = usableFix && hlW && hlW.id !== target?.id ? usableFix : null;
  useEffect(() => {
    if (!map || !mapReady) return;
    const label = hlFrom && hlW ? `${formatDistance(distanceM(hlFrom, hlW))} · ${compassPoint(bearingDeg(hlFrom, hlW))}` : null;
    drawHighlight(map, hlFrom, hlW, label);
  }, [map, mapReady, hlW?.id, hlW?.lat, hlW?.lng, !!hlFrom]);
  useEffect(() => () => {
    if (map) drawHighlight(map, null, null, null);
  }, [map]);

  /** Fly so you and the waypoint are both on screen, clear of the sheet. */
  const showOnMap = (w: Waypoint) => {
    if (!map) return;
    const near = usableFix && distanceM(usableFix, w) < 3000;
    if (usableFix && near) {
      map.fitBounds([[Math.min(usableFix.lng, w.lng), Math.min(usableFix.lat, w.lat)], [Math.max(usableFix.lng, w.lng), Math.max(usableFix.lat, w.lat)]],
        { padding: { top: 150, bottom: 380, left: 110, right: 70 }, maxZoom: 17.5, duration: 900, essential: true });
    } else {
      map.flyTo({ center: [w.lng, w.lat], zoom: Math.max(map.getZoom(), 16), duration: 900, essential: true,
        padding: { top: 150, bottom: 380, left: 70, right: 70 } });
    }
  };
  const from = fix ?? (map ? { lat: map.getCenter().lat, lng: map.getCenter().lng } : null);

  // Where the map's centre is on screen. Not always the middle of the screen:
  // the map keeps camera padding from lake framing / Fish this, and the map
  // starts below the header. The crosshair sits exactly on getCenter().
  const [crossAt, setCrossAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!map || !placing) return;
    const place = () => {
      const r = map.getContainer().getBoundingClientRect();
      const p = map.project(map.getCenter());
      setCrossAt({ x: r.left + p.x, y: r.top + p.y });
    };
    place();
    map.on("resize", place);
    map.on("moveend", place);   // padding can change during an animation
    return () => {
      map.off("resize", place);
      map.off("moveend", place);
    };
  }, [map, placing]);

  // ---- actions
  const addAtMyLocation = async () => {
    if (!fix) {
      setNotice(denied ? "Location is off for Clarity. Turn it on in Settings, or add on the map." : "Waiting for GPS… or add on the map.");
      return;
    }
    if (fix.acc != null && fix.acc > GPS_UNUSABLE_M) {
      setNotice(`GPS is weak (±${Math.round(fix.acc)} m). Add on the map instead.`);
      return;
    }
    const w = await createWaypoint({ lat: fix.lat, lng: fix.lng, source: fix.simulated ? "manual" : "gps" });
    setSheet({ kind: "edit", id: w.id, isNew: true });
  };

  const finishPlacing = async () => {
    if (!map || !placing) return;
    const c = map.getCenter();
    if (placing.mode === "sim") {
      setSimPosition({ lat: c.lat, lng: c.lng });
      setPlacing(null);
      setNotice("Test position set. Cast Guide uses it instead of GPS until you switch back or close the app.");
      return;
    }
    if (placing.mode === "new") {
      const w = await createWaypoint({ lat: c.lat, lng: c.lng, source: "manual" });
      setPlacing(null);
      setSheet({ kind: "edit", id: w.id, isNew: true });
    } else {
      await updateWaypoint(placing.id, { lat: c.lat, lng: c.lng });
      const id = placing.id;
      setPlacing(null);
      setSheet({ kind: "detail", id });
    }
  };

  const startPlacing = (p: Placing) => {
    setSheet(null);
    setPlacing(p);
    if (map && p.mode === "sim" && sim) map.easeTo({ center: [sim.lng, sim.lat] });
    if (map && p.mode === "move") {
      const w = byId.get(p.id);
      if (w) map.easeTo({ center: [w.lng, w.lat], zoom: Math.max(map.getZoom(), 16) });
    }
  };

  const fishThis = (w: Waypoint) => {
    void setTarget(w.id);
    setSheet(null);
    if (map && fix) {
      map.fitBounds([[Math.min(fix.lng, w.lng), Math.min(fix.lat, w.lat)], [Math.max(fix.lng, w.lng), Math.max(fix.lat, w.lat)]],
        { padding: inSession ? { top: 470, bottom: 140, left: 110, right: 60 } : { top: 130, bottom: 420, left: 110, right: 60 }, maxZoom: 18, duration: 600 });   // clear of the Cast Guide card
    } else map?.easeTo({ center: [w.lng, w.lat], zoom: Math.max(map.getZoom(), 16) });
  };

  // ---- render
  if (placing) {
    return (
      <>
        <div data-crosshair style={{ ...st.crosshair, ...(crossAt ? { left: crossAt.x, top: crossAt.y } : {}) }} aria-hidden>
          <div style={st.crossH} /><div style={st.crossV} /><div style={st.crossDot} />
        </div>
        <div style={{ ...st.placeBar, bottom: ABOVE_DOCK }}>
          <div style={st.placeHint}>{placing.mode === "new" ? "Move the map to put the cross on the spot"
            : placing.mode === "sim" ? "Move the map to put the cross where your boat is (test)" : "Move the map to the new position"}</div>
          <div style={st.row}>
            <button style={st.secondary} onClick={() => {
              const p = placing;
              setPlacing(null);
              if (p.mode === "move") setSheet({ kind: "detail", id: p.id });
            }}>Cancel</button>
            <button style={st.primary} onClick={() => void finishPlacing()}>
              {placing.mode === "new" ? "Save here" : placing.mode === "sim" ? "Put me here" : "Move here"}
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {sim && (
        <div style={st.simPill} role="status">
          <span style={{ ...st.dot, background: SIM_COLOR }} />
          <span>Test position</span>
          <button style={st.simBtn} onClick={() => startPlacing({ mode: "sim" })}>Move</button>
          <button style={st.simBtn} onClick={() => { setSimPosition(null); setNotice("Back to real GPS"); }}>Use GPS</button>
        </div>
      )}

      {guiding && target && focus && (
        <CastGuideFocus target={target} fix={fix} ageMs={ageMs} denied={denied} rangeYd={rangeYd} chart={chart}
          onRange={(yd) => setRangeYd(saveRangeYd(yd))} onClose={() => setMapTools({ focus: false })}
          onStop={() => { setMapTools({ focus: false }); void setTarget(null); }} />
      )}

      {guiding && target && !sheet && !focus && (
        <CastGuideCard target={target} fix={fix} ageMs={ageMs} denied={denied} rangeYd={rangeYd} inSession={inSession} dock={dock} chart={chart}
          onRange={(yd) => setRangeYd(saveRangeYd(yd))} onStop={() => void setTarget(null)}
          onOpen={() => setSheet({ kind: "detail", id: target.id })} onProfile={() => setSheet({ kind: "profile" })} onFocus={() => setMapTools({ focus: true })} />
      )}

      {sheet?.kind === "profile" && target && (
        <ProfileSheet target={target} fix={usableFix} chart={chart} rangeYd={rangeYd} onClose={() => setSheet(null)} />
      )}

      {sheet?.kind === "list" && (
        <ListSheet waypoints={waypoints} from={from} fromIsGps={!!fix} pending={pending} lastSyncOk={lastSyncOk}
          simulated={!!sim} onSim={() => startPlacing({ mode: "sim" })} onRealGps={() => setSimPosition(null)}
          onClose={() => setSheet(null)} onAddHere={() => void addAtMyLocation()} onAddOnMap={() => startPlacing({ mode: "new" })}
          hiddenTypes={hiddenTypes}
          onPick={(w) => {
            setHl(w.id);
            setSheet({ kind: "detail", id: w.id });
            showOnMap(w);
          }} />
      )}

      {sheet?.kind === "detail" && byId.get(sheet.id) && (
        <DetailSheet w={byId.get(sheet.id)!} fix={fix} isTarget={target?.id === sheet.id}
          onClose={() => setSheet(null)} onFish={() => fishThis(byId.get(sheet.id)!)} onStop={() => void setTarget(null)}
          onEdit={() => setSheet({ kind: "edit", id: sheet.id, isNew: false })} onMove={() => startPlacing({ mode: "move", id: sheet.id })}
          onDelete={async () => {
            await deleteWaypoint(sheet.id);
            setSheet(null);
            setNotice("Waypoint deleted");
          }} />
      )}

      {sheet?.kind === "edit" && byId.get(sheet.id) && (
        <EditSheet key={sheet.id} w={byId.get(sheet.id)!} isNew={sheet.isNew}
          onCancel={async () => {
            if (sheet.isNew) await deleteWaypoint(sheet.id);     // "Cancel" on a brand-new point removes it
            setSheet(null);
          }}
          onSave={async (patch) => {
            await updateWaypoint(sheet.id, patch);
            setSheet({ kind: "detail", id: sheet.id });
          }} />
      )}

      {notice && <div style={{ ...st.toast, bottom: `calc(${ABOVE_DOCK} + 8px)` }}>{notice}</div>}
    </>
  );
}

// ------------------------------------------------------------------ Cast Guide
const IN_RANGE = "#3ecfa8";
const BEYOND = "#ffb020";

function CastGuideCard(p: {
  target: Waypoint; fix: ReturnType<typeof useLiveFix>["fix"]; ageMs: number | null; denied: boolean; rangeYd: number; inSession: boolean;
  dock?: boolean;
  chart: DepthModel | null;
  onRange: (yd: number) => void; onStop: () => void; onOpen: () => void; onProfile: () => void; onFocus: () => void;
}) {
  const g = guidance(p.fix, p.ageMs, p.target, p.rangeYd);
  const [custom, setCustom] = useState(false);
  const { status: compass, heading } = useHeading();
  const clockOn = compass === "on" || compass === "asking";
  const pos = p.inSession
    ? { top: `calc(${BELOW_HEADER} + 52px)`, ...(p.dock ? { right: 78 } : {}) }   // clear of the Fish Mode rail
    : { bottom: ABOVE_DOCK };
  const depth = targetDepth(p.target, p.chart);
  const has = g.state === "ok" || g.state === "weak" || g.state === "stale";

  let big = "--";
  let unit = "yd";
  let dirText = "";
  let arrowDeg: number | null = null;
  let status = "";
  if (g.state === "no_fix") status = p.denied ? "Location is off for Clarity" : "Waiting for GPS…";
  else if (g.state === "unusable") status = `GPS too weak to guide (±${Math.round(g.accM)} m)`;
  else {
    if (g.yards >= 1000) {
      big = (g.yards / 1760).toFixed(1);   // far away: miles, not "6966 yd"
      unit = "mi";
    } else big = `${Math.round(g.yards)}`;
    if (clockOn && heading != null) {
      const c = clockFor(g.bearing, heading);
      dirText = `${c.clock} o'clock`;
      arrowDeg = c.relDeg;
    } else {
      dirText = `${g.compass} · ${Math.round(g.bearing)}°`;
      arrowDeg = g.bearing;   // north-up
    }
    if (g.state === "weak" && g.accYd != null) status = `GPS ±${g.accYd} yd`;
    if (g.state === "stale") status = `Last GPS fix ${g.ageS} s ago`;
    if (p.fix?.simulated) status = p.fix.preview ? "Preview spot on the lake, not GPS" : "Test position, not GPS";
  }
  const clockNote = compass === "denied" ? "Compass not allowed: Settings › Clarity › Motion & Orientation"
    : compass === "unavailable" ? "No compass on this device"
      : clockOn && heading == null ? "Starting compass…" : "";
  const bigColor = g.state === "ok" ? "#fff" : has ? "#ffd88a" : "rgba(255,255,255,0.4)";

  return (
    <div style={{ ...st.card, ...pos }} role="status" aria-label="Cast Guide">
      <div style={st.cardTop}>
        <button style={st.cardName} onClick={p.onOpen}>
          <WaypointPin category={p.target.category} color={CATEGORY_COLOR[p.target.category] || CATEGORY_COLOR.other} size={20} />{p.target.name}
        </button>
        <button style={st.expand} onClick={p.onFocus} aria-label="Full screen">⤢ Full screen</button>
        <button style={{ ...st.stop, marginLeft: 0 }} onClick={p.onStop}>Stop</button>
      </div>

      <div style={{ ...st.big, color: bigColor }}>
        {big}{big !== "--" && <span style={st.bigUnit}> {unit}</span>}
      </div>
      {has && (
        <div style={st.dirRow}>
          {arrowDeg != null && <Arrow deg={arrowDeg} />}
          <span>{dirText}</span>
        </div>
      )}
      <div style={st.factRow}>
        {depth && <span>Target depth <b style={{ color: "#fff" }}>{Math.round(depth.ft)} ft</b>{depth.from === "chart" ? " (chart)" : ""}</span>}
        {depth && has && <span style={st.sep}>|</span>}
        {has && "inRange" in g && (
          <span style={{ color: g.inRange ? IN_RANGE : BEYOND, fontWeight: 700 }}>
            {g.inRange ? "In range" : `${g.beyondYd} yd beyond your cast`}
          </span>
        )}
      </div>
      {(status || clockNote) && <div style={st.cardLine}>{[status, clockNote].filter(Boolean).join(" · ")}</div>}

      <div style={st.row}>
        <button style={{ ...st.secondary, opacity: p.chart ? 1 : 0.45 }} disabled={!p.chart} onClick={p.onProfile}>
          {p.chart ? "Profile" : "Profile (no chart here)"}
        </button>
        <button style={{ ...st.secondary, flex: "none", padding: "11px 14px", ...(clockOn ? st.chipOn : {}) }}
          onClick={() => (clockOn ? stopCompass() : void startCompass())} aria-pressed={clockOn}>
          Clock {clockOn ? "on" : "off"}
        </button>
      </div>

      <div style={st.chips}>
        <span style={st.chipLabel}>Cast</span>
        {RANGE_PRESETS_YD.map((yd) => (
          <button key={yd} style={{ ...st.chip, ...(p.rangeYd === yd && !custom ? st.chipOn : {}) }}
            onClick={() => { setCustom(false); p.onRange(yd); }}>{yd} yd</button>
        ))}
        {custom ? (
          <span style={st.stepGroup}>
            <button style={st.stepBtn} onClick={() => p.onRange(p.rangeYd - 5)} disabled={p.rangeYd <= RANGE_LIMITS_YD.min} aria-label="Shorter cast">−</button>
            <span style={st.stepVal}>{p.rangeYd}</span>
            <button style={st.stepBtn} onClick={() => p.onRange(p.rangeYd + 5)} disabled={p.rangeYd >= RANGE_LIMITS_YD.max} aria-label="Longer cast">+</button>
          </span>
        ) : (
          <button style={{ ...st.chip, ...(!(RANGE_PRESETS_YD as readonly number[]).includes(p.rangeYd) ? st.chipOn : {}) }}
            onClick={() => setCustom(true)}>{(RANGE_PRESETS_YD as readonly number[]).includes(p.rangeYd) ? "Custom" : `${p.rangeYd} yd`}</button>
        )}
      </div>
      <div style={st.fine}>
        Straight line, not a route. {clockOn ? "12 o'clock = where the top of your phone points." : "Bearing from north."}
      </div>
    </div>
  );
}

/** Direction arrow: 0° = up (north, or the bow in clock mode). */
function Arrow({ deg }: { deg: number }) {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" style={{ transform: `rotate(${deg}deg)`, transition: "transform 0.25s linear", flex: "none" }} aria-hidden>
      <path d="M12 3 L19 19 L12 15 L5 19 Z" fill={IN_RANGE} />
    </svg>
  );
}

// ------------------------------------------------------------------ profile
function ProfileSheet(p: {
  target: Waypoint; fix: ReturnType<typeof useLiveFix>["fix"]; chart: DepthModel | null; rangeYd: number; onClose: () => void;
}) {
  const band = useDepthBand();
  const pts = useMemo<ProfilePoint[] | null>(
    () => (p.chart && p.fix ? profileAlong(p.chart, p.fix, p.target, 60) : null),
    [p.chart, p.fix?.lat, p.fix?.lng, p.target.lat, p.target.lng],
  );
  const depth = targetDepth(p.target, p.chart);
  const totalYd = pts ? pts[pts.length - 1].yd : 0;

  return (
    <div style={{ ...st.sheet, bottom: ABOVE_DOCK, maxHeight: "70vh" }} role="dialog" aria-label="Depth profile">
      <div style={st.head}>
        <div>
          <div style={st.title}>{pts ? `${Math.round(totalYd)} yd` : "Depth profile"} to {p.target.name}</div>
          {depth && <div style={st.sub}>Target depth {Math.round(depth.ft)} ft{depth.from === "chart" ? " (chart)" : " (you entered)"}</div>}
        </div>
        <button style={st.x} onClick={p.onClose} aria-label="Close">×</button>
      </div>
      {!p.chart && <div style={st.empty}>No depth chart covers this spot yet.</div>}
      {p.chart && !p.fix && <div style={st.empty}>Waiting for a good GPS fix…</div>}
      {pts && <ProfileChart pts={pts} band={band.on ? band : null} rangeYd={p.rangeYd} />}
      <div style={st.fine}>
        Bottom from your chart at today's lake level, along the straight line from the boat. It is not your lure's depth.
        {band.on ? ` Shaded: your ${band.minFt}–${band.maxFt} ft band.` : ""}
      </div>
      <div style={st.row}><button style={st.primary} onClick={p.onClose}>Back to map</button></div>
    </div>
  );
}

// ------------------------------------------------------------------ sheets
function ListSheet(p: {
  waypoints: Waypoint[]; from: { lat: number; lng: number } | null; fromIsGps: boolean; pending: number; lastSyncOk: boolean | null;
  simulated: boolean; onSim: () => void; onRealGps: () => void; hiddenTypes: Category[];
  onClose: () => void; onAddHere: () => void; onAddOnMap: () => void; onPick: (w: Waypoint) => void;
}) {
  const [q, setQ] = useState("");
  const counts = useMemo(() => {
    const c = new Map<Category, number>();
    for (const w of p.waypoints) c.set(w.category, (c.get(w.category) || 0) + 1);
    return c;
  }, [p.waypoints]);
  const present = CATEGORIES.filter((c) => counts.has(c.id));
  const hiddenCount = p.waypoints.filter((w) => !isShown(w, p.hiddenTypes)).length;
  const pos = useSheetPos();
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return p.waypoints
      .filter((w) => isShown(w, p.hiddenTypes))
      .filter((w) => !needle || w.name.toLowerCase().includes(needle) || (w.note || "").toLowerCase().includes(needle)
        || (w.lake_name || "").toLowerCase().includes(needle) || w.tags.some((t) => t.includes(needle)))
      .map((w) => ({ w, d: p.from ? distanceM(p.from, w) : null }))
      .sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
  }, [p.waypoints, p.from?.lat, p.from?.lng, q, p.hiddenTypes]);

  return (
    <div style={{ ...st.sheet, ...pos }} role="dialog" aria-label="Waypoints">
      <div style={st.head}>
        <div>
          <div style={st.title}>Waypoints</div>
          <div style={st.sub}>
            {p.waypoints.length === 0 ? "Private to you. Saved on this phone, backed up when online."
              : `${p.waypoints.length} saved · nearest ${p.simulated ? "to your test position" : p.fromIsGps ? "to you" : "to the map centre"}`}
            {p.pending > 0 && p.lastSyncOk === false ? ` · ${p.pending} change${p.pending > 1 ? "s" : ""} will back up when online` : ""}
          </div>
        </div>
        <button style={st.x} onClick={p.onClose} aria-label="Close">×</button>
      </div>
      <div style={st.row}>
        <button style={st.primary} onClick={p.onAddHere}>Add at my location</button>
        <button style={st.secondary} onClick={p.onAddOnMap}>Add on the map</button>
      </div>
      <div style={st.simRow}>
        {p.simulated ? (
          <>
            <span style={{ color: "#c4b5fd" }}>Using a test position instead of GPS.</span>
            <button style={st.link} onClick={p.onSim}>Move it</button>
            <button style={st.link} onClick={p.onRealGps}>Use real GPS</button>
          </>
        ) : (
          <>
            <span>Not on the water?</span>
            <button style={st.link} onClick={p.onSim}>Set my position on the map (test)</button>
          </>
        )}
      </div>
      {present.length > 1 && (
        <div style={st.filterBox} role="group" aria-label="Show types">
          <div style={st.filterHead}>
            <span style={{ ...st.label, marginTop: 0 }}>Show</span>
            {p.hiddenTypes.length > 0 && <button style={st.link} onClick={showAllTypes}>Show all</button>}
          </div>
          <div style={st.chips}>
            {present.map((c) => {
              const on = !p.hiddenTypes.includes(c.id);
              return (
                <button key={c.id} role="checkbox" aria-checked={on} style={{ ...st.check, ...(on ? st.checkOn : {}) }}
                  onClick={() => toggleType(c.id)}
                  onContextMenu={(e) => { e.preventDefault(); onlyType(c.id, CATEGORIES.map((x) => x.id)); }}>
                  <span style={{ ...st.box, ...(on ? { background: CATEGORY_COLOR[c.id], borderColor: CATEGORY_COLOR[c.id] } : {}) }}>{on ? "✓" : ""}</span>
                  {c.label} <span style={st.count}>{counts.get(c.id)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {p.waypoints.length > 6 && (
        <input style={st.input} placeholder="Search name, note, lake, tag" value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      <div style={st.list}>
        {rows.map(({ w, d }) => (
          <button key={w.id} style={st.item} onClick={() => p.onPick(w)}>
            <WaypointPin category={w.category} color={CATEGORY_COLOR[w.category] || CATEGORY_COLOR.other} size={24} />
            <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
              <span style={st.itemName}>{w.name}</span>
              <span style={st.itemSub}>{[catLabel(w.category), w.lake_name, w.rejected ? "not backed up" : null].filter(Boolean).join(" · ")}</span>
            </span>
            {d != null && <span style={st.itemDist}>{formatDistance(d)}</span>}
          </button>
        ))}
        {p.waypoints.length > 0 && rows.length === 0 && (
          <div style={st.empty}>{q ? `No waypoints match “${q}”.` : "All your waypoints are hidden by the filter."}</div>
        )}
        {hiddenCount > 0 && rows.length > 0 && <div style={st.empty}>{hiddenCount} hidden by the filter</div>}
      </div>
    </div>
  );
}

function DetailSheet(p: {
  w: Waypoint; fix: ReturnType<typeof useLiveFix>["fix"]; isTarget: boolean;
  onClose: () => void; onFish: () => void; onStop: () => void; onEdit: () => void; onMove: () => void; onDelete: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { w } = p;
  const d = p.fix ? distanceM(p.fix, w) : null;
  const facts = [
    catLabel(w.category),
    ...w.tags,
    w.depth_ft != null ? `${Math.round(w.depth_ft)} ft (${depthSourceLabel(w.depth_source)})` : null,
    d != null && p.fix ? `${formatDistance(d)} ${compassPoint(bearingDeg(p.fix, w))} of you` : null,
  ].filter(Boolean);
  return (
    <div style={{ ...st.sheet, bottom: ABOVE_DOCK }} role="dialog" aria-label={w.name}>
      <div style={st.head}>
        <div style={{ minWidth: 0 }}>
          <div style={{ ...st.title, display: "flex", alignItems: "center", gap: 8 }}><WaypointPin category={w.category} color={CATEGORY_COLOR[w.category] || CATEGORY_COLOR.other} size={24} />{w.name}</div>
          <div style={st.sub}>{facts.join(" · ")}</div>
          <div style={st.sub}>{[w.lake_name, savedLabel(w)].filter(Boolean).join(" · ")}</div>
        </div>
        <button style={st.x} onClick={p.onClose} aria-label="Close">×</button>
      </div>
      {w.note && <div style={st.note}>{w.note}</div>}
      {w.rejected && <div style={{ ...st.note, color: "#fca5a5" }}>Not backed up: {w.rejected}. Edit or move it to try again.</div>}
      <div style={st.row}>
        {p.isTarget
          ? <button style={st.secondary} onClick={p.onStop}>Stop guiding</button>
          : <button style={st.primary} onClick={p.onFish}>Fish this</button>}
      </div>
      {confirm ? (
        <div style={st.row}>
          <button style={st.secondary} onClick={() => setConfirm(false)}>Keep</button>
          <button style={{ ...st.secondary, color: "#f87171", borderColor: "rgba(248,113,113,0.5)" }} onClick={p.onDelete}>Delete waypoint</button>
        </div>
      ) : (
        <div style={st.row}>
          <button style={st.secondary} onClick={p.onEdit}>Edit</button>
          <button style={st.secondary} onClick={p.onMove}>Move</button>
          <button style={st.secondary} onClick={() => setConfirm(true)}>Delete</button>
        </div>
      )}
    </div>
  );
}

function EditSheet(p: { w: Waypoint; isNew: boolean; onCancel: () => void; onSave: (patch: Partial<Waypoint>) => void }) {
  const pos = useSheetPos();
  const [name, setName] = useState(p.w.name);
  const [nameTouched, setNameTouched] = useState(!p.isNew);
  const [category, setCategory] = useState<Category>(p.w.category);
  const [tags, setTags] = useState<string[]>(p.w.tags);
  const [note, setNote] = useState(p.w.note || "");
  const [depth, setDepth] = useState(p.w.depth_ft != null ? String(p.w.depth_ft) : "");
  const depthNum = depth.trim() === "" ? null : Number(depth);
  const depthOk = depthNum == null || (Number.isFinite(depthNum) && depthNum > 0 && depthNum < 400);

  return (
    <div style={{ ...st.sheet, ...pos }} role="dialog" aria-label="Edit waypoint">
      <div style={st.head}>
        <div style={st.title}>{p.isNew ? "New waypoint" : "Edit waypoint"}</div>
      </div>
      <input style={st.input} value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setNameTouched(true); }} placeholder="Name" aria-label="Name" />
      <div style={st.label}>Type</div>
      <div style={st.chips}>
        {CATEGORIES.map((c) => (
          <button key={c.id} style={{ ...st.chip, ...(category === c.id ? st.chipOn : {}) }} onClick={() => {
            setCategory(c.id);
            if (!nameTouched) setName(suggestName(c.id, p.w.id));   // "Laydown 3" until you type a name
          }}>
            <span style={{ marginRight: 6, display: "inline-flex" }}><WaypointPin category={c.id} color={CATEGORY_COLOR[c.id]} size={18} /></span>{c.label}
          </button>
        ))}
      </div>
      <div style={st.label}>Feature (optional)</div>
      <div style={st.chips}>
        {TAGS.map((t) => (
          <button key={t} style={{ ...st.chip, ...(tags.includes(t) ? st.chipOn : {}) }}
            onClick={() => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))}>{t}</button>
        ))}
      </div>
      <textarea style={{ ...st.input, minHeight: 56, resize: "none" }} value={note} maxLength={2000} placeholder="Note (what's here, what worked)"
        onChange={(e) => setNote(e.target.value)} aria-label="Note" />
      <div style={{ ...st.row, alignItems: "center" }}>
        <input style={{ ...st.input, marginTop: 0, width: 110, flex: "none" }} inputMode="decimal" value={depth} placeholder="Depth"
          onChange={(e) => setDepth(e.target.value)} aria-label="Depth in feet" />
        <span style={st.sub}>ft, if you know it (from your graph)</span>
      </div>
      <div style={st.row}>
        <button style={st.secondary} onClick={p.onCancel}>{p.isNew ? "Discard" : "Cancel"}</button>
        <button style={{ ...st.primary, opacity: depthOk ? 1 : 0.5 }} disabled={!depthOk}
          onClick={() => p.onSave({
            name: name.trim() || p.w.name, category, tags, note: note.trim() || null,
            ...(depthNum !== p.w.depth_ft ? { depth_ft: depthNum, depth_source: depthNum != null ? "manual" : null } : {}),
          })}>Save</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ helpers
/** Sheet position: above the dock, or above the keyboard while it's open. */
function useSheetPos(): React.CSSProperties {
  const kb = useKeyboardInset();
  return kb > 0 ? { bottom: kb + 8, maxHeight: `calc(100vh - ${kb + 60}px)` } : { bottom: ABOVE_DOCK };
}

function catLabel(c: string) {
  return CATEGORIES.find((x) => x.id === c)?.label || "Other";
}

function depthSourceLabel(s: string | null) {
  if (!s || s === "manual") return "you entered";
  if (s.startsWith("chart")) return "from chart";
  return s;
}

function savedLabel(w: Waypoint) {
  const t = w.observed_at ? new Date(w.observed_at) : null;
  const when = t && !isNaN(t.getTime()) ? t.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
  const how = w.source === "gps" ? "saved at your location" : w.source === "import" ? "imported" : "placed on the map";
  return when ? `${how} ${when}` : how;
}

function PinIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-6-5.3-6-11a6 6 0 1 1 12 0c0 5.7-6 11-6 11z" /><circle cx="12" cy="10" r="2.2" />
    </svg>
  );
}

const glass = "rgba(16,20,28,0.97)";
const st: Record<string, React.CSSProperties> = {
  toggle: {
    position: "fixed", left: 14, top: "calc(40% + 66px)", zIndex: 20,
    display: "flex", alignItems: "center", gap: 6, padding: "9px 12px", borderRadius: 999,
    background: "rgba(20,24,32,0.92)", color: "#eef2f7", border: "1px solid rgba(255,176,32,0.5)",
    fontSize: 15, fontWeight: 600, boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  },
  toggleOn: { background: "rgba(255,176,32,0.92)", color: "#1a1204", border: "1px solid #ffb020" },
  sheet: {
    position: "fixed", left: 10, right: 10, zIndex: 40, maxWidth: 520, margin: "0 auto", background: glass,
    border: "1px solid rgba(255,255,255,0.1)", borderRadius: 20, padding: "12px 14px", color: "#eef2f7",
    boxShadow: "0 12px 32px rgba(0,0,0,0.5)", maxHeight: "58vh", overflowY: "auto",
  },
  head: { display: "flex", alignItems: "flex-start", gap: 10 },
  title: { fontWeight: 700, fontSize: 16, display: "flex", alignItems: "center" },
  sub: { fontSize: 12, color: "rgba(255,255,255,0.6)", marginTop: 2 },
  x: { marginLeft: "auto", background: "none", border: "none", color: "rgba(255,255,255,0.6)", fontSize: 22, lineHeight: "22px", padding: 0, width: 28, height: 28, flex: "none" },
  row: { display: "flex", gap: 8, marginTop: 10 },
  primary: { flex: 1.3, background: "#ffb020", color: "#1a1204", border: "none", borderRadius: 12, padding: "11px", fontSize: 15, fontWeight: 800 },
  secondary: { flex: 1, background: "rgba(255,255,255,0.07)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: "11px", fontSize: 15, fontWeight: 600 },
  input: {
    width: "100%", boxSizing: "border-box", marginTop: 10, background: "rgba(255,255,255,0.06)", color: "#eef2f7",
    border: "1px solid rgba(255,255,255,0.14)", borderRadius: 12, padding: "10px 12px", fontSize: 16,   // 16px: no iOS zoom
  },
  label: { fontSize: 11, color: "rgba(255,255,255,0.55)", marginTop: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em" },
  list: { marginTop: 8, display: "flex", flexDirection: "column" },
  item: {
    display: "flex", alignItems: "center", gap: 10, padding: "10px 4px", background: "none", border: "none",
    borderTop: "1px solid rgba(255,255,255,0.06)", color: "#eef2f7", width: "100%",
  },
  itemName: { display: "block", fontSize: 15, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  itemSub: { display: "block", fontSize: 12, color: "rgba(255,255,255,0.55)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  itemDist: { fontSize: 13, color: "rgba(255,255,255,0.75)", fontVariantNumeric: "tabular-nums", flex: "none" },
  empty: { fontSize: 13, color: "rgba(255,255,255,0.55)", padding: "10px 4px" },
  dot: { width: 10, height: 10, borderRadius: 5, display: "inline-block", flex: "none" },
  note: { fontSize: 13, color: "rgba(255,255,255,0.8)", marginTop: 8, whiteSpace: "pre-wrap" },
  chips: { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap", alignItems: "center" },
  chip: {
    display: "inline-flex", alignItems: "center", background: "rgba(255,255,255,0.06)", color: "#eef2f7",
    border: "1px solid rgba(255,255,255,0.12)", borderRadius: 999, padding: "6px 11px", fontSize: 13, fontWeight: 600,
  },
  chipOn: { background: "rgba(255,176,32,0.22)", border: "1px solid #ffb020", color: "#ffd88a" },
  stepGroup: { display: "inline-flex", alignItems: "center", gap: 6 },
  stepBtn: { width: 32, height: 32, borderRadius: 10, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.06)", color: "#eef2f7", fontSize: 17, padding: 0 },
  stepVal: { fontSize: 15, fontWeight: 800, minWidth: 28, textAlign: "center", fontVariantNumeric: "tabular-nums" },
  card: {
    position: "fixed", left: 10, right: 10, zIndex: 30, maxWidth: 520, margin: "0 auto", background: glass,
    border: "1px solid rgba(255,176,32,0.4)", borderRadius: 20, padding: "10px 14px 8px", color: "#eef2f7", boxShadow: "0 10px 28px rgba(0,0,0,0.5)",
  },
  cardTop: { display: "flex", alignItems: "center", gap: 8 },
  cardName: {
    display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", color: "#eef2f7", padding: 0,
    fontSize: 15, fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
  },
  stop: { marginLeft: "auto", background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)", color: "#eef2f7", borderRadius: 10, padding: "5px 12px", fontSize: 13, fontWeight: 600, flex: "none" },
  big: { fontSize: 58, fontWeight: 800, lineHeight: 1, letterSpacing: -1.5, fontVariantNumeric: "tabular-nums", textAlign: "center", marginTop: 2 },
  bigUnit: { fontSize: 28, fontWeight: 700, letterSpacing: 0, color: "rgba(255,255,255,0.85)" },
  dirRow: { display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontSize: 22, fontWeight: 700, marginTop: 4 },
  factRow: { display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap", fontSize: 15, color: "rgba(255,255,255,0.75)", marginTop: 6 },
  sep: { color: "rgba(255,255,255,0.25)" },
  cardLine: { fontSize: 12, color: "#ffd88a", marginTop: 4, textAlign: "center" },
  chipLabel: { fontSize: 11, color: "rgba(255,255,255,0.5)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginRight: 2 },
  expand: { marginLeft: "auto", background: "rgba(62,207,168,0.16)", border: "1px solid rgba(62,207,168,0.55)", color: "#c9f5e8", borderRadius: 10, padding: "5px 10px", fontSize: 13, fontWeight: 700, flex: "none" },
  simPill: {
    position: "fixed", left: 14, top: "calc(40% + 34px)", zIndex: 20, display: "flex", alignItems: "center", gap: 8,
    background: "rgba(20,24,32,0.94)", color: "#e9e3ff", border: `1px solid ${SIM_COLOR}`, borderRadius: 999,
    padding: "5px 6px 5px 12px", fontSize: 13, fontWeight: 600, boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  },
  simBtn: { background: "rgba(167,139,250,0.2)", color: "#e9e3ff", border: "none", borderRadius: 999, padding: "5px 10px", fontSize: 12, fontWeight: 700 },
  filterBox: { marginTop: 10, padding: "8px 10px 10px", borderRadius: 14, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" },
  filterHead: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  check: { display: "inline-flex", alignItems: "center", gap: 7, background: "rgba(255,255,255,0.04)", color: "rgba(255,255,255,0.55)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "6px 10px", fontSize: 13, fontWeight: 600 },
  checkOn: { color: "#eef2f7", background: "rgba(255,255,255,0.08)" },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderStyle: "solid", borderColor: "rgba(255,255,255,0.4)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800, color: "#0b0f16", boxSizing: "border-box" },
  count: { fontSize: 11, color: "rgba(255,255,255,0.45)", fontVariantNumeric: "tabular-nums" },
  simRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12, color: "rgba(255,255,255,0.55)", marginTop: 10 },
  link: { background: "none", border: "none", padding: 0, color: "#c4b5fd", fontSize: 12, fontWeight: 700, textDecoration: "underline" },
  fine: { fontSize: 11, color: "rgba(255,255,255,0.4)", marginTop: 6, textAlign: "center" },
  crosshair: { position: "fixed", left: "50%", top: "50%", width: 0, height: 0, zIndex: 35, pointerEvents: "none" },
  crossH: { position: "absolute", left: -22, top: -1, width: 44, height: 2, background: "#ffb020", boxShadow: "0 0 0 1px rgba(0,0,0,0.6)" },
  crossV: { position: "absolute", left: -1, top: -22, width: 2, height: 44, background: "#ffb020", boxShadow: "0 0 0 1px rgba(0,0,0,0.6)" },
  crossDot: { position: "absolute", left: -5, top: -5, width: 10, height: 10, borderRadius: 5, border: "2px solid #ffb020", boxSizing: "border-box" },
  placeBar: {
    position: "fixed", left: 10, right: 10, zIndex: 40, maxWidth: 520, margin: "0 auto", background: glass,
    border: "1px solid rgba(255,176,32,0.4)", borderRadius: 20, padding: "12px 14px", color: "#eef2f7",
  },
  placeHint: { fontSize: 13, color: "rgba(255,255,255,0.75)", textAlign: "center" },
  toast: {
    position: "fixed", left: "50%", transform: "translateX(-50%)", zIndex: 45, background: glass, color: "#eef2f7",
    border: "1px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: "9px 14px", fontSize: 13, maxWidth: "86vw", textAlign: "center",
  },
};
