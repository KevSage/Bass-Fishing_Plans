// src/components/waypoints/WaypointsPanel.tsx
//
// Private waypoints + Cast Guide on the map, in planning mode and during Finder
// sessions. Works with no depth chart, no AI and no connection (lib/waypoints.ts
// saves on the phone and syncs later).
//
//   - Opened from the Map tools menu (components/MapToolsMenu): list (nearest
//     first, search), add at my location, add on the map (crosshair), and the
//     points as dots on the map.
//   - Cast Guide (features/fish/CastGuide): compact sheet, pill, focus view, cast distance.
//   - The screen stays on while guiding (lib/keep-awake).
//   - Tap a dot: details, Fish this, edit, move, delete.
//   - Fish this = Cast Guide: line to the target, casting-range ring, distance in
//     yards, in/out of range, bottom depth at the target and a depth profile
//     along the cast (when a chart covers it). Direction is a true bearing, or a
//     clock direction from the phone compass once you turn Clock on (test).
//   - "Set my position": a test position on the map instead of GPS (memory only).
//
//   - In Fish mode (the 2.0 shell) everything here shows in Fish's one drawer: the list is the Spots
//     tab, the guide is the top of Now, and details go back to where they were opened from.
//
//   - More than a mile from the spot (at home, say), Cast Guide shows how far away you are, with no
//     line across the map. The minimised pill has its own × to stop guiding, and outside Fish mode a
//     guide left over from an earlier visit isn't shown until you open it again (Kevin, Dec 31: the
//     guide stayed stuck on the map).
//
// Map taps on a waypoint belong to this panel: Members, DepthPanel and
// FinderOverlay call waypointAt() and step aside.

import { PinIcon as WaypointPin } from "./pin-glyphs";
import { FishSheetFrame } from "@/features/fish/FishSheets";
import { GuideFocus, GuideNow, GuidePill, GuideSheet, RangeSheet, useGuide } from "@/features/fish/CastGuide";
import { setFishTab, setRest, useFishUi } from "@/features/fish/fish-ui";
import { centreOffset, mapInsets } from "@/features/fish/fish-map";
import { Chevron, Close, Crosshair, Pin } from "@/design/icons";
import type { LiveFix } from "./useLiveFix";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type mapboxgl from "mapbox-gl";
import {
  CATEGORIES, TAGS, deleteWaypoint, setTarget, suggestName, useWaypoints,
  type Category, type NewWaypoint, type Waypoint,
} from "@/lib/waypoints";
import { raiseAlert } from "@/lib/alerts";
import { discardSpot, editSpotDraft, keepSpot, useSpotDraft, type SpotDraft } from "@/lib/spot-draft";
import { FloatingAlert } from "@/components/alerts/AlertRow";
import { bearingDeg, compassPoint, distanceM, formatDistance } from "@/lib/geo";
import { isShown, onlyType, showAllTypes, toggleType, useHiddenTypes } from "@/lib/waypoint-filter";
import { loadRangeYd, saveRangeYd, FAR_M, GPS_UNUSABLE_M } from "@/lib/cast-guide";
import { startCompass, stopCompass } from "@/lib/heading";
import { profileAlong, targetDepth, useChartAt, type ProfilePoint } from "@/lib/depth-profile";
import ProfileChart from "./ProfileChart";
import { getMapTools, setMapTools, useMapTools } from "@/lib/map-tools";
import { setAwakeReason } from "@/lib/keep-awake";
import { useDepthBand } from "@/lib/depth-band";
import { setSimPosition, useSimPosition } from "@/lib/sim-position";
import { drawGuide, drawHighlight, drawSim, drawWaypoints, removeWaypointLayers, waypointAt, CATEGORY_COLOR, SIM_COLOR } from "./waypoint-layers";
import { useLiveFix } from "./useLiveFix";
import { useKeyboardInset } from "./useKeyboardInset";
import { ABOVE_DOCK, BELOW_HEADER } from "@/components/finder/FinderOverlay";
import { useFishLayers } from "@/lib/fish-layers";
import { spotNames } from "@/lib/spot-names";
import { outlineRing, pointInRing, resolveTapLocal, type CatalogLake, type Pt } from "@/lib/explore-selection";
import { getMyWatersState } from "@/lib/my-waters";
import { fetchOfficialWater } from "@/lib/official-water";
import { getLakesSync } from "@/hooks/useLakes";
import { getSessionState } from "@/lib/session/session-service";
import { useSession } from "@/lib/session/useSession";
import { guideOnTrip, spotOnWater, tripOf } from "@/lib/spot-here";

/** The shoreline around a point, from what's on the phone: the trip's lake, your lakes, the catalog. */
function shorelineAt(p: Pt): Pt[] | null {
  const trip = getSessionState().identity?.outline?.[0];
  if (trip && trip.length >= 3 && pointInRing(p, trip)) return trip;
  const s = getMyWatersState();
  const w = resolveTapLocal(p, [...s.saved, ...s.temporary.map((t) => t.water)], getLakesSync() as CatalogLake[]);
  return w ? outlineRing(w.outline) : null;
}
/** A new spot is named from where it is on the lake, before the angler adds anything. */
const firstName = (p: Pt, all: Waypoint[]) => spotNames({ at: p, ring: shorelineAt(p), taken: all.map((w) => w.name) })[0];

type Props = {
  map: mapboxgl.Map | null; mapReady: boolean; inSession: boolean;
  /** Fish Mode (features/fish): Layers can hide waypoints; the top card leaves room for the map rail. */
  dock?: boolean;
  /** Explore: the lake that's open and its spots. The list shows those, not every water's. */
  lake?: { name: string; spots: Waypoint[] } | null;
};

type Sheet =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string; isNew: boolean }
  | { kind: "draft" }
  | { kind: "profile" };

type Placing = { mode: "new" } | { mode: "move"; id: string } | { mode: "sim" };

