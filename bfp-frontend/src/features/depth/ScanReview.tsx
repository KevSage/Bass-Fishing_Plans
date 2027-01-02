// src/features/depth/ScanReview.tsx
//
// Review passes (Discovery): one uploaded scan on the real map, coloured by
// recorded depth, with numbered passes worth revisiting, a synchronized
// profile/replay on a fixed clock of recorded seconds, "Save for next trip"
// (shortlist, never a waypoint) and a separate, confirmed "Save waypoint" from
// a recorded fix. Survey observations only: no shoreline, depth grid, catches
// or weather are made up here, and nothing generates or charges a plan.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import mapboxgl from "mapbox-gl";
import {
  getDiscovery, getShortlist, getSurvey, setMark,
  type Candidate, type Discovery, type Mark, type Survey, type SurveyRow,
} from "@/lib/sonar-api";
import {
  advance, depthColor, elapsed, fmtFt, fmtTemp, lakeDate, lakeTime, nearestFix, nextRate, rowAt,
  trackSegments, windowRows,
} from "@/lib/discovery-view";
import { createWaypoint, getWaypoints, setTarget, ensureLoaded } from "@/lib/waypoints";

const INK = "#080F17";
const SURFACE = "#101A24";
const BLUE = "#328BDC";
const AMBER = "#fbbf24";
const MUTED = "rgba(238,242,247,0.62)";
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const PROFILE_W = 600, PROFILE_H = 170;

function lakeFields(lakeKey: string, lakeName: string | null) {
  const [kind, id] = [lakeKey.split(":")[0], lakeKey.slice(lakeKey.indexOf(":") + 1)];
  if (kind === "custom") return { lake_type: "custom", lake_id: id, lake_name: lakeName };
  if (kind === "cat") return { lake_type: "known", lake_id: lakeName, lake_name: lakeName };
  return { lake_type: "usgs", lake_id: id, lake_name: lakeName };
}

/** Depth-over-time path; breaks at missing seconds; min/max envelope when zoomed out. */
function profilePath(rows: SurveyRow[], from: number, to: number, maxM: number): { line: string; area: string } {
  const span = Math.max(1, to - from);
  const x = (sec: number) => ((sec - from) / span) * PROFILE_W;
  const y = (m: number) => (m / maxM) * (PROFILE_H - 6) + 3;
  const cols = Math.min(PROFILE_W, span);
  const pts: [number, number, number][] = [];         // [sec, lo, hi]
  if (span <= cols * 1.5) {
    for (const r of rows) if (r[1] != null) pts.push([r[0], r[1], r[1]]);
  } else {
    const bucket = span / cols;
    const acc = new Map<number, [number, number, number]>();
    for (const r of rows) {
      if (r[1] == null) continue;
      const b = Math.floor((r[0] - from) / bucket);
      const cur = acc.get(b);
      acc.set(b, cur ? [cur[0], Math.min(cur[1], r[1]), Math.max(cur[2], r[1])] : [from + b * bucket, r[1], r[1]]);
    }
    pts.push(...[...acc.values()].sort((a, b) => a[0] - b[0]));
  }
  let line = "", area = "", runStart = -1, prevSec = -1e9;
  const gap = span <= cols * 1.5 ? 3 : (span / cols) * 3;
  const flushArea = (i: number) => {
    if (runStart < 0) return;
    const run = pts.slice(runStart, i);
    area += `M${x(run[0][0]).toFixed(1)},0 ` + run.map((p) => `L${x(p[0]).toFixed(1)},${y(p[2]).toFixed(1)}`).join(" ") +
      ` L${x(run[run.length - 1][0]).toFixed(1)},0 Z `;
  };
  pts.forEach((p, i) => {
    const brk = p[0] - prevSec > gap;
    if (brk) { flushArea(i); runStart = i; }
    line += `${brk ? "M" : "L"}${x(p[0]).toFixed(1)},${y(p[2]).toFixed(1)} `;
    if (p[1] !== p[2]) line += `L${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)} `;
    prevSec = p[0];
  });
  flushArea(pts.length);
  return { line, area };
}

