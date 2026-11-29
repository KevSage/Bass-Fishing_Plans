// src/components/finder/FinderLakeBlock.tsx
//
// The Finder part of the lake overview panel (footer of WeatherOverlay):
//   - Lake status: depth chart (or "request a chart"), lake level, water temp source
//   - Plan: Today's plan / older plan (dated) + Regenerate / Generate plan
//   - Start session (on the water), or "Start here anyway" (spec v2 M4)
//   - While a session runs: back to Finder / end session
// Long-press "Start session" = hidden layout preview at the lake (no GPS/recording).

import { useEffect, useRef, useState } from "react";
import { Geolocation } from "@capacitor/geolocation";
import { DepthModel, fetchDepthLakes, fetchLakeLevel, lakeInView, loadBottom, loadConfidence, surfaceFt, type DepthLake, type LakeLevel } from "@/lib/depth-maps";
import { fetchOfficialWater } from "@/lib/official-water";
import { getApiBaseUrl } from "@/lib/platform";
import { getAuth } from "@/lib/nativeAuthStorage";
import { endSession, isOnLake, startPreview, startSession, type SessionIdentity } from "@/lib/session/session-service";
import { sessionRunning, useSession } from "@/lib/session/useSession";

export type FinderLake = { name: string; lat: number; lng: number };

