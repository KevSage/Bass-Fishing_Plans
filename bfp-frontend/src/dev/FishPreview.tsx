// src/dev/FishPreview.tsx — development only: Fish Mode (header, drawer, dock)
// over a real session on Hard Labor Creek. Needs browser location (the session's GPS).
import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import FinderOverlay from "@/components/finder/FinderOverlay";
import WaypointsPanel from "@/components/waypoints/WaypointsPanel";
import CaptureHost from "@/components/shell/CaptureHost";
import { CatchLogModal, useCatchLog } from "@/components/CatchLog";
import { FishDock } from "@/features/fish/FishDock";
import { setAccount } from "@/lib/account-scope";
import { openCapture } from "@/lib/capture";
import { startPreview, startSession } from "@/lib/session/session-service";
import { sessionRunning, useSession } from "@/lib/session/useSession";

// /dev/fish?charted starts on a lake with a public depth chart; &preview opens it as a preview
const q = new URLSearchParams(window.location.search);
const LAKE = q.has("charted") ? { name: "Randy Poynter Lake", lat: 33.7456, lng: -83.9393 } : { name: "Hard Labor Creek Reservoir", lat: 33.6585, lng: -83.6045 };

export default function FishPreview() {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const s = useSession();
  const catchLog = useCatchLog(LAKE);
  useState(() => { setAccount("preview@example.com"); return true; });

  useEffect(() => {
    if (!box.current) return;
    mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_TOKEN;
    let style = "mapbox://styles/kaiwenphoenix/cmlssh825005w01s6awzzdncn";
    try { style = localStorage.getItem("bc_mapbox_style") || style; } catch { /* */ }
    const m = new mapboxgl.Map({ container: box.current, style, center: [LAKE.lng, LAKE.lat], zoom: 14, attributionControl: false });
    m.on("load", () => setReady(true));
    setMap(m);
    (window as any).__fishmap = m;
    return () => m.remove();
  }, []);

  useEffect(() => {
    if (!ready || sessionRunning(s)) return;
    void (q.has("preview") ? startPreview : startSession)({ lakeType: "known", lakeId: LAKE.name, lakeName: LAKE.name, source: "selected" }, { lat: LAKE.lat, lng: LAKE.lng });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  return (
    <div style={{ position: "fixed", inset: 0, background: "#0a0a0a" }}>
      <div ref={box} style={{ position: "absolute", inset: 0 }} />
      <WaypointsPanel map={map} mapReady={ready} inSession dock />
      <FinderOverlay map={map} mapReady={ready} onOpenOverview={() => {}} dock catches={catchLog.entries} onCatchLog={() => catchLog.open()} devPro />
      {sessionRunning(s) && !catchLog.isOpen && (
        <FishDock map={map} onCamera={() => openCapture("camera")} catches={catchLog.entries} onOpenCatch={(e) => catchLog.showDetail(e)} onCatchLog={() => catchLog.open()} devPro />
      )}
      <CatchLogModal {...catchLog} />
      <CaptureHost />
    </div>
  );
}