export function ScanReview() {
  const { id = "" } = useParams();
  const loc = useLocation();
  const navigate = useNavigate();
  const focusParam = new URLSearchParams(loc.search).get("focus");
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [disc, setDisc] = useState<Discovery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const [sec, setSec] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(4);
  const [shortlist, setShortlist] = useState<Mark[]>([]);
  const [showShortlist, setShowShortlist] = useState(false);
  const [wpSheet, setWpSheet] = useState<null | { sec: number }>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markers = useRef<mapboxgl.Marker[]>([]);

  useEffect(() => {
    let live = true;
    Promise.all([getSurvey(id), getDiscovery(id)]).then(([s, d]) => {
      if (!live) return;
      setSurvey(s);
      setDisc(d);
      const i = focusParam ? Math.max(0, d.candidates.findIndex((c) => c.id === focusParam)) : 0;
      setSel(i);
      const c = d.candidates[i];
      setSec(c ? c.focus_s : 0);
      getShortlist(s.lake_key).then((r) => live && setShortlist(r.passes)).catch(() => undefined);
    }).catch((e) => live && setError(e?.message || "Couldn't load this scan."));
    void ensureLoaded();
    return () => { live = false; };
  }, [id, focusParam]);

  const cands = disc?.candidates || [];
  const cand: Candidate | null = cands[sel] || null;
  const rows = survey?.rows || [];
  const maxM = useMemo(() => Math.max(1, ...rows.map((r) => r[1] ?? 0)), [rows]);
  const win = useMemo(() => cand ? { from: cand.start_s, to: cand.end_s } : { from: 0, to: survey?.duration_s || 0 }, [cand, survey]);
  const winRows = useMemo(() => windowRows(rows, win.from, win.to), [rows, win]);
  const segs = useMemo(() => trackSegments(rows, 3), [rows]);
  const hasGps = segs.length > 0;
  const cur = rowAt(rows, Math.round(sec));

  // ---- map
  useEffect(() => {
    if (!mapEl.current || !hasGps || map.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    const style = (() => { try { return localStorage.getItem("bc_mapbox_style"); } catch { return null; } })()
      || "mapbox://styles/mapbox/satellite-v9";
    // preserveDrawingBuffer: same as the main map (screenshots/share captures need it)
    const lngs = segs.flat().map((p) => p.lng), lats = segs.flat().map((p) => p.lat);
    const bounds: [[number, number], [number, number]] = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
    const m = new mapboxgl.Map({ container: mapEl.current, style, attributionControl: true, preserveDrawingBuffer: true,
      bounds, fitBoundsOptions: { padding: 36 } });
    m.dragRotate.disable();
    m.touchZoomRotate.disableRotation();
    map.current = m;
    m.on("load", () => {
      const feats: GeoJSON.Feature[] = [];
      for (const s of segs) for (let i = 1; i < s.length; i++) {
        feats.push({ type: "Feature", properties: { c: depthColor((s[i - 1].depth + s[i].depth) / 2, maxM) },
          geometry: { type: "LineString", coordinates: [[s[i - 1].lng, s[i - 1].lat], [s[i].lng, s[i].lat]] } });
      }
      m.addSource("scan", { type: "geojson", data: { type: "FeatureCollection", features: feats } });
      m.addLayer({ id: "scan", type: "line", source: "scan", paint: { "line-color": ["get", "c"], "line-width": 3 },
        layout: { "line-cap": "round" } });
      m.addSource("sel", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "sel", type: "line", source: "sel", paint: { "line-color": AMBER, "line-width": 5, "line-opacity": 0.85 } });
      m.addSource("head", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "head", type: "circle", source: "head", paint: { "circle-radius": 6, "circle-color": "#fff",
        "circle-stroke-color": INK, "circle-stroke-width": 2 } });
      m.resize();
    });
    return () => { m.remove(); map.current = null; };
  }, [hasGps, segs, maxM]);

  // numbered markers + selected stretch
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      markers.current.forEach((k) => k.remove());
      markers.current = cands.map((c, i) => {
        const fix = c.focus_fix || (nearestFix(rows, c.focus_s) ? { lat: nearestFix(rows, c.focus_s)![3]!, lng: nearestFix(rows, c.focus_s)![4]! } : null);
        const el = document.createElement("button");
        el.textContent = String(i + 1);
        el.setAttribute("aria-label", `Pass ${i + 1}: ${c.label}`);
        Object.assign(el.style, { width: "34px", height: "34px", borderRadius: "17px", border: "2px solid #fff",
          background: i === sel ? AMBER : INK, color: i === sel ? INK : "#fff", fontWeight: "800", cursor: "pointer" });
        el.onclick = (e) => { e.stopPropagation(); select(i); };
        return fix ? new mapboxgl.Marker({ element: el }).setLngLat([fix.lng, fix.lat]).addTo(m) : null;
      }).filter(Boolean) as mapboxgl.Marker[];
      const src = m.getSource("sel") as mapboxgl.GeoJSONSource | undefined;
      if (src && cand) {
        const pts = trackSegments(windowRows(rows, cand.start_s, cand.end_s));
        src.setData({ type: "FeatureCollection", features: pts.map((s) => ({ type: "Feature", properties: {},
          geometry: { type: "LineString", coordinates: s.map((p) => [p.lng, p.lat]) } })) });
      }
    };
    if (m.isStyleLoaded()) apply(); else m.once("load", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cands, sel, rows]);

  // playhead on the map
  useEffect(() => {
    const src = map.current?.getSource("head") as mapboxgl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData({ type: "FeatureCollection", features: cur && cur[3] != null
      ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [cur[4]!, cur[3]] } }] : [] });
  }, [cur]);

  // ---- fixed playback clock (recorded seconds × rate, independent of frame rate)
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      setSec((s) => {
        const n = advance(s, now - last, rate, win.to);
        if (n >= win.to) setPlaying(false);
        return n;
      });
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, win.to]);

  const select = useCallback((i: number) => {
    setPlaying(false);
    setSel(i);
    const c = cands[i];
    if (c) setSec(c.focus_s);
    setNotice(null);
  }, [cands]);

  const markOf = (c: Candidate) => c.mark || shortlist.find((m) => m.candidate_id === c.id) || null;
  const toggle = async (c: Candidate, key: "shortlisted" | "verified" | "dismissed") => {
    const now = !(markOf(c)?.[key]);
    try {
      const m = await setMark(c.scan_id, c.id, { [key]: now });
      setDisc((d) => d && { ...d, candidates: d.candidates.map((x) => x.id === c.id ? { ...x, mark: m } : x) });
      if (key === "shortlisted") setShortlist((l) => now ? [m, ...l.filter((x) => x.candidate_id !== m.candidate_id)]
        : l.filter((x) => x.candidate_id !== m.candidate_id));
    } catch {
      setNotice("Couldn't save that. Try again.");
    }
  };

  if (error) return <Page><div style={{ color: AMBER }}>{error}</div></Page>;
  if (!survey || !disc) return <Page><div style={{ color: MUTED }}>Loading your scan…</div></Page>;

  const zone = survey.zone;
  const t0 = survey.t0_utc;
  // Profile scale fits this pass (rounded up to 5 ft), like the prototype; the map legend keeps the whole-trip scale
  const winMaxFt = Math.max(5, Math.ceil(Math.max(0, ...winRows.map((r) => r[1] ?? 0)) * 3.28084 / 5) * 5);
  const profMax = winMaxFt / 3.28084;
  const prof = profilePath(winRows, win.from, win.to, profMax);
  const px = ((sec - win.from) / Math.max(1, win.to - win.from)) * PROFILE_W;

  return (
    <Page>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h1 style={{ fontSize: 28, fontWeight: 700, margin: 0 }}>Review passes</h1>
        <span style={{ color: MUTED, fontSize: 13 }}>{lakeDate(t0, zone)}</span>
      </div>
      <div style={{ color: MUTED, fontSize: 15 }}>
        {survey.lake_name || "Your lake"} · Deeper · CSV export · {elapsed(survey.duration_s)} ·{" "}
        <b style={{ color: BLUE }}>{cands.length} {cands.length === 1 ? "pass" : "passes"}</b>
      </div>
      <button onClick={() => setShowSource((v) => !v)} style={link}>Source and coverage {showSource ? "▴" : "▾"}</button>
      {showSource && (
        <Card>
          <div style={{ color: MUTED, fontSize: 13, lineHeight: 1.45 }}>
            {survey.counts.raw_rows?.toLocaleString()} rows in the file, {survey.counts.duplicate_rows?.toLocaleString()} exact duplicates
            dropped. {survey.counts.depth_seconds?.toLocaleString()} seconds with depth, {survey.counts.paired_seconds?.toLocaleString()} with
            a GPS position, {survey.counts.seconds_without_depth?.toLocaleString()} without depth (shown as gaps). Depth and temperature are
            one-second medians; units are assumed metres and °C (the export doesn't say). Detector {disc.detector_version}.
          </div>
        </Card>
      )}

      {hasGps ? (
        <div style={{ height: 300, borderRadius: 16, overflow: "hidden", border: "1px solid rgba(238,242,247,0.1)",
          isolation: "isolate", transform: "translateZ(0)" }}>
          <div ref={mapEl} style={{ width: "100%", height: "100%" }} />
        </div>
      ) : (
        <Card><div style={{ color: MUTED }}>This scan has no GPS positions, so it can't be shown on the map. The depth profile still works.</div></Card>
      )}
      {hasGps && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, color: MUTED, fontSize: 13 }}>
          0 ft <span style={{ flex: 1, height: 6, borderRadius: 3,
            background: `linear-gradient(90deg, ${depthColor(0, 1)}, ${depthColor(0.5, 1)}, ${depthColor(1, 1)})` }} /> {Math.round(maxM * 3.28084)} ft
        </div>
      )}

      <Card style={{ border: `1px solid ${cand ? "rgba(251,191,36,0.35)" : "rgba(238,242,247,0.08)"}` }}>
        {cand ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", color: AMBER, fontSize: 12, fontWeight: 700, letterSpacing: "0.08em" }}>
              <span>PASS {String(sel + 1).padStart(2, "0")} / {String(cands.length).padStart(2, "0")}</span>
              <span style={{ color: MUTED, fontWeight: 600, letterSpacing: 0 }}>{elapsed(cand.focus_s)} elapsed</span>
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{cand.label}</div>
            <div style={{ color: MUTED, fontSize: 15 }}>
              {fmtFt(cand.depth_m.first)} → {fmtFt(cand.depth_m.focus)} → {fmtFt(cand.depth_m.last)} smoothed · {cand.net_displacement_m} m between endpoints
            </div>
          </>
        ) : (
          <div style={{ fontWeight: 600 }}>{disc.flags.includes("no_gps") ? "No passes without GPS" : "No passes stood out in this scan"}
            <div style={{ color: MUTED, fontWeight: 400, marginTop: 4 }}>You can still replay the whole trip below.</div></div>
        )}

        <svg viewBox={`0 0 ${PROFILE_W} ${PROFILE_H}`} style={{ width: "100%", height: 150, marginTop: 10, touchAction: "none" }}
          aria-label="Bottom profile over time"
          onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); scrub(e); }}
          onPointerMove={(e) => e.buttons && scrub(e)}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const yy = f * (PROFILE_H - 6) + 3;
            return <g key={f}>
              <line x1={0} x2={PROFILE_W} y1={yy} y2={yy} stroke="rgba(238,242,247,0.08)" />
              <text x={4} y={Math.min(PROFILE_H - 2, yy + 11)} fill="rgba(238,242,247,0.55)" fontSize={11}>{Math.round(f * winMaxFt)} ft</text>
            </g>;
          })}
          <path d={prof.area} fill="rgba(50,139,220,0.35)" />
          <path d={prof.line} fill="none" stroke="#7dd3fc" strokeWidth={1.6} />
          <line x1={px} x2={px} y1={0} y2={PROFILE_H} stroke={AMBER} strokeWidth={2} />
        </svg>
        <div style={{ display: "flex", justifyContent: "space-between", color: MUTED, fontSize: 12 }}>
          <span>{lakeTime(t0, win.from, zone)}</span><span>{lakeTime(t0, win.to, zone)}</span>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 10 }}>
          <span style={{ fontSize: 34, fontWeight: 700, color: "#7dd3fc" }}>{cur?.[1] != null ? fmtFt(cur[1]) : "No reading"}</span>
          <span style={{ fontSize: 17, fontWeight: 600 }}>{lakeTime(t0, Math.round(sec), zone, true)}</span>
        </div>
        <div style={{ color: MUTED, fontSize: 13 }}>
          Water {fmtTemp(cur?.[2])} · {elapsed(sec)} elapsed · {cur?.[3] != null ? "Sonar position recorded" : "No GPS this second"}
        </div>
        <input type="range" min={win.from} max={win.to} step={1} value={Math.round(sec)} aria-label="Scrub this pass"
          onChange={(e) => { setPlaying(false); setNotice(null); setSec(Number(e.target.value)); }}
          style={{ width: "100%", marginTop: 10, accentColor: BLUE }} />
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button onClick={() => { if (!playing && sec >= win.to) setSec(win.from); setPlaying((p) => !p); }} style={{ ...btnPrimary, flex: 2 }}>
            {playing ? "Pause" : cand ? "Replay pass" : "Replay trip"}
          </button>
          {cand && <button onClick={() => { setPlaying(false); setSec(cand.focus_s); }} style={btnDark}>Focus</button>}
          <button onClick={() => setRate(nextRate(rate))} aria-label={`Playback speed ${rate} times`} style={btnDark}>{rate}×</button>
        </div>

        {cand && (
          <>
            <p style={{ color: MUTED, fontSize: 15, lineHeight: 1.45 }}>{cand.reason}</p>
            {cand.quality_flags.includes("short_displacement") && (
              <p style={{ color: AMBER, fontSize: 13 }}>Positions repeat here, so where this change happened is uncertain.</p>
            )}
            {cand.quality_flags.includes("gaps_in_window") && (
              <p style={{ color: AMBER, fontSize: 13 }}>Some seconds in this pass have no reading.</p>
            )}
            <button onClick={() => toggle(cand, "shortlisted")} style={btnSoft}>
              {markOf(cand)?.shortlisted ? "✓ Saved for next trip" : "Save for next trip"}
            </button>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}>
              <button onClick={() => toggle(cand, "verified")} style={link}>{markOf(cand)?.verified ? "✓ Verified" : "Mark verified"}</button>
              <button onClick={() => toggle(cand, "dismissed")} style={{ ...link, color: MUTED }}>{markOf(cand)?.dismissed ? "Dismissed · undo" : "Dismiss"}</button>
            </div>
          </>
        )}
        <button onClick={() => { setPlaying(false); setWpSheet({ sec: Math.round(sec) }); }} style={{ ...btnSoft, marginTop: 8 }}>
          + Save waypoint at this moment
        </button>
        {notice && <div role="status" style={{ color: AMBER, marginTop: 8 }}>{notice}</div>}
      </Card>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ color: BLUE, fontWeight: 700, fontSize: 13, letterSpacing: "0.08em" }}>PASSES TO REVISIT</span>
        <button onClick={() => setShowShortlist(true)} style={btnDark}>Shortlist ({shortlist.length})</button>
      </div>
      <div>
        {cands.map((c, i) => (
          <button key={c.id} onClick={() => select(i)} aria-current={i === sel}
            style={{ width: "100%", display: "flex", gap: 12, alignItems: "center", textAlign: "left", padding: "12px 10px",
              background: i === sel ? "rgba(50,139,220,0.12)" : "transparent", border: "none", color: "#eef2f7",
              borderBottom: "1px solid rgba(238,242,247,0.06)", cursor: "pointer", opacity: markOf(c)?.dismissed ? 0.5 : 1 }}>
            <span style={{ color: MUTED, fontWeight: 700, width: 22 }}>{String(i + 1).padStart(2, "0")}</span>
            <span style={{ flex: 1 }}>
              <span style={{ display: "block", fontWeight: 700, color: i === sel ? AMBER : "#eef2f7" }}>{c.label}</span>
              <span style={{ color: MUTED, fontSize: 13 }}>{lakeTime(t0, c.focus_s, zone)} · {c.end_s - c.start_s} sec</span>
            </span>
            <span style={{ fontSize: 13, whiteSpace: "nowrap" }}>
              {(c.depth_m.first * 3.28084).toFixed(1)} → {(c.depth_m.focus * 3.28084).toFixed(1)} → {(c.depth_m.last * 3.28084).toFixed(1)} ft
            </span>
          </button>
        ))}
        {disc.earlier_marks.length > 0 && (
          <div style={{ color: MUTED, fontSize: 13, marginTop: 8 }}>
            {disc.earlier_marks.length} saved {disc.earlier_marks.length === 1 ? "pass" : "passes"} from an earlier review are in your shortlist.
          </div>
        )}
      </div>

      <details style={{ color: MUTED, fontSize: 15, lineHeight: 1.45 }}>
        <summary style={{ cursor: "pointer", color: "#eef2f7" }}>How to read these results</summary>
        <p>Each pass is a stretch where your sonar crossed a depth change, a high or low point, or a long flat while the boat moved
          fairly straight. They're places to look at again, not confirmed structure. One crossing can't show slope, exact edges, hardness
          or fish. Crossing a spot again from another direction is the best check. The depth is the bottom under your sonar, as
          recorded that day.</p>
      </details>

      {showShortlist && (
        <Sheet onClose={() => setShowShortlist(false)}>
          <div style={{ fontWeight: 700, fontSize: 17, marginBottom: 6 }}>Saved for next trip</div>
          {shortlist.length === 0 && <div style={{ color: MUTED }}>Nothing saved yet on this lake.</div>}
          {shortlist.map((m) => (
            <button key={m.candidate_id} style={rowBtn} onClick={() => {
              setShowShortlist(false);
              if (m.scan_id === id) {
                const i = cands.findIndex((c) => c.id === m.candidate_id);
                if (i >= 0) select(i); else if (m.snapshot.focus_s != null) { setSec(m.snapshot.focus_s); }
              } else navigate(`/depth/scans/${m.scan_id}/review?focus=${encodeURIComponent(m.candidate_id)}`);
            }}>
              <b>{m.snapshot.label || "Saved pass"}</b>
              <span style={{ color: MUTED, display: "block", fontSize: 13 }}>
                {m.snapshot.focus_utc ? new Date(m.snapshot.focus_utc).toLocaleString("en-US", { timeZone: zone || undefined }) : ""}
              </span>
            </button>
          ))}
        </Sheet>
      )}

      {wpSheet && survey && (
        <WaypointSheet survey={survey} sec={wpSheet.sec} label={cand?.label}
          onJump={(s) => { setSec(s); setWpSheet({ sec: s }); }}
          onClose={() => setWpSheet(null)}
          onSaved={(wpId) => { setWpSheet(null); setNotice("Waypoint saved. It's on your lake map and in Cast Guide.");
            void setTarget(wpId); }} />
      )}
    </Page>
  );

  function scrub(e: React.PointerEvent<SVGSVGElement>) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    setPlaying(false);
    setNotice(null);
    setSec(Math.round(win.from + f * (win.to - win.from)));
  }
}

