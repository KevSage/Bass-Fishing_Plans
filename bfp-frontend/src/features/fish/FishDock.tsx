// src/features/fish/FishDock.tsx
//
// Fish mode controls while a trip runs (Dec 31 2026, ChatGPT Fish boards 01, 05, 18):
//   dock       Spots · Plan | big Camera | Catch log · Trip   (Preview: View plan · Exit preview)
//   map rail   Map tools (zoom, Locate, Fit lake, style, layers, depth band) and Locate
// Session controls live under the fishing timer (FinderOverlay's top bar). Every tool
// here opens over the map and closes back to it: the session, GPS, Cast Guide target,
// depth band and map framing are never changed by opening or closing one.

import { useEffect, useState } from "react";
import type mapboxgl from "mapbox-gl";
import { getCurrentPosition } from "@/lib/platform";
import { useSession } from "@/lib/session/useSession";
import { openWaypointList, setMapTools } from "@/lib/map-tools";
import { endSession } from "@/lib/session/session-service";
import { setFishSheet, useFishSheet } from "./fish-ui";
import { FishSheetFrame } from "./FishSheets";
import { setFishLayer, useFishLayers } from "@/lib/fish-layers";
import { bandLabel, useDepthBand } from "@/lib/depth-band";
import { Camera, Chevron, Clock, Doc, Frame, Layers, Locate, Minus, Pin, Plus } from "@/design/icons";
import { fitBounds } from "./fish-view";
import { FishPlanSheet } from "./FishPlanSheet";
import { MAP_STYLES, mapStyleIndex, saveMapStyle } from "@/lib/map-style";

export { MAP_STYLES } from "@/lib/map-style";

type Props = {
  map: mapboxgl.Map | null;
  onCamera: () => void;
  onCatchLog: () => void;
  /** Development preview only (/dev/fish): show the Pro plan sheet signed out. */
  devPro?: boolean;
};

export function FishDock({ map, onCamera, onCatchLog, devPro = false }: Props) {
  const s = useSession();
  const sheet = useFishSheet();
  const [notice, setNotice] = useState<string | null>(null);

  const say = (t: string) => {
    setNotice(t);
    window.setTimeout(() => setNotice((n) => (n === t ? null : n)), 3500);
  };

  // Mapbox's own zoom/locate buttons hide while Fish mode is up
  useEffect(() => {
    document.body.classList.add("c2-fishing");
    return () => document.body.classList.remove("c2-fishing");
  }, []);

  const zoom = (d: number) => map?.easeTo({ zoom: Math.round(map.getZoom()) + d, duration: 250 });

  const locate = async () => {
    if (!map) return;
    const f = s.lastFix;
    if (f && !s.preview) {
      setMapTools({ follow: true });
      map.easeTo({ center: [f.lng, f.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 600 });
      return;
    }
    try {
      const pos = await getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
      if (!s.preview) setMapTools({ follow: true });
      map.easeTo({ center: [pos.longitude, pos.latitude], zoom: Math.max(map.getZoom(), 15.5), duration: 600 });
    } catch {
      say("Location is off for Clarity.");
    }
  };

  const fit = () => {
    if (!map) return;
    const b = fitBounds({
      outline: s.identity?.outline, chartBbox: s.depthLake?.bbox ?? null,
      trail: s.trail.map((p) => ({ lat: p.lat, lng: p.lng })), fix: s.lastFix,
    });
    if (!b) {
      say("No shoreline for this water yet. Use Locate to find yourself.");
      return;
    }
    setMapTools({ follow: false });   // otherwise the next fix pulls the map back to you
    map.fitBounds(b, { padding: { top: 150, bottom: 300, left: 40, right: 90 }, maxZoom: 16.5, duration: 700 });
  };

  return (
    <div className="c2 c2-fish">
      <div className="c2-fish-rail" role="toolbar" aria-label="Map controls">
        <button className="c2-fish-rail__btn" onClick={() => setFishSheet("tools")} aria-label="Map tools"><Layers /></button>
        <button className="c2-fish-rail__btn" onClick={locate} aria-label="Locate me"><Locate /></button>
      </div>

      {notice && <div className="c2-fish-notice" role="status">{notice}</div>}

      {s.preview ? (
        <nav className="c2-fish-dock is-preview" aria-label="Preview">
          <button className="c2-btn c2-ins__secondary" onClick={() => setFishSheet("plan")}>View plan</button>
          <button className="c2-btn c2-ins__primary" onClick={() => void endSession()}>Exit preview</button>
        </nav>
      ) : (
        <nav className="c2-fish-dock" aria-label="Fishing tools">
          <button className="c2-fish-dock__btn" onClick={openWaypointList}><Pin size={26} /><span>Spots</span></button>
          <button className="c2-fish-dock__btn" onClick={() => setFishSheet("plan")}><Doc size={26} /><span>Plan</span></button>
          <button className="c2-fish-dock__shutter" onClick={onCamera} aria-label="Camera: log a catch"><Camera size={32} /></button>
          <button className="c2-fish-dock__btn" onClick={onCatchLog}><FishLogIcon /><span>Catch log</span></button>
          <button className="c2-fish-dock__btn" onClick={() => setFishSheet("trip")}><Clock size={26} /><span>Trip</span></button>
        </nav>
      )}

      {sheet === "tools" && <MapToolsSheet map={map} onClose={() => setFishSheet(null)} zoom={zoom} locate={() => { void locate(); setFishSheet(null); }} fit={() => { fit(); setFishSheet(null); }} />}
      {sheet === "plan" && <FishPlanSheet onClose={() => setFishSheet(null)} devPro={devPro} />}
    </div>
  );
}

const FishLogIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 12c2.5-4 6-5.5 9.5-5.5S18.5 9 21 12c-2.5 3-5 5.5-8.5 5.5S5.5 16 3 12z" /><path d="M21 8.5v7M7.5 11.5h.01" />
  </svg>
);

