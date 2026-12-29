// src/pages/LakeBuilder.tsx

import { getSessionState } from "@/lib/session/session-service";
import { sessionRunning } from "@/lib/session/useSession";
import { mapHome } from "@/lib/shell-nav";
import { useKeyboardInset } from "@/components/waypoints/useKeyboardInset";
import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { useLocation, useNavigate } from "react-router-dom";
import { usePlatformAuth, usePlatformUser } from "@/hooks/usePlatformAuth";
import { isNativePlatform } from "@/lib/platform";
import { MapOrb } from "../components/MapOrb";

// --- API ---
// We will call the backend to update geometry if it's a regular user save
import { updateCustomLakeGeometry, updateCustomLakeGeometryMobile, createCustomLake, createCustomLakeMobile } from "@/lib/catches-api";
import { useNativeAuth } from "@/context/NativeAuthContext";
import { fetchOfficialWater, type OfficialWater } from "@/lib/official-water";

// Icon for catch pin
const MapPinIcon = ({ size = 24 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
    <circle cx="12" cy="10" r="3"/>
  </svg>
);

const PolygonIcon = ({ size = 24 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="12 2 19 21 12 17 5 21 12 2"/>
  </svg>
);

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

// --- CONSTANTS ---
const MAX_PINS = 100; // Increased to allow detailed shorelines
const MIN_PINS = 3; // Minimum to form a polygon
const LEASH_DISTANCE_KM = 80.0; // Increased to 80km to support large reservoirs
const ADMIN_EMAIL = "your-email@example.com"; // REPLACE THIS or use env var

// --- LOCAL ICONS ---
const ChevronLeftIcon = ({ size = 24 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M15 18l-6-6 6-6" />
  </svg>
);
const UndoIcon = ({ size = 20 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 7v6h6" />
    <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
  </svg>
);
const TrashIcon = ({ size = 20 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

// --- GEOMETRY HELPERS ---
function getDistance(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371; // km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Calculate polygon area in acres using Shoelace formula on sphere
function calculateAcres(coords: { lat: number; lng: number }[]): number {
  if (coords.length < 3) return 0;
  const R = 6378137; // Earth's radius in meters
  let area = 0;
  for (let i = 0; i < coords.length; i++) {
    const j = (i + 1) % coords.length;
    const p1 = coords[i];
    const p2 = coords[j];
    area +=
      ((p2.lng * Math.PI) / 180 - (p1.lng * Math.PI) / 180) *
      (2 +
        Math.sin((p1.lat * Math.PI) / 180) +
        Math.sin((p2.lat * Math.PI) / 180));
  }
  area = (Math.abs(area) * R * R) / 2.0;
  return Math.round(area * 0.000247105); // Convert sq meters to acres
}

export function LakeBuilder() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { user } = usePlatformUser();
  const { getToken } = usePlatformAuth();
  const nativeAuth = useNativeAuth();

  // Support for catch_upload mode (from CatchLog)
  const mode = state?.mode || "standard"; // "standard" | "catch_upload" | "add"
  const isCatchUploadMode = mode === "catch_upload";
  // Clarity 2.0 "Add to My Waters": name the water, outline it (USGS outline applied
  // when there is one), save -> it's created, outlined, saved, and Explore opens on it.
  const isAddMode = mode === "add";
  // The keyboard covers the bottom of the screen (no resize): the name sheet rides above it
  const keyboard = useKeyboardInset();
  const isKnownLake = state?.knownLake === true; // Skip boundary for known lakes
  const returnTo = state?.returnTo || "/members";

  // Redirect if no state (direct URL access)
  // For catch_upload mode, we allow lat/lng to be 0 (user will drop pin to set anchor)
  useEffect(() => {
    if (!state) {
      navigate(mapHome());
    } else if (!isCatchUploadMode && (!state.lat || !state.lng)) {
      navigate(mapHome());
    }
  }, [state, navigate, isCatchUploadMode]);

  const anchorLat = state?.lat || 0;
  const anchorLng = state?.lng || 0;
  const lakeName = state?.suggestedName || (isAddMode ? "" : "Custom Water");
  const lakeId = state?.lakeId; // Passed from Members.tsx creation

  // State
  const [pins, setPins] = useState<{ lat: number; lng: number }[]>([]);
  const [isLeashWarning, setIsLeashWarning] = useState(false);
  const [saving, setSaving] = useState(false);

  // Catch upload mode state
  const [catchUploadStep, setCatchUploadStep] = useState<"pin" | "boundary">("pin");
  const [catchPinLocation, setCatchPinLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [newLakeName, setNewLakeName] = useState(lakeName);

  // Official USGS outline (optional). Drawing pins by hand still works exactly
  // as before; this only offers a precise shoreline when USGS has one.
  const [official, setOfficial] = useState<OfficialWater | null>(null);
  const [officialLoading, setOfficialLoading] = useState(false);
  const [usingOfficial, setUsingOfficial] = useState(false);
  const usingOfficialRef = useRef(false);
  useEffect(() => {
    usingOfficialRef.current = usingOfficial;
  }, [usingOfficial]);

  // Refs
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const anchorMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const catchPinMarkerRef = useRef<mapboxgl.Marker | null>(null);

  // Admin Check
  const isAdmin = user?.primaryEmailAddress?.emailAddress === ADMIN_EMAIL;

  // --- MAP INIT ---
  useEffect(() => {
    if (!mapContainer.current) return;

    mapboxgl.accessToken = MAPBOX_TOKEN;
    const m = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/satellite-streets-v12",
      center: [anchorLng, anchorLat],
      zoom: 13, // Zoomed out slightly to accommodate larger leash
      pitch: 0,
      attributionControl: false,
    });

    mapRef.current = m;

    // Add Anchor Marker (Blue Orb)
    const el = document.createElement("div");
    el.className = "orb-anchor";
    new mapboxgl.Marker({ element: el })
      .setLngLat([anchorLng, anchorLat])
      .addTo(m);

    // Click to Add Pin
    m.on("click", (e) => {
      // Official outline in use: taps don't edit it (Clear returns to drawing)
      if (usingOfficialRef.current) return;
      // In catch_upload mode, first click sets catch pin
      if (isCatchUploadMode && catchUploadStep === "pin") {
        setCatchPinLocation({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        return;
      }

      // Leash check (only in standard mode or boundary step)
      if (!isCatchUploadMode || catchUploadStep === "boundary") {
        const checkLat = isCatchUploadMode && catchPinLocation ? catchPinLocation.lat : anchorLat;
        const checkLng = isCatchUploadMode && catchPinLocation ? catchPinLocation.lng : anchorLng;

        const dist = getDistance(
          checkLat,
          checkLng,
          e.lngLat.lat,
          e.lngLat.lng,
        );
        if (dist > LEASH_DISTANCE_KM) {
          setIsLeashWarning(true);
          setTimeout(() => setIsLeashWarning(false), 3000);
          return;
        }

        setPins((prev) => {
          if (prev.length >= MAX_PINS) return prev;
          return [...prev, { lat: e.lngLat.lat, lng: e.lngLat.lng }];
        });
      }
    });

    return () => m.remove();
  }, [anchorLat, anchorLng, isCatchUploadMode]);

  // --- RENDER CATCH PIN (catch_upload mode) ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isCatchUploadMode) return;

    // Remove existing catch pin marker
    if (catchPinMarkerRef.current) {
      catchPinMarkerRef.current.remove();
      catchPinMarkerRef.current = null;
    }

    if (!catchPinLocation) return;

    // Create catch pin marker
    const el = document.createElement("div");
    el.className = "catch-pin-marker";
    el.innerHTML = `<svg width="32" height="32" viewBox="0 0 24 24" fill="#4A90E2" stroke="#fff" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3" fill="#fff"/></svg>`;

    catchPinMarkerRef.current = new mapboxgl.Marker({ element: el })
      .setLngLat([catchPinLocation.lng, catchPinLocation.lat])
      .addTo(map);

    // Center map on the pin
    map.flyTo({ center: [catchPinLocation.lng, catchPinLocation.lat], zoom: 14 });
  }, [catchPinLocation, isCatchUploadMode]);

  // --- OFFICIAL OUTLINE LOOKUP ---
  // Standard mode: at the lake's anchor. Catch upload: once the catch pin is set
  // and the user moves to the boundary step.
  const lookupPoint = isCatchUploadMode
    ? catchUploadStep === "boundary" ? catchPinLocation : null
    : anchorLat && anchorLng ? { lat: anchorLat, lng: anchorLng } : null;
  useEffect(() => {
    if (!lookupPoint || isKnownLake) return;
    const ctrl = new AbortController();
    setOfficialLoading(true);
    fetchOfficialWater(lookupPoint.lat, lookupPoint.lng, ctrl.signal).then((w) => {
      if (ctrl.signal.aborted) return;
      setOfficial(w);
      setOfficialLoading(false);
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupPoint?.lat, lookupPoint?.lng, isKnownLake]);

  // Add mode: use the official outline as soon as it arrives (the angler can Edit it)
  useEffect(() => {
    if (isAddMode && official && !usingOfficial && pins.length === 0) applyOfficialOutline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAddMode, official]);

  const applyOfficialOutline = () => {
    if (!official) return;
    setPins(official.anchors);
    setUsingOfficial(true);
    if (isCatchUploadMode && official.name && newLakeName === lakeName) {
      setNewLakeName(official.name);
    }
    const map = mapRef.current;
    if (map && official.bbox) {
      const [a, b, c, d] = official.bbox;
      map.fitBounds([[a, b], [c, d]], { padding: 60, maxZoom: 16, duration: 800 });
    }
  };

  // --- RENDER PINS & LINES ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Clear existing markers
    markersRef.current.forEach((mk) => mk.remove());
    markersRef.current = [];

    // Clear existing line layer
    if (map.getSource("boundary-source")) {
      if (map.getLayer("boundary-line")) map.removeLayer("boundary-line");
      if (map.getLayer("boundary-fill")) map.removeLayer("boundary-fill");
      map.removeSource("boundary-source");
    }

    if (pins.length === 0) return;

    // Draw Line/Polygon
    const coords: number[][] = pins.map((p) => [p.lng, p.lat]);
    // Close the loop if 3+ points
    if (pins.length >= 3) coords.push(coords[0]);

    map.addSource("boundary-source", {
      type: "geojson",
      data: {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [coords],
        },
      },
    });

    map.addLayer({
      id: "boundary-fill",
      type: "fill",
      source: "boundary-source",
      layout: {},
      paint: {
        "fill-color": "#4A90E2",
        "fill-opacity": 0.2,
      },
    });

    map.addLayer({
      id: "boundary-line",
      type: "line",
      source: "boundary-source",
      layout: {
        "line-join": "round",
        "line-cap": "round",
      },
      paint: {
        "line-color": usingOfficial ? "#38BDF8" : "#4A90E2",
        "line-width": usingOfficial ? 2.5 : 3,
        ...(usingOfficial ? {} : { "line-dasharray": [2, 1] }),
      },
    });

    // Official outline: hundreds of shoreline points, so no numbered markers
    if (usingOfficial) return;

    // Add Pins
    pins.forEach((p, idx) => {
      const el = document.createElement("div");
      el.className = "builder-pin";
      el.innerText = (idx + 1).toString();
      el.onclick = (e) => {
        e.stopPropagation(); // Prevent map click
        // Remove this pin
        setPins((prev) => prev.filter((_, i) => i !== idx));
      };

      const marker = new mapboxgl.Marker({ element: el })
        .setLngLat([p.lng, p.lat])
        .addTo(map);
      markersRef.current.push(marker);
    });
  }, [pins, usingOfficial]);

  // --- ACTIONS ---
  const handleUndo = () => setPins((prev) => prev.slice(0, -1));
  const handleClear = () => {
    setPins([]);
    setUsingOfficial(false);
  };
  // USGS acreage is surveyed; the drawn-polygon estimate is the fallback.
  const outlineAcres = () =>
    usingOfficial && official?.acres ? official.acres : calculateAcres(pins);

  /** Create the custom lake (name + outline) and return its id. */
  const createLake = async (name: string, at: { lat: number; lng: number }): Promise<string> => {
    const input = { name, lat: at.lat, lng: at.lng, city: state?.city || undefined, state: state?.state || undefined, anchors: pins };
    if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
      const result: any = await createCustomLakeMobile(nativeAuth.userEmail, nativeAuth.userId, input);
      if (!result.success) {
        if (result.existing_lake?.id) return result.existing_lake.id;
        throw new Error(result.error || "Failed to create lake");
      }
      return result.lake_id;
    }
    const token = await getToken();
    if (!token) throw new Error("No auth token");
    const result: any = await createCustomLake(input, token);
    if (!("lake_id" in result) || !result.lake_id) {
      if (result.existing_lake?.id) return result.existing_lake.id;
      throw new Error(result.error || "Failed to create lake");
    }
    return result.lake_id;
  };

  const saveGeometry = async (id: string, acres: number) => {
    if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
      await updateCustomLakeGeometryMobile(nativeAuth.userEmail, nativeAuth.userId, id, pins, acres);
    } else {
      const token = await getToken();
      if (!token) throw new Error("No Auth");
      await updateCustomLakeGeometry(id, pins, token, acres);
    }
  };

  const handleSave = async () => {
    if (pins.length < MIN_PINS) return;
    if (isAddMode && !newLakeName.trim()) return;
    setSaving(true);

    // ADD MODE (Clarity 2.0): create, outline, save to My Waters, open in Explore
    if (isAddMode) {
      try {
        const acres = outlineAcres();
        const id = await createLake(newLakeName.trim(), { lat: anchorLat, lng: anchorLng });
        await saveGeometry(id, acres);
        const mw = await import("@/lib/my-waters");
        const water = { lake_type: "custom" as const, lake_id: id, lake_key: `custom:${id}`, name: newLakeName.trim() };
        try {
          await mw.saveWater(water);
        } catch (e: any) {
          if (e?.code !== "limit") throw e;      // lake is created and outlined; only saving hit the limit
        }
        await mw.loadMyWaters();
        if (state?.setHome) {
          const saved = mw.getMyWatersState().saved.find((w) => w.lake_type === "custom" && w.lake_id === id);
          if (saved) await mw.setHome(saved).catch(() => undefined);
        }
        mw.setCurrent(`custom:${id}`);
        navigate(returnTo === "/members" ? "/explore" : returnTo);
      } catch (err) {
        console.error("Add lake failed:", err);
        alert("Couldn't save this lake. Your outline is still here — try again.");
      } finally {
        setSaving(false);
      }
      return;
    }

    // CATCH UPLOAD MODE: Create lake, save geometry, return with coords
    if (isCatchUploadMode) {
      try {
        const acres = outlineAcres();
        const catchLat = catchPinLocation?.lat || pins[0].lat;
        const catchLng = catchPinLocation?.lng || pins[0].lng;

        let newLakeId: string;

        if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
          // Create lake via mobile endpoint
          const result = await createCustomLakeMobile(
            nativeAuth.userEmail,
            nativeAuth.userId,
            {
              name: newLakeName,
              lat: catchLat,
              lng: catchLng,
              anchors: pins,
            }
          );
          if (!result.success) throw new Error("Failed to create lake");
          newLakeId = result.lake_id;
          // Save geometry
          await updateCustomLakeGeometryMobile(
            nativeAuth.userEmail,
            nativeAuth.userId,
            newLakeId,
            pins,
            acres
          );
        } else {
          // Web: use Clerk JWT
          const token = await getToken();
          if (!token) throw new Error("No auth token");
          const result = await createCustomLake({
            name: newLakeName,
            lat: catchLat,
            lng: catchLng,
            anchors: pins,
          }, token);
          if (!('lake_id' in result)) throw new Error("Failed to create lake");
          newLakeId = result.lake_id;
          await updateCustomLakeGeometry(newLakeId, pins, token, acres);
        }

        // Return to catch form with all data
        navigate(returnTo, {
          state: {
            fromLakeBuilder: true,
            lakeId: newLakeId,
            lakeName: newLakeName,
            catchLat,
            catchLng,
          },
        });
      } catch (err) {
        console.error("Catch upload save failed:", err);
        alert("Failed to save lake. Please try again.");
      } finally {
        setSaving(false);
      }
      return;
    }

    // ADMIN MODE: Export JSON
    if (isAdmin) {
      const exportData = {
        name: lakeName,
        city: state?.city || "",
        state: state?.state || "",
        latitude: anchorLat,
        longitude: anchorLng,
        acres: 0, // Placeholder
        tier: 3,
        anchors: pins, // The raw array
      };

      console.log("--- ADMIN JSON EXPORT ---");
      console.log(JSON.stringify(exportData, null, 2));

      try {
        await navigator.clipboard.writeText(
          JSON.stringify(exportData, null, 2),
        );
        alert("JSON copied to clipboard! Check console as well.");
      } catch (e) {
        alert("Check console for JSON.");
      }
      setSaving(false);
      return;
    }

    // USER MODE: Save to DB. An unsaved water opened from the map arrives without
    // an id ("Lake Builder will create the custom lake"): create and save it first.
    let targetLakeId: string | undefined = lakeId;
    if (!targetLakeId) {
      try {
        targetLakeId = await createLake(lakeName || "Custom Water", { lat: anchorLat, lng: anchorLng });
        const mw = await import("@/lib/my-waters");
        await mw.saveWater({ lake_type: "custom", lake_id: targetLakeId, lake_key: `custom:${targetLakeId}`, name: lakeName })
          .catch(() => undefined);   // free limit: the lake still exists with its outline
      } catch (err) {
        console.error(err);
        alert("Failed to save this lake. Please try again.");
        setSaving(false);
        return;
      }
    }

    try {
      // Calculate acres from polygon
      const acres = outlineAcres();
      console.log("Calculated acres:", acres);

      // Use mobile auth on native platforms, Clerk JWT on web
      if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
        console.log("[LakeBuilder] Using mobile auth for geometry save");
        await updateCustomLakeGeometryMobile(
          nativeAuth.userEmail,
          nativeAuth.userId,
          targetLakeId,
          pins,
          acres
        );
      } else {
        const token = await getToken();
        if (!token) throw new Error("No Auth");
        await updateCustomLakeGeometry(targetLakeId, pins, token, acres);
      }

      // Clarity 2.0, not fishing: back to Explore on this lake with its new shoreline
      if (mapHome() === "/explore" && !sessionRunning(getSessionState())) {
        const mw = await import("@/lib/my-waters");
        await mw.loadMyWaters().catch(() => undefined);
        mw.setCurrent(`custom:${targetLakeId}`);
        navigate("/explore");
        return;
      }
      // --- UPDATED NAVIGATION ---
      // Send refresh signal to Members.tsx (fishing screen, today's app)
      navigate("/members", {
        state: {
          refresh: true,
          lakeId: targetLakeId,
          timestamp: Date.now(),
        },
      });
    } catch (err) {
      console.error(err);
      alert("Failed to save boundary.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "#000", zIndex: 9999 }}
    >
      {/* HEADER */}
      <div className="builder-header">
        <button onClick={() => (isAddMode ? navigate(-1) : navigate(isCatchUploadMode ? "/insights" : "/members"))} className="header-btn">
          {!isAddMode && <ChevronLeftIcon />} Cancel
        </button>
        <div className="header-title">
          {isAddMode ? <div className="title-name">Lake Builder</div> : <>
          <div className="title-label">
            {isCatchUploadMode
              ? isKnownLake
                ? "Mark Catch Location"
                : catchUploadStep === "pin" ? "Step 1 of 2" : "Step 2 of 2"
              : "Outlining"}
          </div>
          <div className="title-name">
            {isCatchUploadMode ? newLakeName : lakeName}
          </div>
          </>}
        </div>
        {isAddMode ? <span style={{ width: 64 }} /> : <button
          onClick={handleSave}
          disabled={pins.length < MIN_PINS || saving}
          className="header-btn save"
          style={{ opacity: pins.length < MIN_PINS ? 0.5 : 1 }}
        >
          {saving ? "Saving..." : isAdmin ? "Export" : "Save"}
        </button>}
      </div>

      {/* CATCH UPLOAD PROMPTS */}
      {isCatchUploadMode && (
        <div className="catch-upload-prompt">
          {catchUploadStep === "pin" ? (
            <>
              <div className="prompt-icon"><MapPinIcon size={28} /></div>
              <h3>Drop a Pin</h3>
              <p>Tap the map to mark where you caught this fish</p>
            </>
          ) : (
            <>
              <div className="prompt-icon"><PolygonIcon size={28} /></div>
              <h3>Outline the Lake</h3>
              <p>Tap around the shoreline to draw the boundary</p>
            </>
          )}
        </div>
      )}

      {/* CATCH PIN CONFIRM BUTTON */}
      {isCatchUploadMode && catchUploadStep === "pin" && catchPinLocation && (
        <div className="catch-pin-confirm">
          <button
            className="confirm-pin-btn"
            onClick={() => {
              if (isKnownLake) {
                // Known lake - just return with coordinates, no boundary needed
                navigate(returnTo, {
                  state: {
                    fromLakeBuilder: true,
                    lakeName: newLakeName,
                    catchLat: catchPinLocation.lat,
                    catchLng: catchPinLocation.lng,
                  },
                });
              } else {
                // Unknown lake - proceed to boundary step
                setCatchUploadStep("boundary");
              }
            }}
          >
            Confirm Location
          </button>
        </div>
      )}

      {/* MAP */}
      <div ref={mapContainer} style={{ position: "absolute", inset: 0 }} />

      {/* WARNING TOAST */}
      {isLeashWarning && (
        <div className="leash-warning">Keep outline near the center marker</div>
      )}

      {/* OFFICIAL OUTLINE OFFER */}
      {!isAddMode && !(isCatchUploadMode && catchUploadStep === "pin") && !usingOfficial && official && (
        <div className={`official-card ${isNativePlatform() ? "native-ios" : ""}`}>
          <div className="official-info">
            <div className="official-title">Official outline available</div>
            <div className="official-sub">
              {official.name || "USGS waterbody"}
              {official.acres ? ` · ${official.acres.toLocaleString()} acres` : ""}
            </div>
          </div>
          <button className="official-btn" onClick={applyOfficialOutline}>
            Use it
          </button>
        </div>
      )}
      {!isAddMode && !(isCatchUploadMode && catchUploadStep === "pin") && officialLoading && !official && pins.length === 0 && (
        <div className={`official-card subtle ${isNativePlatform() ? "native-ios" : ""}`}>
          <div className="official-sub">Looking for an official outline…</div>
        </div>
      )}

      {/* ADD MODE SHEET: name, outline, save */}
      {isAddMode && (
        <div className="add-sheet" style={keyboard ? { bottom: keyboard, paddingBottom: 16, borderRadius: 18 } : undefined}>
          <label className="add-label" htmlFor="lake-name">Lake name</label>
          <input id="lake-name" className="add-input" value={newLakeName} placeholder="Name this water"
            onChange={(e) => setNewLakeName(e.target.value)} autoComplete="off" maxLength={80} />
          <div className="add-outline">
            {usingOfficial ? (
              <span>USGS outline{official?.acres ? <span style={{ opacity: 0.6 }}> · {official.acres.toLocaleString()} ac</span> : null}</span>
            ) : pins.length ? (
              <span>Your outline <span style={{ opacity: 0.6 }}>· {pins.length} points</span></span>
            ) : (
              <span style={{ opacity: 0.7 }}>{officialLoading ? "Looking for an official outline…" : "Tap around the shoreline to outline it"}</span>
            )}
            {usingOfficial ? (
              <button className="add-link" onClick={handleClear}>Edit</button>
            ) : pins.length ? (
              <span style={{ display: "flex", gap: 14 }}>
                <button className="add-link" onClick={handleUndo}>Undo</button>
                <button className="add-link" onClick={handleClear}>Clear</button>
              </span>
            ) : official ? (
              <button className="add-link" onClick={applyOfficialOutline}>Use USGS outline</button>
            ) : null}
          </div>
          <button className="add-save" onClick={handleSave}
            disabled={saving || pins.length < MIN_PINS || !newLakeName.trim()}>
            {saving ? "Saving…" : "Save lake"}
          </button>
        </div>
      )}

      {/* FOOTER CONTROLS - Only show during boundary drawing, not during pin drop */}
      {!isAddMode && !(isCatchUploadMode && catchUploadStep === "pin") && (
        <div className={`builder-footer ${isNativePlatform() ? "native-ios" : ""}`}>
          {usingOfficial ? (
            <div className="pin-counter official-label">
              USGS outline
              {official?.acres ? <span style={{ opacity: 0.5 }}> · {official.acres.toLocaleString()} ac</span> : null}
            </div>
          ) : (
            <div className="pin-counter">
              <span style={{ color: pins.length >= MAX_PINS ? "#EF4444" : "#fff" }}>
                {pins.length}
              </span>
              <span style={{ opacity: 0.5 }}>/{MAX_PINS} pts</span>
            </div>
          )}

          <div className="footer-actions">
            <button
              onClick={handleUndo}
              disabled={pins.length === 0 || usingOfficial}
              className="action-btn"
            >
              <UndoIcon /> Undo
            </button>
            <button
              onClick={handleClear}
              disabled={pins.length === 0}
              className="action-btn"
            >
              <TrashIcon /> Clear
            </button>
          </div>
        </div>
      )}

      <style>{`
        .add-sheet {
          position: absolute; left: 0; right: 0; bottom: 0; z-index: 12;
          background: rgba(8, 15, 23, 0.96); backdrop-filter: blur(14px);
          border-top: 1px solid rgba(238,242,247,0.1); border-radius: 18px 18px 0 0;
          padding: 16px 16px calc(env(safe-area-inset-bottom, 0px) + 16px); color: #eef2f7;
        }
        .add-label { display: block; font-weight: 700; font-size: 15px; margin-bottom: 8px; }
        .add-input {
          width: 100%; box-sizing: border-box; min-height: 46px; border-radius: 10px; padding: 0 12px;
          background: rgba(238,242,247,0.06); border: 1px solid rgba(238,242,247,0.18); color: #fff; font-size: 16px;
        }
        .add-outline {
          display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px;
          min-height: 46px; padding: 0 12px; border-radius: 10px; border: 1px solid rgba(238,242,247,0.12); font-size: 15px;
        }
        .add-link { background: none; border: none; color: #328BDC; font-weight: 700; font-size: 15px; cursor: pointer; min-height: 44px; }
        .add-save {
          width: 100%; margin-top: 14px; min-height: 50px; border-radius: 12px; border: none;
          background: #328BDC; color: #fff; font-weight: 700; font-size: 16px; cursor: pointer;
        }
        .add-save:disabled { background: rgba(238,242,247,0.12); color: rgba(238,242,247,0.5); cursor: default; }
        .builder-header {
          position: absolute; top: 0; left: 0; right: 0;
          height: calc(60px + env(safe-area-inset-top, 0px));
          padding-top: env(safe-area-inset-top, 0px);
          background: rgba(10, 10, 10, 0.85);
          backdrop-filter: blur(12px);
          border-bottom: 1px solid rgba(255,255,255,0.1);
          display: flex; align-items: center; justify-content: space-between;
          padding-left: 16px;
          padding-right: 16px;
          z-index: 10;
        }
        .header-btn {
          background: transparent; border: none; color: #fff;
          font-weight: 600; font-size: 0.95rem;
          display: flex; align-items: center; gap: 6px;
          cursor: pointer;
        }
        .header-btn.save { color: #4A90E2; }
        .header-title { text-align: center; }
        .title-label { font-size: 0.7rem; opacity: 0.6; text-transform: uppercase; letter-spacing: 1px; }
        .title-name { font-weight: 700; font-size: 1rem; }

        .builder-footer {
          position: absolute; bottom: calc(env(safe-area-inset-bottom, 0px) + 30px); left: 50%; transform: translateX(-50%);
          width: 90%; max-width: 400px;
          background: rgba(20, 20, 20, 0.9);
          backdrop-filter: blur(16px);
          border: 1px solid rgba(255,255,255,0.15);
          border-radius: 20px;
          padding: 12px 20px;
          display: flex; align-items: center; justify-content: space-between;
          z-index: 10;
          box-shadow: 0 10px 30px rgba(0,0,0,0.5);
        }
        .builder-footer.native-ios {
          bottom: calc(env(safe-area-inset-bottom, 0px) + 10px);
        }
        .pin-counter { font-family: monospace; font-size: 1.1rem; font-weight: 700; }
        .footer-actions { display: flex; gap: 16px; }
        .action-btn {
          background: rgba(255,255,255,0.1); border: none; border-radius: 8px;
          padding: 8px 12px; color: #fff; font-size: 0.85rem;
          display: flex; align-items: center; gap: 6px; cursor: pointer;
        }
        .action-btn:disabled { opacity: 0.3; }

        .official-card {
          position: absolute; bottom: calc(env(safe-area-inset-bottom, 0px) + 100px); left: 50%; transform: translateX(-50%);
          width: 90%; max-width: 400px;
          background: rgba(20, 20, 20, 0.92); backdrop-filter: blur(16px);
          border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 16px;
          padding: 12px 14px 12px 18px;
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          z-index: 10; color: #fff;
        }
        .official-card.native-ios { bottom: calc(env(safe-area-inset-bottom, 0px) + 80px); }
        .official-card.subtle { border-color: rgba(255,255,255,0.12); justify-content: center; }
        .official-title { font-weight: 700; font-size: 0.9rem; }
        .official-sub { font-size: 0.8rem; opacity: 0.65; }
        .official-btn {
          background: #38BDF8; color: #04121c; border: none; border-radius: 10px;
          padding: 10px 16px; font-weight: 700; font-size: 0.9rem; cursor: pointer; flex-shrink: 0;
        }
        .official-label { font-family: inherit; font-size: 0.95rem; color: #38BDF8; }

        /* Map Markers */
        .orb-anchor {
          width: 20px; height: 20px;
          background: #4A90E2; border-radius: 50%;
          box-shadow: 0 0 0 4px rgba(74, 144, 226, 0.3);
          animation: anchor-pulse 2s infinite;
        }
        @keyframes anchor-pulse {
          0% { box-shadow: 0 0 0 0 rgba(74, 144, 226, 0.6); }
          70% { box-shadow: 0 0 0 10px rgba(74, 144, 226, 0); }
          100% { box-shadow: 0 0 0 0 rgba(74, 144, 226, 0); }
        }

        .builder-pin {
          width: 24px; height: 24px;
          background: #fff; border: 2px solid #4A90E2;
          border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          color: #4A90E2; font-weight: 800; font-size: 0.75rem;
          cursor: pointer;
          box-shadow: 0 2px 5px rgba(0,0,0,0.3);
          transition: transform 0.1s;
        }
        .builder-pin:active { transform: scale(0.9); }

        .leash-warning {
          position: absolute; top: 80px; left: 50%; transform: translateX(-50%);
          background: rgba(239, 68, 68, 0.9); color: white;
          padding: 8px 16px; border-radius: 20px; font-weight: 600; font-size: 0.9rem;
          z-index: 10; animation: fade-in 0.3s;
        }
        @keyframes fade-in { from { opacity: 0; transform: translate(-50%, -10px); } to { opacity: 1; transform: translate(-50%, 0); } }

        /* Catch Upload Mode Styles */
        .catch-upload-prompt {
          position: absolute;
          top: calc(env(safe-area-inset-top, 0px) + 80px);
          left: 20px;
          right: 20px;
          background: rgba(10, 10, 10, 0.9);
          backdrop-filter: blur(12px);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 16px;
          padding: 20px;
          text-align: center;
          z-index: 10;
          color: #fff;
        }
        .catch-upload-prompt .prompt-icon {
          width: 50px;
          height: 50px;
          border-radius: 50%;
          background: rgba(74, 144, 226, 0.15);
          color: #4A90E2;
          display: flex;
          align-items: center;
          justify-content: center;
          margin: 0 auto 12px;
        }
        .catch-upload-prompt h3 {
          margin: 0 0 6px;
          font-size: 1.1rem;
          font-weight: 700;
        }
        .catch-upload-prompt p {
          margin: 0;
          font-size: 0.9rem;
          opacity: 0.7;
        }

        .catch-pin-confirm {
          position: absolute;
          bottom: calc(env(safe-area-inset-bottom, 0px) + 120px);
          left: 20px;
          right: 20px;
          z-index: 10;
        }
        .confirm-pin-btn {
          width: 100%;
          padding: 16px;
          background: linear-gradient(135deg, #4A90E2 0%, #357ABD 100%);
          border: none;
          border-radius: 14px;
          color: #fff;
          font-weight: 700;
          font-size: 1rem;
          cursor: pointer;
          box-shadow: 0 8px 24px rgba(74, 144, 226, 0.3);
        }

        .catch-pin-marker {
          cursor: pointer;
          filter: drop-shadow(0 2px 4px rgba(0,0,0,0.3));
        }
      `}</style>
    </div>
  );
}
