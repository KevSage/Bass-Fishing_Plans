// src/features/fish/FishDock.tsx
//
// Fish Mode controls while a session runs (Clarity 2.0; Kevin's pick, Dec 28):
//   dock       Waypoints · Plan | big Camera | Catch log
//   right rail Layers, +, −, Locate, Fit lake
// Session controls live under the fishing timer (FinderOverlay's top bar). Every tool
// here opens over the map and closes back to it: the session, GPS, Cast Guide target,
// depth band and map framing are never changed by opening or closing one.

import { useEffect, useState } from "react";
import type mapboxgl from "mapbox-gl";
import { getCurrentPosition } from "@/lib/platform";
import { useSession } from "@/lib/session/useSession";
import { getMapTools, openWaypointList, setMapTools } from "@/lib/map-tools";
import { setFishLayer, useFishLayers } from "@/lib/fish-layers";
import { bandLabel, useDepthBand } from "@/lib/depth-band";
import { Overlay } from "@/design/Overlay";
import { Book, Camera, Chevron, Close, Doc, Frame, Layers, Locate, Minus, Pin, Plus } from "@/design/icons";
import { fitBounds } from "./fish-view";
import { FishPlanSheet } from "./FishPlanSheet";
import { DOCK_BOTTOM } from "@/components/finder/FinderOverlay";

export const MAP_STYLES = [
  { label: "Clarity", url: "mapbox://styles/kaiwenphoenix/cmlssh825005w01s6awzzdncn" },
  { label: "Satellite", url: "mapbox://styles/mapbox/satellite-streets-v12" },
  { label: "Outdoors", url: "mapbox://styles/mapbox/outdoors-v12" },
];
const STYLE_KEY = "bc_mapbox_style";

type Props = {
  map: mapboxgl.Map | null;
  onCamera: () => void;
  onCatchLog: () => void;
  /** Development preview only (/dev/fish): show the Pro plan sheet signed out. */
  devPro?: boolean;
};

export function FishDock({ map, onCamera, onCatchLog, devPro = false }: Props) {
  const s = useSession();
  const [sheet, setSheet] = useState<null | "layers" | "plan">(null);
  const [notice, setNotice] = useState<string | null>(null);

  const say = (t: string) => {
    setNotice(t);
    window.setTimeout(() => setNotice((n) => (n === t ? null : n)), 3500);
  };

  // Mapbox's own zoom/locate buttons hide while the rail is up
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
    map.fitBounds(b, { padding: { top: 150, bottom: 260, left: 40, right: 90 }, maxZoom: 16.5, duration: 700 });
  };

  return (
    <div className="c2 c2-fish">
      <div className="c2-fish-rail" role="toolbar" aria-label="Map controls">
        <button className="c2-fish-rail__btn" onClick={() => setSheet("layers")} aria-label="Map layers"><Layers /></button>
        <button className="c2-fish-rail__btn" onClick={() => zoom(1)} aria-label="Zoom in"><Plus size={22} /></button>
        <button className="c2-fish-rail__btn" onClick={() => zoom(-1)} aria-label="Zoom out"><Minus size={22} /></button>
        <button className="c2-fish-rail__btn" onClick={locate} aria-label="Locate me"><Locate /></button>
        <button className="c2-fish-rail__btn" onClick={fit} aria-label="Fit lake"><Frame /></button>
      </div>

      {notice && <div className="c2-fish-notice" role="status">{notice}</div>}

      <nav className="c2-fish-dock" aria-label="Fishing tools" style={{ bottom: DOCK_BOTTOM }}>
        <div className="c2-fish-dock__group">
          <button className="c2-fish-dock__btn" onClick={openWaypointList}><Pin size={24} /><span>Waypoints</span></button>
          <button className="c2-fish-dock__btn" onClick={() => setSheet("plan")}><Doc size={24} /><span>Plan</span></button>
        </div>
        <button className="c2-fish-dock__shutter" onClick={onCamera} aria-label="Camera: log a catch"><Camera size={30} /></button>
        <div className="c2-fish-dock__group">
          <button className="c2-fish-dock__btn" onClick={onCatchLog}><Book size={24} /><span>Catch log</span></button>
        </div>
      </nav>

      {sheet === "layers" && <LayersSheet map={map} onClose={() => setSheet(null)} />}
      {sheet === "plan" && <FishPlanSheet onClose={() => setSheet(null)} devPro={devPro} />}
    </div>
  );
}

function LayersSheet({ map, onClose }: { map: mapboxgl.Map | null; onClose: () => void }) {
  const s = useSession();
  const layers = useFishLayers();
  const band = useDepthBand();
  const [style, setStyle] = useState(() => {
    try {
      const cur = localStorage.getItem(STYLE_KEY);
      return Math.max(0, MAP_STYLES.findIndex((x) => x.url === cur));
    } catch {
      return 0;
    }
  });
  const pick = (i: number) => {
    if (i === style) return;
    setStyle(i);
    try { localStorage.setItem(STYLE_KEY, MAP_STYLES[i].url); } catch { /* optional */ }
    map?.setStyle(MAP_STYLES[i].url);   // overlays redraw themselves on style.load
  };
  const chart = !!s.depthLake;
  return (
    <Overlay>
      <div role="dialog" aria-label="Map layers" className="c2 c2-sheet-backdrop c2-fish-backdrop" onClick={onClose}>
        <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 8 }}>
            <div className="c2-sheet__title" style={{ margin: 0 }}>Map</div>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
          </div>
          <div className="c2-seg" role="radiogroup" aria-label="Background">
            {MAP_STYLES.map((x, i) => (
              <button key={x.label} role="radio" aria-checked={i === style} className={i === style ? "is-on" : ""} onClick={() => pick(i)}>{x.label}</button>
            ))}
          </div>
          <div className="c2-micro" style={{ margin: "14px 0 2px" }}>On the map</div>
          <Toggle label="Depth chart" sub={chart ? (s.depthLake?.name ? `${s.depthLake.name} chart` : "Shading and contours") : "No depth chart for this water"}
            on={chart && layers.depth} disabled={!chart} onChange={(v) => setFishLayer("depth", v)} />
          <Toggle label="Waypoints" sub="Your saved spots. A Cast Guide target always shows."
            on={layers.waypoints} onChange={(v) => setFishLayer("waypoints", v)} />
          <Toggle label="Catches" sub="Pins for catches with a location"
            on={layers.catches} onChange={(v) => setFishLayer("catches", v)} />
          {chart && (
            <button className="c2-list-row" onClick={() => { onClose(); if (!getMapTools().bandOpen) setMapTools({ bandOpen: true }); }}>
              <span className="c2-fish-band" aria-hidden />
              <span className="c2-list-row__body">
                <span className="c2-list-row__title" style={{ display: "block" }}>Depth band</span>
                <span className="c2-list-row__sub">{band.on ? `${bandLabel(band)} highlighted` : "Highlight a bottom depth to follow"}</span>
              </span>
              <Chevron color="var(--muted)" />
            </button>
          )}
        </div>
      </div>
    </Overlay>
  );
}

function Toggle({ label, sub, on, disabled, onChange }: { label: string; sub: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="c2-list-row" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      style={disabled ? { opacity: 0.5 } : undefined}>
      <span className="c2-list-row__body">
        <span className="c2-list-row__title" style={{ display: "block" }}>{label}</span>
        <span className="c2-list-row__sub">{sub}</span>
      </span>
      <span className={`c2-switch${on ? " is-on" : ""}`} aria-hidden><span /></span>
    </button>
  );
}