/** Map tools (board 05): zoom, Locate and Fit lake, the shared map style, and what's on the map. */
function MapToolsSheet({ map, onClose, zoom, locate, fit }: { map: mapboxgl.Map | null; onClose: () => void; zoom: (d: number) => void; locate: () => void; fit: () => void }) {
  const s = useSession();
  const layers = useFishLayers();
  const band = useDepthBand();
  const [style, setStyle] = useState(mapStyleIndex);
  const pick = (i: number) => {
    if (i === style) return;
    setStyle(i);
    saveMapStyle(i);
    map?.setStyle(MAP_STYLES[i].url);   // overlays redraw themselves on style.load
  };
  const chart = !!s.depthLake;
  return (
    <FishSheetFrame title="Map tools" onClose={onClose}>
      <div className="c2-ftools">
        <button onClick={() => zoom(-1)}><Minus size={20} /> Zoom out</button>
        <button onClick={() => zoom(1)}><Plus size={20} /> Zoom in</button>
        <button onClick={locate}><Locate size={20} /> Locate</button>
        <button onClick={fit}><Frame size={20} /> Fit lake</button>
      </div>
      <div className="c2-lib__eyebrow">Map style</div>
      <div className="c2-tabs c2-ftools__styles" role="radiogroup" aria-label="Map style">
        {MAP_STYLES.map((x, i) => (
          <button key={x.label} role="radio" aria-checked={i === style} className={i === style ? "is-on" : ""} onClick={() => pick(i)}>{x.label}</button>
        ))}
      </div>
      <div className="c2-fsheet__rows">
        {chart && (
          <button className="c2-fsheet__row" onClick={() => setFishSheet("band")}>
            <span className="c2-fband-ico" aria-hidden />
            <span className="c2-fsheet__rowtext"><strong>Depth band</strong></span>
            <span className="c2-fsheet__value">{band.on ? bandLabel(band) : "Off"}</span><Chevron size={18} color="var(--muted)" />
          </button>
        )}
        {chart && !s.preview && (
          <button className="c2-fsheet__row" onClick={() => setFishSheet("check")}>
            <Plus size={22} color="var(--lib-accent)" /><span className="c2-fsheet__rowtext"><strong>Log a depth check</strong></span><Chevron size={18} color="var(--muted)" />
          </button>
        )}
        <Toggle label="Depth chart" sub={chart ? (s.depthLake?.name ? `${s.depthLake.name} chart` : "Shading and contours") : "No depth chart for this water"}
          on={chart && layers.depth} disabled={!chart} onChange={(v) => setFishLayer("depth", v)} />
        <Toggle label="Saved waypoints" sub="A Cast Guide target always shows" on={layers.waypoints} onChange={(v) => setFishLayer("waypoints", v)} />
        <Toggle label="Catches" sub="Pins for catches with a location" on={layers.catches} onChange={(v) => setFishLayer("catches", v)} />
      </div>
    </FishSheetFrame>
  );
}

function Toggle({ label, sub, on, disabled, onChange }: { label: string; sub: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="c2-fsheet__row" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      style={disabled ? { opacity: 0.5 } : undefined}>
      <span className="c2-fsheet__rowtext"><strong>{label}</strong><span>{sub}</span></span>
      <span className={`c2-switch${on ? " is-on" : ""}`} aria-hidden><span /></span>
    </button>
  );
}