function WaypointSheet({ survey, sec, label, onJump, onClose, onSaved }: {
  survey: Survey; sec: number; label?: string; onJump: (s: number) => void; onClose: () => void; onSaved: (id: string) => void;
}) {
  const row = rowAt(survey.rows, sec);
  const hasFix = !!row && row[3] != null && row[4] != null;
  const near = hasFix ? null : nearestFix(survey.rows, sec);
  const sourceId = `${survey.scan_id}:${sec}`;
  const existing = getWaypoints().waypoints.find((w) => w.source_id === sourceId);
  const [name, setName] = useState(`${label || "Scan point"} · ${lakeDate(survey.t0_utc, survey.zone)}`);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    if (!hasFix || existing || busy) return;
    setBusy(true);
    setFailed(false);
    const observed = survey.t0_utc ? new Date(new Date(survey.t0_utc).getTime() + sec * 1000).toISOString() : null;
    const wp = await createWaypoint({
      lat: row![3]!, lng: row![4]!, name, category: "other", source: "import", import_id: survey.scan_id,
      source_id: sourceId, depth_ft: row![1] != null ? Math.round(row![1] * 3.28084 * 10) / 10 : null,
      depth_source: "sonar_scan", observed_at: observed, note: "From your Deeper scan (recorded sonar position).",
      ...(lakeFields(survey.lake_key, survey.lake_name) as any),
    }).catch(() => null);
    if (!wp) { setBusy(false); setFailed(true); return; }
    onSaved(wp.id);
  };
  return (
    <Sheet onClose={onClose}>
      <div style={{ fontWeight: 700, fontSize: 17 }}>Save waypoint</div>
      {existing ? (
        <p style={{ color: MUTED }}>You already saved a waypoint at this moment: “{existing.name}”.</p>
      ) : hasFix ? (
        <>
          {failed && <p role="alert" style={{ color: "#F87171", fontWeight: 600 }}>Couldn't save spot. Your phone may be out of storage.</p>}
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Waypoint name" maxLength={80}
            style={{ width: "100%", boxSizing: "border-box", minHeight: 46, borderRadius: 10, padding: "0 12px", marginTop: 10,
              background: "rgba(238,242,247,0.06)", border: "1px solid rgba(238,242,247,0.18)", color: "#fff", fontSize: 16 }} />
          <div style={{ color: MUTED, fontSize: 15, lineHeight: 1.45, marginTop: 10 }}>
            Depth {fmtFt(row![1])} (sonar, one-second median) · {lakeTime(survey.t0_utc, sec, survey.zone, true)}<br />
            Position: the recorded sonar position at that second (not your phone's location).
          </div>
          <button onClick={save} disabled={busy} style={{ ...btnPrimary, width: "100%", marginTop: 12 }}>{busy ? "Saving…" : "Save waypoint"}</button>
        </>
      ) : (
        <>
          <p style={{ color: MUTED }}>There's no GPS position at this second, so a waypoint can't be placed here.</p>
          {near && <button onClick={() => onJump(near[0])} style={{ ...btnSoft, width: "100%" }}>
            Jump to the nearest position ({near[0] > sec ? "+" : "−"}{Math.abs(near[0] - sec)} s)</button>}
        </>
      )}
    </Sheet>
  );
}

function Page({ children }: { children: ReactNode }) {
  return <div style={{ minHeight: "100%", background: INK, color: "#eef2f7", padding: "16px 16px 32px" }}>
    <div style={{ maxWidth: 640, margin: "0 auto", display: "grid", gap: 12 }}>{children}</div></div>;
}
function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ background: SURFACE, borderRadius: 16, padding: 14, border: "1px solid rgba(238,242,247,0.08)", ...style }}>{children}</div>;
}
function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div role="dialog" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxHeight: "75%", overflowY: "auto", background: SURFACE,
        borderRadius: "18px 18px 0 0", padding: "16px 16px calc(env(safe-area-inset-bottom,0px) + 16px)", color: "#eef2f7" }}>{children}</div>
    </div>
  );
}

const link: CSSProperties = { background: "none", border: "none", color: BLUE, fontWeight: 600, fontSize: 15, cursor: "pointer", minHeight: 44, padding: 0, textAlign: "left" };
const btnPrimary: CSSProperties = { minHeight: 50, borderRadius: 12, border: "none", background: BLUE, color: "#fff", fontWeight: 600, fontSize: 17, cursor: "pointer" };
const btnDark: CSSProperties = { minHeight: 50, minWidth: 64, borderRadius: 12, border: "none", background: "rgba(238,242,247,0.08)", color: "#eef2f7", fontWeight: 600, fontSize: 15, cursor: "pointer", padding: "0 14px" };
const btnSoft: CSSProperties = { width: "100%", minHeight: 50, borderRadius: 12, border: "none", background: "rgba(50,139,220,0.16)", color: "#9cc9f5", fontWeight: 600, fontSize: 15, cursor: "pointer" };
const rowBtn: CSSProperties = { width: "100%", minHeight: 52, background: "none", border: "none", color: "#eef2f7", borderBottom: "1px solid rgba(238,242,247,0.06)", textAlign: "left", fontSize: 15, cursor: "pointer", padding: "8px 0" };