export default function WaypointsPanel({ map, mapReady, inSession, dock = false, lake = null }: Props) {
  const layers = useFishLayers();
  const inFish = dock && inSession;
  const ui = useFishUi();
  const spotsTab = inFish && ui.tab === "spots";
  const pinsOn = !inFish || layers.waypoints;
  const { waypoints, target, targetTrip, pending, lastSyncOk } = useWaypoints();
  const session = useSession();
  const trip = useMemo(() => tripOf(session), [session]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [rangeYd, setRangeYd] = useState(loadRangeYd);
  const { draft, openN } = useSpotDraft();      // a spot the phone couldn't keep
  const sim = useSimPosition();
  const { waypointsNonce, focus, holdSpot, guideTo, nearbyId } = useMapTools();
  const hiddenTypes = useHiddenTypes();
  const [hl, setHl] = useState<string | null>(null);   // highlighted waypoint (picked in the list / tapped)
  const [guideOpen, setGuideOpen] = useState(true);    // compact Cast Guide sheet vs the pill
  const [rangeOpen, setRangeOpen] = useState(false);
  // Outside Fish mode, only a guide started on this screen shows (the target is saved on the phone
  // for Fish mode, so it outlives the visit that started it).
  const [startedHere, setStartedHere] = useState(false);
  // On a trip, only this trip's guide shows. One picked before it carries in on the same water;
  // one left over from another trip or another lake is dropped.
  const carry = inSession && target ? guideOnTrip(target, targetTrip, trip) : null;
  const guiding = !!target && (inSession ? carry === "keep" || carry === "adopt" : startedHere && !targetTrip);
  useEffect(() => {
    if (!target || !inSession) return;
    if (carry === "adopt") void setTarget(target.id, trip.key);
    else if (carry === "clear") void setTarget(null);
  }, [carry, target?.id, trip.key, inSession]);
  const needFix = guiding || spotsTab || sheet?.kind === "list" || sheet?.kind === "detail" || sheet?.kind === "profile";
  const { fix, ageMs, denied } = useLiveFix(needFix);
  const chart = useChartAt(target);

  // "Waypoints" in the Map tools menu opens the list.
  useEffect(() => {
    if (waypointsNonce > 0) { if (inFish) setFishTab("spots"); else setSheet({ kind: "list" }); }
  }, [waypointsNonce]);

  // Fish mode's dock closes whatever detail is open (a new spot's form saves itself first)
  const closed = useRef(ui.closedNonce);
  useEffect(() => {
    if (closed.current === ui.closedNonce) return;
    closed.current = ui.closedNonce;
    setSheet(null);
    setRangeOpen(false);
  }, [ui.closedNonce]);
  // "Guide me" on a spot being pointed out
  useEffect(() => {
    if (!guideTo || !inFish) return;
    setMapTools({ guideTo: null });
    const w = byId.get(guideTo.id);
    if (w) { void startCompass(); fishThis(w); }
  }, [guideTo?.n]);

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
    () => waypoints.filter((w) => (pinsOn && isShown(w, hiddenTypes)) || (guiding && w.id === target?.id) || w.id === hl || w.id === nearbyId),
    [waypoints, hiddenTypes, target?.id, guiding, hl, pinsOn, nearbyId],
  );
  useEffect(() => {
    if (!map || !mapReady) return;
    const draw = () => drawWaypoints(map, shown, guiding ? target?.id ?? null : null);
    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, mapReady, shown, guiding, target?.id]);

  // Target line + range ring follow the latest usable fix.
  const usableFix = fix && (fix.acc == null || fix.acc <= GPS_UNUSABLE_M) ? fix : null;
  const near = (w: { lat: number; lng: number } | null) => !!(usableFix && w && distanceM(usableFix, w) <= FAR_M);
  const guideFrom = guiding && near(target) ? usableFix : null;
  useEffect(() => {
    if (!map || !mapReady) return;
    const draw = () => drawGuide(map, guideFrom, guiding ? target : null, rangeYd * 0.9144);
    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, mapReady, guiding, target, guideFrom?.lat, guideFrom?.lng, rangeYd]);

  useEffect(() => () => {
    if (map) removeWaypointLayers(map);
  }, [map]);

  // Press and hold the map on a trip (FinderOverlay) -> a new spot there, open to name. It's saved
  // already: closing the sheet keeps it, only Undo removes it (Kevin, Jan 1)
  useEffect(() => {
    if (!holdSpot || !inSession || placing) return;
    setMapTools({ holdSpot: null });
    void saveNew({ lat: holdSpot.lat, lng: holdSpot.lng, source: "manual", name: firstName(holdSpot, waypoints) });
  }, [holdSpot?.n]);

  // It couldn't be saved: the draft opens under the alert, and again when the alert is tapped
  const opened = useRef(openN);
  useEffect(() => {
    if (opened.current === openN) return;
    opened.current = openN;
    setPlacing(null);
    setSheet({ kind: "draft" });
  }, [openN]);
  useEffect(() => { if (!draft) setSheet((p) => (p?.kind === "draft" ? null : p)); }, [draft]);

  // Tap a dot -> details (+ highlight).
  useEffect(() => {
    if (!map || !mapReady) return;
    const onTap = (e: mapboxgl.MapMouseEvent) => {
      if (placing) return;
      const id = waypointAt(map, e.point);
      if (id && sheetRef.current?.kind === "edit" && sheetRef.current.id === id) return;   // letting go of the hold that made it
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

  const byId = useMemo(() => new Map(waypoints.map((w) => [w.id, w])), [waypoints]);

  // Highlight: pulse + dashed line from you + "85 yd · NE". Lasts while its
  // details are open; Fish this hands over to the Cast Guide line.
  useEffect(() => {
    if (sheet?.kind !== "detail" || sheet.id !== hl) setHl(null);
  }, [sheet, hl]);
  const hlW = byId.get(hl ?? nearbyId ?? "") ?? null;     // a spot you're coming up on stands out too
  const hlFrom = hl && hlW && hlW.id !== target?.id && near(hlW) ? usableFix : null;
  useEffect(() => {
    if (!map || !mapReady) return;
    const label = hlFrom && hlW && !inFish ? `${formatDistance(distanceM(hlFrom, hlW))} · ${compassPoint(bearingDeg(hlFrom, hlW))}` : null;
    drawHighlight(map, hlFrom, hlW, label);
  }, [map, mapReady, hlW?.id, hlW?.lat, hlW?.lng, !!hlFrom]);
  useEffect(() => () => {
    if (map) drawHighlight(map, null, null, null);
  }, [map]);

  const resumeFollow = useRef(false);
  useEffect(() => {
    if (sheet || !resumeFollow.current) return;
    resumeFollow.current = false;
    setMapTools({ follow: true });
  }, [sheet]);
  /** Fly so you and the waypoint are both on screen, clear of the sheet. */
  const showOnMap = (w: Waypoint) => {
    if (!map) return;
    if (inFish) {
      // Following would pull the map straight back to the boat: it picks up again when the spot closes
      if (getMapTools().follow) { resumeFollow.current = true; setMapTools({ follow: false }); }
      const i = mapInsets(map);
      if (usableFix && near(w)) {
        map.fitBounds([[Math.min(usableFix.lng, w.lng), Math.min(usableFix.lat, w.lat)], [Math.max(usableFix.lng, w.lng), Math.max(usableFix.lat, w.lat)]],
          { padding: { top: i.top + 40, bottom: i.bottom + 30, left: 60, right: 60 }, maxZoom: 17.5, duration: 700, essential: true });
      } else map.easeTo({ center: [w.lng, w.lat], zoom: Math.max(map.getZoom(), 16), offset: centreOffset(map), duration: 700, essential: true });
      return;
    }
    if (usableFix && near(w)) {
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
  const say = (title: string, sub?: string, kind: "blocked" | "note" = "blocked") => raiseAlert({ id: "spots", kind, title, sub });
  const saveNew = async (w: NewWaypoint) => {
    const made = await keepSpot({ id: null, w });
    if (!made) return;
    setHl(made.id);
    setSheet({ kind: "edit", id: made.id, isNew: true });
  };
  const onMap = inFish ? "Or press and hold the map to save one there." : "Or add it on the map.";
  const addAtMyLocation = async () => {
    if (!fix) {
      if (denied) say("Location is off for Clarity", `Turn it on in Settings. ${onMap}`);
      else say("Waiting for GPS", onMap);
      return;
    }
    if (fix.acc != null && fix.acc > GPS_UNUSABLE_M) {
      say(`GPS is weak, ±${Math.round(fix.acc)} m`, inFish ? "Press and hold the map to save a spot there." : "Add it on the map instead.");
      return;
    }
    await saveNew({ lat: fix.lat, lng: fix.lng, source: fix.simulated ? "manual" : "gps", name: firstName(fix, waypoints) });
  };

  const finishPlacing = async () => {
    if (!map || !placing) return;
    const c = map.getCenter();
    if (placing.mode === "sim") {
      setSimPosition({ lat: c.lat, lng: c.lng });
      setPlacing(null);
      say("Test position set", "Cast Guide uses it instead of GPS until you switch back.", "note");
      return;
    }
    if (placing.mode === "new") {
      setPlacing(null);
      await saveNew({ lat: c.lat, lng: c.lng, source: "manual", name: firstName(c, waypoints) });
    } else {
      const id = placing.id;
      setPlacing(null);
      if (await keepSpot({ id, w: { lat: c.lat, lng: c.lng } })) setSheet({ kind: "detail", id });
    }
  };

  const startPlacing = (p: Placing) => {
    setSheet(null);
    if (inFish) setMapTools({ follow: false });   // the crosshair is the middle of the map: it has to stay put
    setPlacing(p);
    if (map && p.mode === "sim" && sim) map.easeTo({ center: [sim.lng, sim.lat] });
    if (map && p.mode === "move") {
      const w = byId.get(p.id);
      if (w) map.easeTo({ center: [w.lng, w.lat], zoom: Math.max(map.getZoom(), 16) });
    }
  };

  const fishThis = (w: Waypoint) => {
    void setTarget(w.id, inSession ? trip.key : null);
    setSheet(null);
    setGuideOpen(true);
    setStartedHere(!inSession);
    if (inFish) {          // the guide is the top of Now; the map gets the room
      setFishTab("now");
      setRest("now", "collapsed");
      if (map && fix && near(w)) window.setTimeout(() => {
        const i = mapInsets(map);
        map.fitBounds([[Math.min(fix.lng, w.lng), Math.min(fix.lat, w.lat)], [Math.max(fix.lng, w.lng), Math.max(fix.lat, w.lat)]],
          { padding: { top: i.top + 40, bottom: i.bottom + 30, left: 60, right: 60 }, maxZoom: 18, duration: 600 });
      }, 60);
      return;
    }
    if (map && fix && near(w)) {
      map.fitBounds([[Math.min(fix.lng, w.lng), Math.min(fix.lat, w.lat)], [Math.max(fix.lng, w.lng), Math.max(fix.lat, w.lat)]],
        { padding: { top: 130, bottom: 420, left: 110, right: 60 }, maxZoom: 18, duration: 600 });   // clear of the Cast Guide card
    } else map?.easeTo({ center: [w.lng, w.lat], zoom: Math.max(map.getZoom(), 16) });
  };

  // ---- render (Dec 31 2026, ChatGPT Fish boards 10–13, 22–24)
  if (placing) {
    const placeTitle = placing.mode === "new" ? "New spot" : placing.mode === "sim" ? "Test position" : "Move spot";
    const cancelPlacing = () => {
      const p = placing;
      setPlacing(null);
      if (p.mode === "move") setSheet({ kind: "detail", id: p.id });
    };
    const placeBody = (
      <>
        <span className="c2-fguide__chip is-warn">Map selection · Not GPS</span>
        <p className="c2-fsheet__meta">{placing.mode === "sim" ? "Move the map to put the crosshair where your boat is (test)." : "Move the map to place the crosshair."}</p>
        <button className="c2-btn c2-ins__primary" onClick={() => void finishPlacing()}>
          {placing.mode === "new" ? "Save at crosshair" : placing.mode === "sim" ? "Put me here" : "Move here"}
        </button>
      </>
    );
    return (
      <>
        <div data-crosshair style={{ ...st.crosshair, ...(crossAt ? { left: crossAt.x, top: crossAt.y } : {}) }} aria-hidden>
          <div style={st.crossH} /><div style={st.crossV} /><div style={st.crossDot} />
        </div>
        {inFish ? <FishSheetFrame title={placeTitle} onClose={cancelPlacing} tab="spots">{placeBody}</FishSheetFrame> : (
          <div className="c2 c2-fguide is-place" role="dialog" aria-label="Place on the map">
            <div className="c2-fsheet__handle" aria-hidden />
            <div className="c2-fsheet__head">
              <h2>{placeTitle}</h2>
              <button className="c2-fsheet__x" aria-label="Cancel" onClick={cancelPlacing}><Close size={22} /></button>
            </div>
            {placeBody}
          </div>
        )}
      </>
    );
  }

  const sheetOpen = !!sheet && sheet.kind !== "profile";
  return (
    <>
      {sim && (
        <div style={st.simPill} role="status">
          <span style={{ ...st.dot, background: SIM_COLOR }} />
          <span>Test position</span>
          <button style={st.simBtn} onClick={() => startPlacing({ mode: "sim" })}>Move</button>
          <button style={st.simBtn} onClick={() => { setSimPosition(null); say("Back to real GPS", undefined, "note"); }}>Use GPS</button>
        </div>
      )}

      {guiding && target && (
        <GuideHost host={inFish ? ui.guideHost : undefined} line={ui.frames.length > 0} target={target} fix={fix} ageMs={ageMs} denied={denied} rangeYd={rangeYd} focus={focus}
          open={guideOpen && !sheetOpen} rangeOpen={rangeOpen}
          onOpen={() => setGuideOpen(true)} onClose={() => setGuideOpen(false)}
          onFocus={() => setMapTools({ focus: true })} onBack={() => setMapTools({ focus: false })}
          onRange={() => setRangeOpen(true)} onRangeClose={() => setRangeOpen(false)}
          onUseRange={(yd) => { setRangeYd(saveRangeYd(yd)); setRangeOpen(false); }}
          onStop={() => { setMapTools({ focus: false }); setStartedHere(false); void setTarget(null); }} />
      )}

      {spotsTab && (
        <SpotsView waypoints={waypoints} usable={usableFix} fix={fix} denied={denied} simulated={!!sim} pending={pending} lastSyncOk={lastSyncOk}
          onSave={() => void addAtMyLocation()} onSim={() => startPlacing({ mode: "sim" })} onRealGps={() => setSimPosition(null)}
          onPick={(w) => { setHl(w.id); setSheet({ kind: "detail", id: w.id }); showOnMap(w); }} />
      )}

      {sheet?.kind === "list" && (
        <ListSheet all={waypoints} lake={lake} from={from} fromIsGps={!!usableFix} pending={pending} lastSyncOk={lastSyncOk}
          simulated={!!sim} onSim={() => startPlacing({ mode: "sim" })} onRealGps={() => setSimPosition(null)}
          onClose={() => setSheet(null)} onAddHere={() => void addAtMyLocation()} onAddOnMap={() => startPlacing({ mode: "new" })}
          hiddenTypes={hiddenTypes}
          onPick={(w) => {
            setHl(w.id);
            setSheet({ kind: "detail", id: w.id });
            showOnMap(w);
          }} />
      )}

      {(sheet?.kind === "detail" || sheet?.kind === "profile") && (sheet.kind === "profile" ? target : byId.get(sheet.id)) && (
        <DetailSheet w={(sheet.kind === "profile" ? target : byId.get(sheet.id))!} fix={fix} usableFix={usableFix} ageMs={ageMs} denied={denied} rangeYd={rangeYd}
          isTarget={target?.id === (sheet.kind === "profile" ? target?.id : sheet.id)}
          onClose={() => setSheet(null)} onFish={() => fishThis((sheet.kind === "profile" ? target : byId.get(sheet.id))!)}
          onRange={(yd) => setRangeYd(saveRangeYd(yd))}
          onOpenGuide={() => { setSheet(null); if (inFish) setFishTab("now"); setGuideOpen(true); setStartedHere(true); }}
          onEdit={() => setSheet({ kind: "edit", id: sheet.kind === "profile" ? target!.id : sheet.id, isNew: false })} />
      )}

      {sheet?.kind === "edit" && byId.get(sheet.id) && (
        <EditSheet key={sheet.id} w={byId.get(sheet.id)!} isNew={sheet.isNew} others={waypoints.filter((w) => w.id !== sheet.id)}
          onCancel={() => setSheet({ kind: "detail", id: sheet.id })}
          onUndo={async () => {
            await deleteWaypoint(sheet.id);
            setHl(null);
            setSheet(null);
            say("Spot removed", undefined, "note");
          }}
          onMove={() => startPlacing({ mode: "move", id: sheet.id })}
          onDelete={async () => {
            await deleteWaypoint(sheet.id);
            setSheet(null);
            say("Spot deleted", undefined, "note");
          }}
          onSave={async (patch) => {
            if (await keepSpot({ id: sheet.id, w: patch })) setSheet(sheet.isNew ? null : { kind: "detail", id: sheet.id });
          }} />
      )}

      {sheet?.kind === "draft" && draft && (
        <DraftSheet key={draft.id ?? "new"} d={draft} onClose={() => setSheet(null)} />
      )}

      {!inFish && <FloatingAlert floor={!sheetOpen} />}
    </>
  );
}

// ------------------------------------------------------------------ Cast Guide host
function GuideHost(p: {
  /** Fish mode: the guide's place in the drawer (null while the drawer isn't up yet). */
  host?: HTMLElement | null; line: boolean;
  target: Waypoint; fix: LiveFix | null; ageMs: number | null; denied: boolean; rangeYd: number; focus: boolean; open: boolean; rangeOpen: boolean;
  onOpen: () => void; onClose: () => void; onFocus: () => void; onBack: () => void; onRange: () => void; onRangeClose: () => void;
  onUseRange: (yd: number) => void; onStop: () => void;
}) {
  const v = useGuide(p.target, p.fix, p.ageMs, p.denied, p.rangeYd);
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  return (
    <>
      {p.focus ? <GuideFocus target={p.target} v={v} rangeYd={p.rangeYd} offline={offline} onRange={p.onRange} onBack={p.onBack} />
        : p.host !== undefined ? (p.host && createPortal(
            <GuideNow target={p.target} v={v} rangeYd={p.rangeYd} line={p.line} onOpen={() => setFishTab("now")} onFocus={p.onFocus} onRange={p.onRange} />, p.host))
        : p.open ? <GuideSheet target={p.target} v={v} rangeYd={p.rangeYd} onFocus={p.onFocus} onStop={p.onStop} onClose={p.onClose} onRange={p.onRange} />
        : <GuidePill target={p.target} v={v} onOpen={p.onOpen} onStop={p.onStop} />}
      {p.rangeOpen && <RangeSheet target={p.target} v={v} rangeYd={p.rangeYd} onUse={p.onUseRange} onClose={p.onRangeClose} />}
    </>
  );
}

// ------------------------------------------------------------------ sheets
/** A spot's contour picture: its feature, else its type. */
const SPOT_ICON: Record<string, string> = {
  point: "offshore_points", hump: "deep_offshore_structure", channel: "channel_swings", break: "depth_breaks", flat: "flats", "creek mouth": "creek_channels",
  dock: "docks", laydown: "laydowns", brush: "brush_piles", grass: "grass_edges", rock: "riprap",
};
const spotIcon = (w: Waypoint) => { const id = w.tags.map((t) => SPOT_ICON[t]).find(Boolean) ?? SPOT_ICON[w.category]; return id ? `/images/targets/icons/${id}.svg` : null; };
const spotKind = (w: Waypoint) => (w.tags[0] ? w.tags[0][0].toUpperCase() + w.tags[0].slice(1) : w.category === "other" ? "Spot" : catLabel(w.category));
function SpotPic({ w }: { w: Waypoint }) {
  const src = spotIcon(w);
  return <span className="c2-fspot__pic">{src ? <img src={src} alt="" /> : <WaypointPin category={w.category} color={CATEGORY_COLOR[w.category] || CATEGORY_COLOR.other} size={30} />}</span>;
}

/** The Spots tab (Jan 1 2027, board 05): save where you are, and this lake's spots, nearest first. */
function SpotsView(p: {
  waypoints: Waypoint[]; usable: LiveFix | null; fix: LiveFix | null; denied: boolean; simulated: boolean; pending: number; lastSyncOk: boolean | null;
  onSave: () => void; onPick: (w: Waypoint) => void; onSim: () => void; onRealGps: () => void;
}) {
  const s = useSession();
  const trip = tripOf(s);
  const lake = trip.lakeName;
  // Only this lake's. The full list, every water, opens from a lake on the Explore map
  const mine = p.waypoints.filter((w) => spotOnWater(w, { ...trip, at: p.fix ?? trip.at }));
  const rows = mine.map((w) => ({ w, d: p.usable ? distanceM(p.usable, w) : null }))
    .sort((a, b) => (a.d != null && b.d != null ? a.d - b.d : String(b.w.observed_at || "").localeCompare(String(a.w.observed_at || ""))));
  const why = p.usable ? null : p.denied ? "Location is off for Clarity. Turn it on in Settings." : p.fix ? `GPS is weak (±${Math.round(p.fix.acc ?? 0)} m), so the spot could land in the wrong place.` : "Waiting for GPS.";
  return (
    <FishSheetFrame root title="Spots" onClose={() => setFishTab("now")}
      sub={`${lake || "This water"} · ${mine.length ? `${mine.length} saved` : "none saved yet"}`}>
      <button className="c2-btn c2-ins__primary" disabled={!!why} onClick={p.onSave}>{s.preview ? "Save the preview spot" : "Save spot here"}</button>
      <p className="c2-fsheet__meta">{why ? `${why} ` : ""}{s.preview ? "Press and hold the map to move it first." : "Or press and hold anywhere on the map to save it there."}</p>
      {rows.length === 0 && (
        <div className="c2-fspot__none"><Pin size={34} /><strong>{p.waypoints.length ? "No spots on this water yet" : "Remember your first spot"}</strong>
          <span>Save a dock, a brush pile or a rock that holds fish. Clarity points it out when you come back near.</span></div>
      )}
      <div className="c2-fsheet__rows">
        {rows.map(({ w, d }) => (
          <button key={w.id} className="c2-fsheet__row c2-fspot" onClick={() => p.onPick(w)}>
            <SpotPic w={w} />
            <span className="c2-fsheet__rowtext"><strong>{w.name}</strong><span>{[d != null ? formatDistance(d) : savedShort(w), spotKind(w)].filter(Boolean).join(" · ")}</span></span>
            <Chevron size={20} color="var(--f-accent)" />
          </button>
        ))}
      </div>
      {p.pending > 0 && p.lastSyncOk === false && <p className="c2-fsheet__meta">{p.pending} change{p.pending > 1 ? "s" : ""} will back up when online.</p>}
      <p className="c2-fsheet__meta">
        {p.simulated
          ? <>Using a test position instead of GPS. <button className="c2-fguide__link" onClick={p.onSim}>Move it</button> · <button className="c2-fguide__link" onClick={p.onRealGps}>Use real GPS</button></>
          : !s.preview && <>Not on the water? <button className="c2-fguide__link" onClick={p.onSim}>Set a test position</button></>}
      </p>
    </FishSheetFrame>
  );
}

function ListSheet({ all, lake, ...rest }: {
  all: Waypoint[]; lake: { name: string; spots: Waypoint[] } | null; from: { lat: number; lng: number } | null; fromIsGps: boolean; pending: number; lastSyncOk: boolean | null;
  simulated: boolean; onSim: () => void; onRealGps: () => void; hiddenTypes: Category[];
  onClose: () => void; onAddHere: () => void; onAddOnMap: () => void; onPick: (w: Waypoint) => void;
}) {
  const [every, setEvery] = useState(false);
  const p = { ...rest, waypoints: lake && !every ? lake.spots : all };
  const [q, setQ] = useState("");
  const counts = useMemo(() => {
    const c = new Map<Category, number>();
    for (const w of p.waypoints) c.set(w.category, (c.get(w.category) || 0) + 1);
    return c;
  }, [p.waypoints]);
  const present = CATEGORIES.filter((c) => counts.has(c.id));
  const hiddenCount = p.waypoints.filter((w) => !isShown(w, p.hiddenTypes)).length;
  // Distance order only with a reliable fix; otherwise by when they were saved
  const byDistance = p.fromIsGps || p.simulated;
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = p.waypoints
      .filter((w) => isShown(w, p.hiddenTypes))
      .filter((w) => !needle || w.name.toLowerCase().includes(needle) || (w.note || "").toLowerCase().includes(needle)
        || (w.lake_name || "").toLowerCase().includes(needle) || w.tags.some((t) => t.includes(needle)))
      .map((w) => ({ w, d: byDistance && p.from ? distanceM(p.from, w) : null }));
    return byDistance ? list.sort((a, b) => (a.d ?? 0) - (b.d ?? 0))
      : list.sort((a, b) => String(b.w.observed_at || "").localeCompare(String(a.w.observed_at || "")));
  }, [p.waypoints, p.from?.lat, p.from?.lng, q, p.hiddenTypes, byDistance]);

  return (
    <FishSheetFrame title="Waypoints" onClose={p.onClose} tall sub={lake ? (every ? "All your waters" : lake.name) : undefined}>
      <div className="c2-ftools">
        <button onClick={p.onAddHere}><Crosshair size={20} /> Save here</button>
        <button onClick={p.onAddOnMap}><Pin size={20} /> On map</button>
      </div>
      {p.waypoints.length === 0 && <p className="c2-fsheet__meta">Private to you. Saved on this phone, backed up when online.</p>}
      {p.pending > 0 && p.lastSyncOk === false && <p className="c2-fsheet__meta">{p.pending} change{p.pending > 1 ? "s" : ""} will back up when online.</p>}
      {present.length > 1 && (
        <div className="c2-lib__chips" role="group" aria-label="Show types" style={{ marginTop: 12 }}>
          {present.map((c) => {
            const on = !p.hiddenTypes.includes(c.id);
            return (
              <button key={c.id} role="checkbox" aria-checked={on} className={`c2-lib__chip${on ? " is-on" : ""}`}
                onClick={() => toggleType(c.id)} onContextMenu={(e) => { e.preventDefault(); onlyType(c.id, CATEGORIES.map((x) => x.id)); }}>
                {c.label} {counts.get(c.id)}
              </button>
            );
          })}
          {p.hiddenTypes.length > 0 && <button className="c2-lib__chip" onClick={showAllTypes}>Show all</button>}
        </div>
      )}
      {p.waypoints.length > 6 && (
        <label className="c2-lib__search" style={{ marginTop: 12 }}>
          <input type="search" placeholder="Search name, note, lake, tag" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search waypoints" />
        </label>
      )}
      {rows.length > 0 && <div className="c2-lib__eyebrow">{byDistance ? (p.simulated ? "Nearest to your test position" : "Nearest first") : "Saved spots"}</div>}
      <div className="c2-fsheet__rows" style={{ marginTop: 0 }}>
        {rows.map(({ w, d }) => (
          <button key={w.id} className="c2-fsheet__row" onClick={() => p.onPick(w)}>
            <WaypointPin category={w.category} color={CATEGORY_COLOR[w.category] || CATEGORY_COLOR.other} size={24} />
            <span className="c2-fsheet__rowtext"><strong>{w.name}</strong>{(w.lake_name || w.rejected) && <span>{[w.lake_name, w.rejected ? "not backed up" : null].filter(Boolean).join(" · ")}</span>}</span>
            <span className="c2-fsheet__value">{d != null ? formatDistance(d) : savedShort(w)}</span>
            <Chevron size={18} color="var(--muted)" />
          </button>
        ))}
      </div>
      {p.waypoints.length > 0 && rows.length === 0 && (
        <p className="c2-fsheet__meta">{q ? `No waypoints match “${q}”.` : "All your waypoints are hidden by the filter."}</p>
      )}
      {lake && all.length > lake.spots.length && <button className="c2-fd__link" onClick={() => setEvery(!every)}>{every ? `Only ${lake.name}` : "Show every water"}</button>}
      {hiddenCount > 0 && rows.length > 0 && <p className="c2-fsheet__meta">{hiddenCount} hidden by the filter</p>}
      <p className="c2-fsheet__meta">
        {p.simulated
          ? <>Using a test position instead of GPS. <button className="c2-fguide__link" onClick={p.onSim}>Move it</button> · <button className="c2-fguide__link" onClick={p.onRealGps}>Use real GPS</button></>
          : <>Not on the water? <button className="c2-fguide__link" onClick={p.onSim}>Set my position on the map (test)</button></>}
      </p>
    </FishSheetFrame>
  );
}

function DetailSheet(p: {
  w: Waypoint; fix: LiveFix | null; usableFix: LiveFix | null; ageMs: number | null; denied: boolean; rangeYd: number; isTarget: boolean;
  onClose: () => void; onFish: () => void; onOpenGuide: () => void; onEdit: () => void; onRange: (yd: number) => void;
}) {
  const { w } = p;
  const [range, setRange] = useState(false);
  const v = useGuide(w, p.fix, p.ageMs, p.denied, p.rangeYd);
  const chart = useChartAt(w);
  const band = useDepthBand();
  const pts = useMemo<ProfilePoint[] | null>(
    () => (chart && p.usableFix ? profileAlong(chart, p.usableFix, w, 60) : null),
    [chart, p.usableFix?.lat, p.usableFix?.lng, w.lat, w.lng],
  );
  const spot = targetDepth(w, chart);
  const you = pts?.[0]?.depthFt ?? null;
  const dirLine = !v.has ? v.status : `${v.yards} ${v.unit} · ${v.headingOk && v.clock ? `${v.clock} o'clock` : v.compass}`;
  return (
    <FishSheetFrame title={w.name} sub={["Saved spot", w.lake_name].filter(Boolean).join(" · ")} onClose={p.onClose} tall tab="spots">
      <div className="c2-fspot__top">
        <SpotPic w={w} />
        <div><strong>{spotKind(w)}</strong><span>{dirLine}</span></div>
        <button className="c2-fguide__link is-big" onClick={p.onEdit}>Edit</button>
      </div>
      <button className="c2-fsheet__row" onClick={() => setRange(true)}>
        <span className="c2-frow__ico"><Crosshair size={22} /></span><span className="c2-fsheet__rowtext"><strong>Cast range</strong></span><span className="c2-fsheet__value">{p.rangeYd} yd</span><Chevron size={18} color="var(--muted)" />
      </button>
      <div data-fd-middle>
        {p.isTarget
          ? <button className="c2-btn c2-ins__primary" onClick={p.onOpenGuide}>Show Cast Guide</button>
          : <button className="c2-btn c2-ins__primary" onClick={() => { void startCompass(); p.onFish(); }}>Guide to spot</button>}
      </div>
      {w.note && <p className="c2-fsheet__note">{w.note}</p>}
      {chart && p.usableFix && pts ? (
        <>
          <div className="c2-lib__eyebrow">Mapped depth along the route</div>
          <ProfileChart pts={pts} band={band.on ? band : null} rangeYd={p.rangeYd} />
          <div className="c2-row-between c2-fsheet__meta" style={{ marginTop: 4 }}>
            <span>You · {you != null ? `${Math.round(you)} ft` : "off the chart"}</span>
            <span>Spot · {spot ? `${Math.round(spot.ft)} ft${spot.from === "you" ? " (you entered)" : ""}` : "–"}</span>
          </div>
          <p className="c2-fsheet__meta">Chart confidence unavailable · straight line from you, not a route, and not your lure's depth.</p>
        </>
      ) : (
        <p className="c2-fsheet__meta">{!chart ? (spot ? `Spot depth ${Math.round(spot.ft)} ft (you entered). No depth chart covers this spot.` : "No depth chart covers this spot yet.") : "The depth along the route shows once GPS is good."}</p>
      )}
      <p className="c2-fsheet__meta">{[catLabel(w.category), ...w.tags, savedLabel(w)].filter(Boolean).join(" · ")}</p>
      {w.rejected && <p className="c2-fsheet__note" style={{ color: "#fca5a5" }}>Not backed up: {w.rejected}. Edit or move it to try again.</p>}
      {range && <RangeSheet target={w} v={v} rangeYd={p.rangeYd} onUse={(yd) => { p.onRange(yd); setRange(false); }} onClose={() => setRange(false)} />}
    </FishSheetFrame>
  );
}

/** The spot that didn't save (board 24e): what you typed is here until Retry, above, works. */
function DraftSheet({ d, onClose }: { d: SpotDraft; onClose: () => void }) {
  const [name, setName] = useState(d.w.name || "");
  const [category, setCategory] = useState<Category | undefined>(d.w.category);
  const [types, setTypes] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <FishSheetFrame title={d.id ? "Edit spot" : "Save a spot"} onClose={onClose} tab="spots">
      {d.w.name !== undefined || !d.id ? (
        <>
          <div className="c2-lib__eyebrow">Spot name</div>
          <input className="c2-fspotname" value={name} maxLength={80} aria-label="Spot name" onChange={(e) => { setName(e.target.value); editSpotDraft({ name: e.target.value.trim() || undefined }); }} />
          <button className="c2-fsheet__row" aria-expanded={types} onClick={() => setTypes((v) => !v)}><span className="c2-frow__ico"><Pin size={22} /></span><span className="c2-fsheet__rowtext"><strong>Type</strong></span><span className="c2-fsheet__value">{category && category !== "other" ? catLabel(category) : "Optional"}</span><Chevron size={18} color="var(--muted)" /></button>
          {types && <div className="c2-lib__chips">{CATEGORIES.map((c) => (
            <button key={c.id} className={`c2-lib__chip${category === c.id ? " is-on" : ""}`} onClick={() => { setCategory(c.id); editSpotDraft({ category: c.id }); setTypes(false); }}>{c.label}</button>))}</div>}
        </>
      ) : <p className="c2-fsheet__note">The spot hasn't moved yet.</p>}
      <p className="c2-fsheet__meta">Your phone may be out of storage. This stays here until it saves or you discard it.</p>
      {confirm ? (
        <div className="c2-fended__row"><button onClick={() => setConfirm(false)}>Keep it</button><button className="c2-fdanger" onClick={discardSpot}>Discard</button></div>
      ) : <button className="c2-fd__link is-center" onClick={() => setConfirm(true)}>{d.id ? "Discard changes…" : "Discard draft…"}</button>}
    </FishSheetFrame>
  );
}

function EditSheet(p: { w: Waypoint; isNew: boolean; others: Waypoint[]; onCancel: () => void; onUndo: () => void; onSave: (patch: Partial<Waypoint>) => void; onMove: () => void; onDelete: () => void }) {
  const [name, setName] = useState(p.w.name);
  const [nameTouched, setNameTouched] = useState(!p.isNew);
  const [category, setCategory] = useState<Category>(p.w.category);
  const [tags, setTags] = useState<string[]>(p.w.tags);
  const [note, setNote] = useState(p.w.note || "");
  const [depth, setDepth] = useState(p.w.depth_ft != null ? String(p.w.depth_ft) : "");
  const [confirm, setConfirm] = useState(false);
  const [more, setMore] = useState(false);       // a new spot asks for nothing but a name until you want more
  const depthNum = depth.trim() === "" ? null : Number(depth);
  const depthOk = depthNum == null || (Number.isFinite(depthNum) && depthNum > 0 && depthNum < 400);

  // Name ideas follow the type, feature and depth; the first one is the name until you type or pick
  // No shoreline on the phone: ask for the official one; offline, the ideas just don't appear
  const [ring, setRing] = useState<Pt[] | null>(() => shorelineAt(p.w));
  useEffect(() => {
    if (ring) return;
    let live = true;
    void fetchOfficialWater(p.w.lat, p.w.lng).then((o) => { if (live && o && o.anchors.length >= 3) setRing(o.anchors); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => { if (p.isNew && ring) retitle(category, tags); }, [ring]);   // names itself once the lake is known
  const ideas = (c: Category, t: string[]) => spotNames({
    at: p.w, ring, thing: t[0] || (c === "other" ? null : catLabel(c)), depthFt: depthOk ? depthNum : null, taken: p.others.map((w) => w.name),
  });
  const names = ideas(category, tags);
  const retitle = (c: Category, t: string[]) => { if (!nameTouched) setName(ideas(c, t)[0] || suggestName(c, p.w.id)); };
  const save = () => p.onSave({
    name: name.trim() || p.w.name, category, tags, note: note.trim() || null,
    ...(depthOk && depthNum !== p.w.depth_ft ? { depth_ft: depthNum, depth_source: depthNum != null ? "manual" : null } : {}),
  });

  return (
    // A new spot is already saved: closing keeps it, with whatever was filled in
    <FishSheetFrame title={p.isNew ? "Spot saved" : "Edit spot"} sub={p.isNew ? "Saved on this phone" : undefined} onClose={p.isNew ? save : p.onCancel} tall tab="spots" stop={p.isNew ? "middle" : "expanded"}>
      <span className={`c2-fguide__chip${p.w.source === "gps" ? "" : " is-warn"}`}>{p.w.source === "gps" ? "Saved at your GPS position" : "Map selection · Not GPS"}</span>
      <div className="c2-fedit">
        <label className="c2-fedit__row"><span>Name</span>
          <input value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setNameTouched(true); }} aria-label="Name" />
        </label>
        {names.some((n) => n !== name) && (
          <div className="c2-fedit__row is-col is-ideas"><span>Name ideas</span>
            <div className="c2-lib__chips">
              {names.map((n) => (
                <button key={n} className={`c2-lib__chip${n === name ? " is-on" : ""}`} aria-pressed={n === name}
                  onClick={() => { setName(n); setNameTouched(true); }}>{n}</button>
              ))}
            </div>
          </div>
        )}
        {p.isNew && !more && (
          <button className="c2-fedit__row" onClick={() => setMore(true)}><span>Type, feature and notes</span><span className="c2-fsheet__value">Optional</span></button>
        )}
        {(!p.isNew || more) && <>
        <div className="c2-fedit__row is-col"><span>Type</span>
          <div className="c2-lib__chips">
            {CATEGORIES.map((c) => (
              <button key={c.id} className={`c2-lib__chip${category === c.id ? " is-on" : ""}`} onClick={() => {
                setCategory(c.id);
                retitle(c.id, tags);   // "Northwest laydown" (or "Laydown 3" with no outline) until you choose
              }}>{c.label}</button>
            ))}
          </div>
        </div>
        <div className="c2-fedit__row is-col"><span>Feature (optional)</span>
          <div className="c2-lib__chips">
            {TAGS.map((t) => (
              <button key={t} className={`c2-lib__chip${tags.includes(t) ? " is-on" : ""}`}
                onClick={() => { const next = tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]; setTags(next); retitle(category, next); }}>{t}</button>
            ))}
          </div>
        </div>
        <label className="c2-fedit__row is-col"><span>Notes</span>
          <textarea value={note} maxLength={2000} placeholder="What's here, what worked" onChange={(e) => setNote(e.target.value)} aria-label="Notes" rows={2} />
        </label>
        <label className="c2-fedit__row"><span>Depth check (optional)</span>
          <input inputMode="decimal" value={depth} placeholder="ft from your graph" onChange={(e) => setDepth(e.target.value)} aria-label="Depth in feet" style={{ maxWidth: 150 }} />
        </label>
        </>}
      </div>
      {p.isNew ? (
        <div className="c2-fpairbtn">
          <button className="c2-btn c2-ins__primary" disabled={!depthOk} onClick={save}>Done</button>
          <button className="c2-btn c2-fsoft" onClick={p.onUndo}>Undo save</button>
        </div>
      ) : <button className="c2-btn c2-ins__primary" disabled={!depthOk} onClick={save}>Save</button>}
      {!p.isNew && (confirm ? (
        <div className="c2-fended__row">
          <button onClick={() => setConfirm(false)}>Keep</button>
          <button className="c2-fdanger" onClick={p.onDelete}>Delete spot</button>
        </div>
      ) : (
        <div className="c2-fended__row">
          <button onClick={p.onMove}>Move</button>
          <button className="c2-fdanger" onClick={() => setConfirm(true)}>Delete</button>
        </div>
      ))}
    </FishSheetFrame>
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

function savedShort(w: Waypoint) {
  const t = w.observed_at ? new Date(w.observed_at) : null;
  return t && !isNaN(t.getTime()) ? t.toLocaleDateString([], { month: "short", day: "numeric" }) : "";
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
};