type Props = {
  lake: FinderLake | null;
  weatherData: any;
  onClose: () => void;
  loadPlans: () => Promise<any[]>;
  onOpenPlan: (plan: any) => void;
  onGeneratePlan: () => void;
};

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371, t = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * t) / 2) ** 2 +
    Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(((b.lng - a.lng) * t) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

function timeLabel(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function planDateLabel(p: any): { today: boolean; label: string } {
  const d = new Date(p?.generation_date || p?.created_at || "");
  if (isNaN(d.getTime())) return { today: false, label: "Saved plan" };
  const today = new Date().toDateString() === d.toDateString();
  return { today, label: today ? "Today's plan" : `Plan from ${d.toLocaleDateString([], { month: "short", day: "numeric" })}` };
}

function matchPlan(plans: any[], lake: FinderLake): any | null {
  const norm = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const scored = plans.filter((p) => {
    const c = p?.conditions || {};
    const lat = Number(c.latitude ?? c.lat), lng = Number(c.longitude ?? c.lng);
    const near = Number.isFinite(lat) && Number.isFinite(lng) && km({ lat, lng }, lake) <= 3;
    return near || (norm(p?.lake_name) && norm(p?.lake_name) === norm(lake.name));
  });
  scored.sort((a, b) => String(b.generation_date || "").localeCompare(String(a.generation_date || "")));
  return scored[0] || null;
}

function waterTempLine(d: any): string | null {
  if (!d) return null;
  const src = d.water_temp_source;
  const t = d.water_temp_f ?? d.estimated_water_temp_f;
  if (t == null) return null;
  if (src?.type === "usgs") {
    const mi = src.distance_km != null ? `${(src.distance_km * 0.621371).toFixed(1)} mi` : "nearby";
    const age = src.age_minutes != null ? ` · ${Math.round(src.age_minutes)} min ago` : "";
    return `Water ${Math.round(t)}° · measured, USGS gauge ${mi}${age}`;
  }
  return `Water ~${Math.round(t)}° · estimated from recent air temps`;
}

export default function FinderLakeBlock({ lake, weatherData, onClose, loadPlans, onOpenPlan, onGeneratePlan }: Props) {
  const session = useSession();
  const running = sessionRunning(session);
  const [depthLake, setDepthLake] = useState<DepthLake | null | undefined>(undefined);
  const [level, setLevel] = useState<LakeLevel | null>(null);
  const [plan, setPlan] = useState<any | null | undefined>(undefined);
  const [chartState, setChartState] = useState<"idle" | "sent" | "error">("idle");
  const [notify, setNotify] = useState(false);
  const [starting, setStarting] = useState(false);
  const [notOnWater, setNotOnWater] = useState<{ at: { lat: number; lng: number } } | null>(null);
  const [message, setMessage] = useState("");
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);

  // Depth chart status for this lake
  useEffect(() => {
    if (!lake) return;
    let cancelled = false;
    void (async () => {
      const lakes = await fetchDepthLakes();
      const d = 0.003;
      const dl = lakeInView(lakes, { w: lake.lng - d, s: lake.lat - d, e: lake.lng + d, n: lake.lat + d });
      if (cancelled) return;
      setDepthLake(dl);
      if (dl) {
        const lv = await fetchLakeLevel(dl);
        if (!cancelled) setLevel(lv);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lake?.lat, lake?.lng]);

  // Plan for this lake
  useEffect(() => {
    if (!lake) return;
    let cancelled = false;
    loadPlans()
      .then((plans) => !cancelled && setPlan(matchPlan(plans || [], lake)))
      .catch(() => !cancelled && setPlan(null));
    return () => {
      cancelled = true;
    };
  }, [lake?.name, lake?.lat, lake?.lng]);

  const requestChart = async (wantNotify: boolean) => {
    if (!lake) return;
    try {
      const email = (await getAuth().catch(() => null))?.userEmail || undefined;
      const res = await fetch(`${getApiBaseUrl()}/mobile-auth/chart-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, lake_type: "named", lake_name: lake.name, lat: lake.lat, lng: lake.lng, notify: wantNotify }),
      });
      setChartState(res.ok ? "sent" : "error");
    } catch {
      setChartState("error");
    }
  };

  const begin = async (identity: SessionIdentity, at: { lat: number; lng: number }) => {
    const r = await startSession(identity, at);
    setStarting(false);
    if (r.ok) onClose();
    else setMessage(r.reason === "denied" ? "Location is off for Clarity. Turn it on in Settings to start a session." : "Couldn't start location. Try again.");
  };

  const onStart = async () => {
    if (longPressed.current) return;
    setMessage("");
    setNotOnWater(null);
    setStarting(true);
    let pos: { lat: number; lng: number; acc: number | null };
    try {
      const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000 });
      pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy ?? null };
    } catch (e: any) {
      setStarting(false);
      setMessage(/denied|permission/i.test(String(e?.message))
        ? "Location is off for Clarity. Turn it on in Settings to start a session."
        : "Couldn't get your location. Try again in a moment.");
      return;
    }
    // 1) Official shoreline at your position
    const w = await fetchOfficialWater(pos.lat, pos.lng);
    if (w) {
      const outline = [w.anchors, ...(w.islands || [])];
      // The selected lake's name wins nearby: NHD polygons can carry another
      // feature's name (Randy Poynter's polygon is labeled "Parkers Lake").
      const name = lake && km(pos, lake) < 3 ? lake.name : w.name || "Unnamed lake";
      return begin({ lakeType: "usgs", lakeId: w.usgsId, lakeName: name, source: "detected", outline }, pos);
    }
    // 2) A depth-mapped lake (its survey grid knows the water)
    const lakes = await fetchDepthLakes();
    const dl = lakeInView(lakes, { w: pos.lng - 0.002, s: pos.lat - 0.002, e: pos.lng + 0.002, n: pos.lat + 0.002 });
    if (dl) {
      const bed = await loadBottom(dl);
      if (bed) {
        const lv = await fetchLakeLevel(dl);
        const m = new DepthModel(dl, bed, surfaceFt(lv), await loadConfidence(dl));
        if (isOnLake(pos, null, m)) return begin({ lakeType: "usgs", lakeId: dl.gnis_id, lakeName: dl.name, source: "detected" }, pos);
      }
    }
    // 3) Not on recognized water: let the angler decide
    setStarting(false);
    setNotOnWater({ at: pos });
  };

  const startAnyway = () => {
    if (!notOnWater) return;
    const at = notOnWater.at;
    const nearSelected = lake && km(at, lake) <= 1;
    setStarting(true);
    void begin(nearSelected
      ? { lakeType: "known", lakeId: null, lakeName: lake!.name, source: "selected" }
      : { lakeType: "unidentified", lakeId: null, lakeName: "Unidentified water", source: "unidentified" }, at);
  };

  const pressStart = () => {
    longPressed.current = false;
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      if (lake) {
        void startPreview({ lakeType: "known", lakeId: null, lakeName: lake.name, source: "selected" }, lake).then(onClose);
      }
    }, 700);
  };
  const releaseStart = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
  };

  const wt = waterTempLine(weatherData);
  const planInfo = plan ? planDateLabel(plan) : null;

  return (
    <div style={st.wrap}>
      {/* Lake status */}
      <div style={st.status}>
        {depthLake === undefined ? (
          <div style={st.muted}>Checking depth chart…</div>
        ) : depthLake ? (
          <>
            <div style={st.row}><span style={st.dotOk} />{depthLake.personal ? "Your depth chart" : "Depth map"} · {depthLake.survey}</div>
            {depthLake.personal && depthLake.coverage && (
              <div style={st.muted}>
                {Math.round(((depthLake.coverage.measured + depthLake.coverage.near + depthLake.coverage.far) / Math.max(1, depthLake.coverage.lake)) * 100)}% of the lake charted · private to you
              </div>
            )}
            {level && (
              <div style={st.muted}>
                {level.source === "scan_day"
                  ? `No level gauge · depths as of your scan (${depthLake.scan_date || "scan date"})`
                  : level.source === "usgs_gauge"
                  ? `Lake level ${level.level_ft.toFixed(1)} ft · USGS gauge ${timeLabel(level.observed_at)}${level.stale ? " (last known)" : ""}`
                  : "No level gauge · depths assume survey-day level"}
              </div>
            )}
          </>
        ) : (
          <>
            <div style={st.row}><span style={st.dotOff} />No depth chart for this lake yet</div>
            {chartState === "sent" ? (
              <label style={st.notify}>
                <input type="checkbox" checked={notify} onChange={(e) => { setNotify(e.target.checked); void requestChart(e.target.checked); }} />
                Request recorded. Notify me when charts can be added
              </label>
            ) : (
              <button style={st.link} onClick={() => void requestChart(false)}>
                {chartState === "error" ? "Couldn't send. Try again" : "Request a depth chart"}
              </button>
            )}
          </>
        )}
        {wt && <div style={st.muted}>{wt}</div>}
      </div>

      {/* Actions */}
      {running ? (
        <div style={st.actions}>
          <button style={st.primary} onClick={onClose}>Back to Finder</button>
          <button style={st.secondary} onClick={() => { void endSession(); onClose(); }}>End session</button>
        </div>
      ) : (
        <>
          <div style={st.actions}>
            {plan === undefined ? (
              <button style={st.secondary} disabled>Plan…</button>
            ) : plan ? (
              <button style={st.secondary} onClick={() => onOpenPlan(plan)}>{planInfo!.label}</button>
            ) : (
              <button style={st.secondary} onClick={onGeneratePlan}>Generate plan</button>
            )}
            <button
              style={{ ...st.primary, opacity: starting ? 0.6 : 1 }}
              disabled={starting}
              onClick={() => void onStart()}
              onTouchStart={pressStart}
              onTouchEnd={releaseStart}
              onMouseDown={pressStart}
              onMouseUp={releaseStart}
            >
              {starting ? "Finding you…" : "Start session"}
            </button>
          </div>
          {plan && planInfo && !planInfo.today && (
            <button style={st.link} onClick={onGeneratePlan}>Conditions change. Regenerate for today</button>
          )}
          {notOnWater && (
            <div style={st.notice}>
              You don't seem to be on recognized water.
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button style={st.secondary} onClick={() => setNotOnWater(null)}>Cancel</button>
                <button style={st.primary} onClick={startAnyway}>Start here anyway</button>
              </div>
            </div>
          )}
          {message && <div style={st.notice}>{message}</div>}
        </>
      )}
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  wrap: { borderTop: "1px solid rgba(255,255,255,0.08)", marginTop: 12, paddingTop: 12, flexShrink: 0 },
  status: { display: "flex", flexDirection: "column", gap: 3, marginBottom: 10 },
  row: { display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600, color: "#eef2f7" },
  muted: { fontSize: 11.5, color: "rgba(255,255,255,0.5)", paddingLeft: 15 },
  dotOk: { width: 8, height: 8, borderRadius: 4, background: "#4fb3ff", flexShrink: 0 },
  dotOff: { width: 8, height: 8, borderRadius: 4, background: "rgba(255,255,255,0.3)", flexShrink: 0 },
  actions: { display: "flex", gap: 8 },
  primary: { flex: 1, background: "#4A90E2", color: "#fff", border: "none", borderRadius: 14, padding: "11px 10px",
    fontSize: 14, fontWeight: 700, userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" },
  secondary: { flex: 1, background: "rgba(255,255,255,0.07)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.12)",
    borderRadius: 14, padding: "11px 10px", fontSize: 13.5, fontWeight: 600 },
  link: { background: "none", border: "none", color: "#4A90E2", fontSize: 12, fontWeight: 600, padding: "6px 0 0 15px", textAlign: "left" },
  notify: { display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "rgba(255,255,255,0.65)", paddingLeft: 15 },
  notice: { marginTop: 8, fontSize: 12.5, color: "rgba(255,255,255,0.75)", background: "rgba(255,255,255,0.05)",
    border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: "9px 11px" },
};
