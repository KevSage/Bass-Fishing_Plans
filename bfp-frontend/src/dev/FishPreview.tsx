// src/dev/FishPreview.tsx — development only: Fish Mode (header, drawer, dock)
// over a real session. Needs browser location (the session's GPS).
import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import FinderOverlay from "@/components/finder/FinderOverlay";
import WaypointsPanel from "@/components/waypoints/WaypointsPanel";
import CaptureHost from "@/components/shell/CaptureHost";
import { CatchLogModal, useCatchLog, type CatchEntry } from "@/components/CatchLog";
import { FishDock } from "@/features/fish/FishDock";
import { setAccount } from "@/lib/account-scope";
import { openCapture } from "@/lib/capture";
import { startPreview, startSession } from "@/lib/session/session-service";
import { sessionRunning, useSession } from "@/lib/session/useSession";

// /dev/fish?charted starts on a lake with a public depth chart (=hlc for Hard Labor Creek Reservoir); &preview opens it as a preview;
// &fish=6 puts six sample catches on the trip, and an earlier day to beat
const q = new URLSearchParams(window.location.search);
const LAKE = q.get("charted") === "hlc" ? { name: "Hard Labor Creek Reservoir", lat: 33.69625, lng: -83.63621 }
  : q.has("charted") ? { name: "Randy Poynter Lake", lat: 33.7456, lng: -83.9393 }
  : { name: "Hard Labor Creek Lake", lat: 33.6496, lng: -83.5892 };   // the state park's lake: no chart

const SIZES: [number | undefined, number | undefined][] = [[2.5, undefined], [3.25, 18.25], [undefined, 14.5], [4.5, 20], [1.25, 11.75], [2, 15], [3, 17.75]];
function sampleFish(trip: string | null): CatchEntry[] {
  const one = (i: number, at: number, session: string, [weight, length]: [number | undefined, number | undefined]) => ({
    id: `${session}-${i}`, lakeId: null, lakeType: "known", lakeName: LAKE.name, lakeLat: LAKE.lat, lakeLng: LAKE.lng, catchLat: null, catchLng: null,
    lure: ["jerkbait", "popper", "jig"][i % 3], species: "largemouth", weight, length, caughtAt: new Date(at - i * 9e5).toISOString(), createdAt: "", source: "camera",
    session: { session_id: session } }) as unknown as CatchEntry;
  const now = Date.now();
  return [...(trip ? SIZES.slice(0, Number(q.get("fish"))).map((z, i) => one(i, now, trip, z)) : []),
    ...[[2, 15], [2.5, 16], [3, 17]].map((z, i) => one(i, now - 20 * 864e5, "earlier", z as [number, number]))];
}

export default function FishPreview() {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const s = useSession();
  const catchLog = useCatchLog(LAKE);
  const catches = q.has("fish") ? sampleFish(s.id) : catchLog.entries;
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
      <FinderOverlay map={map} mapReady={ready} onOpenOverview={() => {}} dock catches={catches} onOpenCatch={(e) => catchLog.showDetail(e)} onCatchLog={() => catchLog.open()} devPro />
      {sessionRunning(s) && !catchLog.isOpen && (
        <FishDock map={map} onCamera={() => openCapture("camera")} catches={catches} onOpenCatch={(e) => catchLog.showDetail(e)} onCatchLog={() => catchLog.open()} devPro />
      )}
      <CatchLogModal {...catchLog} />
      <CaptureHost />
    </div>
  );
}
