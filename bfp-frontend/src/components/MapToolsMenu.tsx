// src/components/MapToolsMenu.tsx
//
// One "Map tools" button on the home map instead of separate floating buttons.
// Opens a small menu: Depth map (on/off), Depth band, Waypoints, Cast Guide
// full screen. Dots on the button show what's on. State lives in lib/map-tools;
// DepthPanel and WaypointsPanel do the work.

import { useState } from "react";
import { setMapTools, openWaypointList, useMapTools } from "@/lib/map-tools";
import { useWaypoints } from "@/lib/waypoints";
import { bandLabel, setDepthBand, useDepthBand } from "@/lib/depth-band";
import { useHiddenTypes } from "@/lib/waypoint-filter";

type Props = { inSession: boolean };

const BLUE = "#4fb3ff";
const AMBER = "#ffb020";
const TEAL = "#3ecfa8";

export default function MapToolsMenu({ inSession }: Props) {
  const [open, setOpen] = useState(false);
  const tools = useMapTools();
  const band = useDepthBand();
  const { waypoints, target } = useWaypoints();
  const hiddenTypes = useHiddenTypes();
  const hiddenN = waypoints.filter((w) => hiddenTypes.includes(w.category)).length;
  const depthUsable = !inSession && tools.depthAvailable;
  const close = () => setOpen(false);

  const dots = [
    tools.depthOn && !inSession ? BLUE : null,
    tools.depthOn && band.on && !inSession ? AMBER : null,
    target ? TEAL : null,
  ].filter(Boolean) as string[];

  return (
    <>
      <button style={{ ...st.fab, ...(open ? st.fabOn : {}) }} onClick={() => setOpen((v) => !v)} aria-label="Map tools" aria-expanded={open}>
        <LayersIcon />
        <span>Map tools</span>
        {dots.length > 0 && (
          <span style={{ display: "inline-flex", gap: 3, marginLeft: 2 }}>
            {dots.map((c, i) => <span key={i} style={{ ...st.dot, background: c }} />)}
          </span>
        )}
      </button>

      {open && (
        <>
          <div style={st.backdrop} onClick={close} />
          <div style={st.menu} role="menu" aria-label="Map tools">
            {!inSession && (
              <Item
                icon={<DepthIcon />} color={BLUE} title="Depth map" disabled={!depthUsable}
                sub={depthUsable ? (tools.depthOn ? "Tap the water for depth" : "Shading and 5 ft contours") : "No depth chart in view"}
                right={<Switch on={tools.depthOn && depthUsable} />}
                onClick={() => setMapTools({ depthOn: !tools.depthOn, bandOpen: false })}
              />
            )}
            {!inSession && tools.depthOn && depthUsable && (
              <Item
                icon={<span style={st.bandSwatch} />} color={AMBER} title="Depth band"
                sub={band.on ? `${bandLabel(band)} highlighted · tap to change` : "Highlight a depth range to follow"}
                right={<Switch on={band.on} onToggle={() => setDepthBand({ on: !band.on })} />}
                onClick={() => { setMapTools({ bandOpen: true }); close(); }}
              />
            )}
            <Item
              icon={<PinIcon />} color={AMBER} title="Waypoints"
              sub={!waypoints.length ? "Save spots, then fish toward them"
                : hiddenN ? `${waypoints.length} saved · ${hiddenN} hidden by filter` : `${waypoints.length} saved · add, find, filter, fish`}
              onClick={() => { openWaypointList(); close(); }}
            />
            <Item
              icon={<ClockIcon />} color={TEAL} title="Cast Guide full screen" disabled={!target}
              sub={target ? `Casting clock to ${target.name}` : "Pick a waypoint, then Fish this"}
              onClick={() => { setMapTools({ focus: true }); close(); }}
            />
          </div>
        </>
      )}
    </>
  );
}

function Item(p: { icon: React.ReactNode; color: string; title: string; sub: string; right?: React.ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button role="menuitem" style={{ ...st.item, opacity: p.disabled ? 0.45 : 1 }} disabled={p.disabled} onClick={p.onClick}>
      <span style={{ ...st.icon, color: p.color }}>{p.icon}</span>
      <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
        <span style={st.title}>{p.title}</span>
        <span style={st.sub}>{p.sub}</span>
      </span>
      {p.right}
    </button>
  );
}

function Switch({ on, onToggle }: { on: boolean; onToggle?: () => void }) {
  return (
    <span role={onToggle ? "switch" : undefined} aria-checked={onToggle ? on : undefined}
      onClick={onToggle ? (e) => { e.stopPropagation(); onToggle(); } : undefined}
      style={{ ...st.switch, background: on ? TEAL : "rgba(255,255,255,0.18)" }}>
      <span style={{ ...st.knob, transform: on ? "translateX(18px)" : "none" }} />
    </span>
  );
}

const svg = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
function LayersIcon() {
  return <svg {...svg}><path d="m12 3 9 5-9 5-9-5 9-5z" /><path d="m3 13 9 5 9-5" /></svg>;
}
function DepthIcon() {
  return <svg {...svg}><path d="M3 7c3 0 3-2 6-2s3 2 6 2 3-2 6-2" /><path d="M3 12c3 0 3-2 6-2s3 2 6 2 3-2 6-2" /><path d="M12 15v6m-3-3 3 3 3-3" /></svg>;
}
function PinIcon() {
  return <svg {...svg}><path d="M12 21s-6-5.3-6-11a6 6 0 1 1 12 0c0 5.7-6 11-6 11z" /><circle cx="12" cy="10" r="2.2" /></svg>;
}
function ClockIcon() {
  return <svg {...svg}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l-3 2" /></svg>;
}

const st: Record<string, React.CSSProperties> = {
  fab: {
    position: "fixed", left: 14, top: "40%", transform: "translateY(-50%)", zIndex: 22,
    display: "flex", alignItems: "center", gap: 7, padding: "10px 14px", borderRadius: 999,
    background: "rgba(20,24,32,0.94)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.18)",
    fontSize: 14, fontWeight: 700, boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
  },
  fabOn: { border: `1px solid ${TEAL}` },
  dot: { width: 7, height: 7, borderRadius: 4, display: "inline-block" },
  backdrop: { position: "fixed", inset: 0, zIndex: 41, background: "rgba(0,0,0,0.25)" },
  menu: {
    position: "fixed", left: 14, top: "calc(40% + 28px)", zIndex: 42, width: "min(320px, calc(100vw - 28px))",
    background: "rgba(16,20,28,0.98)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 18, padding: 6,
    boxShadow: "0 14px 34px rgba(0,0,0,0.55)", display: "flex", flexDirection: "column",
  },
  item: { display: "flex", alignItems: "center", gap: 12, padding: "11px 10px", background: "none", border: "none", borderRadius: 12, color: "#eef2f7", width: "100%" },
  icon: { width: 34, height: 34, borderRadius: 10, background: "rgba(255,255,255,0.06)", display: "flex", alignItems: "center", justifyContent: "center", flex: "none" },
  title: { display: "block", fontSize: 15, fontWeight: 700 },
  sub: { display: "block", fontSize: 12, color: "rgba(255,255,255,0.55)", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  switch: { width: 40, height: 22, borderRadius: 11, position: "relative", flex: "none", transition: "background 0.15s" },
  knob: { position: "absolute", top: 2, left: 2, width: 18, height: 18, borderRadius: 9, background: "#fff", transition: "transform 0.15s" },
  bandSwatch: { width: 16, height: 10, borderRadius: 2, background: "linear-gradient(#ffd166 0 30%, #ffb020 30% 70%, #ff7a1a 70%)" },
};
