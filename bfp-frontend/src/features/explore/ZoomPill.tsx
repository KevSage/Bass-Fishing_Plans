// src/features/explore/ZoomPill.tsx
//
// Layers · zoom grip · (fit the selected lake) · Locate in one short smoked-glass pill (Clarity 2.0 Explore).
// Drag the grip up to zoom in, down to zoom out: a 6 px dead zone, then ~40 px per
// zoom level, no momentum; a light tick on each whole level (phone only). The pill
// stretches in place while dragging. Tapping the grip's top or bottom half steps one
// level, and the grip is a keyboard/VoiceOver slider. Pinch zoom is untouched.

import { useRef, useState } from "react";
import type mapboxgl from "mapbox-gl";
import { Crosshair, Layers, Locate } from "@/design/icons";
import { isNativePlatform } from "@/lib/platform";

export const DEAD_ZONE_PX = 6;
export const PX_PER_LEVEL = 40;

/** Zoom for a grip drag of `dy` px (+ = down) from `start`. Pure. */
export function gripZoom(start: number, dy: number, min = 2, max = 18): number {
  const travel = Math.abs(dy) <= DEAD_ZONE_PX ? 0 : dy - Math.sign(dy) * DEAD_ZONE_PX;
  return Math.min(max, Math.max(min, start - travel / PX_PER_LEVEL));
}

async function tick() {
  if (!isNativePlatform()) return;
  try {
    const { Haptics, ImpactStyle } = await import("@capacitor/haptics");
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    /* haptics are optional */
  }
}

export function ZoomPill({ map, onLayers, onLocate, onFit }: { map: mapboxgl.Map | null; onLayers: () => void; onLocate: () => void; onFit?: () => void }) {
  const [active, setActive] = useState(false);
  const [zoomShown, setZoomShown] = useState<number | null>(null);
  const drag = useRef<{ y: number; z: number; level: number; moved: boolean } | null>(null);

  const step = (d: number) => map?.easeTo({ zoom: Math.round(map.getZoom()) + d, duration: 250 });

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!map) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, z: map.getZoom(), level: Math.floor(map.getZoom()), moved: false };
    setActive(true);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !map) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) <= DEAD_ZONE_PX && !d.moved) return;
    d.moved = true;
    const z = gripZoom(d.z, dy);
    map.jumpTo({ zoom: z });
    setZoomShown(z);
    const level = Math.floor(z);
    if (level !== d.level) { d.level = level; void tick(); }
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    setActive(false);
    setZoomShown(null);
    if (d && !d.moved) {
      const r = e.currentTarget.getBoundingClientRect();
      step(e.clientY < r.top + r.height / 2 ? 1 : -1);    // a tap steps one level
    }
  };

  return (
    <div className={`c2-zoompill${active ? " is-active" : ""}`}>
      <button className="c2-zoompill__btn" onClick={onLayers} aria-label="Map layers"><Layers /></button>
      <div
        className="c2-zoompill__grip"
        role="slider"
        tabIndex={0}
        aria-label="Zoom. Drag up to zoom in, down to zoom out"
        aria-valuemin={2}
        aria-valuemax={18}
        aria-valuenow={Math.round(zoomShown ?? map?.getZoom() ?? 10)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "+") { e.preventDefault(); step(1); }
          if (e.key === "ArrowDown" || e.key === "-") { e.preventDefault(); step(-1); }
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <span className="c2-zoompill__tick" />
        <span className="c2-zoompill__bar" />
        <span className="c2-zoompill__tick" />
        {zoomShown != null && <span className="c2-zoompill__level" aria-hidden>{zoomShown.toFixed(1)}</span>}
      </div>
      {onFit && <button className="c2-zoompill__btn" onClick={onFit} aria-label="Fit the lake in view"><Crosshair /></button>}
      <button className="c2-zoompill__btn c2-zoompill__btn--locate" onClick={onLocate} aria-label="Show my location"><Locate /></button>
    </div>
  );
}
