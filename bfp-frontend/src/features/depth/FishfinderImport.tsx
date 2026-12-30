// src/features/depth/FishfinderImport.tsx
//
// Fishfinder data (Discovery, behind the shell + discovery switches):
//   choose → review (file, lake, lake-local time range, units, coverage
//   warnings, scan path; change lake or add a new one in Lake Builder) → add
//   (background build, polled) → result (acres newly charted) → Review passes.
// The page is visible to everyone; choosing a file is Pro (server enforces it).
// Deeper CSV exports only. Humminbird is listed as coming soon, never accepted.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  addScan, ApiError, getFormats, listScans, removeScan, stageScan, waitForScan,
  type Formats, type Scan,
} from "@/lib/sonar-api";
import { carousel, currentItem, loadMyWaters, useMyWaters, type CarouselItem } from "@/lib/my-waters";
import { elapsed, lakeDate, lakeTime } from "@/lib/discovery-view";

const INK = "#080F17";
const SURFACE = "#101A24";
const BLUE = "#328BDC";
const MUTED = "rgba(238,242,247,0.62)";
const AMBER = "#fbbf24";

// The chosen file survives a detour through Lake Builder ("add a new lake") in this app session.
let pendingFile: File | null = null;

type Step = "choose" | "staging" | "review" | "processing" | "done";

const FLAG_TEXT: Record<string, string> = {
  sparse_gps: "Less than half of the readings have a GPS position.",
  no_gps: "No GPS positions: this scan can't be placed on the map. Deeper only records positions in Boat or On-shore GPS mode.",
  suspected_clock_jump: "The time jumps by more than an hour inside this file. Check the device clock.",
  timestamps_out_of_order: "Some readings are out of time order; they were sorted.",
  check_units_depth: "Depths look unusually deep for metres. Check the export's units.",
};

function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ background: SURFACE, borderRadius: 14, padding: 14, border: "1px solid rgba(238,242,247,0.08)", ...style }}>{children}</div>;
}

function PathPreview({ path }: { path?: [number, number][] }) {
  const d = useMemo(() => {
    if (!path || path.length < 2) return null;
    const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180);
    const w = (x1 - x0) * k || 1e-9, h = y1 - y0 || 1e-9, s = Math.min(300 / w, 160 / h);
    return path.map((p, i) => `${i ? "L" : "M"}${(10 + (p[0] - x0) * k * s).toFixed(1)},${(10 + (y1 - p[1]) * s).toFixed(1)}`).join("");
  }, [path]);
  if (!d) return null;
  return (
    <svg viewBox="0 0 320 180" style={{ width: "100%", height: 150, background: "#0b1520", borderRadius: 12 }} aria-label="Scan path">
      <path d={d} fill="none" stroke="#5eead4" strokeWidth={1.6} strokeDasharray="2 3" />
      <text x="10" y="172" fill={MUTED} fontSize="10">Scan path (from your file)</text>
    </svg>
  );
}

export function FishfinderImport() {
  const navigate = useNavigate();
  const loc = useLocation();
  const mw = useMyWaters();
  const items = useMemo(() => carousel(mw), [mw]);
  const params = new URLSearchParams(loc.search);
  const [lakeKey, setLakeKey] = useState<string | null>(params.get("lake"));
  const lake: CarouselItem | null = useMemo(
    () => items.find((i) => i.key === lakeKey) || (lakeKey ? null : currentItem(mw)),
    [items, lakeKey, mw],
  );
  const [formats, setFormats] = useState<Formats | null>(null);
  const [step, setStep] = useState<Step>("choose");
  const [scan, setScan] = useState<Scan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proPrompt, setProPrompt] = useState(false);
  const [help, setHelp] = useState(false);
  const [picker, setPicker] = useState(false);
  const [confirmOutside, setConfirmOutside] = useState(false);
  const [mine, setMine] = useState<Scan[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { void loadMyWaters(); getFormats().then(setFormats).catch(() => setFormats(null)); }, []);
  useEffect(() => {
    if (!lake) return;
    listScans(lake.key).then((r) => setMine(r.scans)).catch(() => setMine([]));
  }, [lake?.key, step]);

  // Back from Lake Builder with a file still chosen: stage it on the new lake
  useEffect(() => {
    if (pendingFile && lake && step === "choose") void stage(pendingFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lake?.key]);

  async function stage(file: File, target: CarouselItem | null = lake) {
    if (!target) return;
    pendingFile = file;
    setError(null);
    setStep("staging");
    try {
      const s = await stageScan(file, target.key, target.name);
      setScan(s);
      setConfirmOutside(false);
      setStep("review");
    } catch (e: any) {
      setStep("choose");
      if (e instanceof ApiError && e.code === "pro_required") setProPrompt(true);
      else setError(e?.message || "Couldn't read this file.");
    }
  }

  async function add() {
    if (!scan) return;
    if (scan.summary.lake_check === "elsewhere" && !confirmOutside) {
      setConfirmOutside(true);
      return;
    }
    setStep("processing");
    setError(null);
    try {
      await addScan(scan.id, confirmOutside);
      const done = await waitForScan(scan.id);
      setScan(done);
      pendingFile = null;
      if (done.status === "failed") {
        setError(done.error || "We couldn't build the map from this scan. Your existing map is unchanged.");
        setStep("review");
      } else setStep("done");
    } catch (e: any) {
      setError(e?.message || "Couldn't add this scan. Your existing map is unchanged.");
      setStep("review");
    }
  }

  const deeper = formats?.formats.find((f) => f.id === "deeper_csv");
  const s = scan?.summary;
  const zone = s?.zone || null;
  const survey = s?.survey;

  return (
    <div style={{ minHeight: "100%", background: INK, color: "#eef2f7", padding: "16px 16px 32px" }}>
      <div style={{ maxWidth: 560, margin: "0 auto", display: "grid", gap: 14 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, margin: "4px 0 0" }}>
          {step === "review" ? "Review scan" : step === "done" ? "Lake map updated" : "Fishfinder data"}
        </h1>

        {/* Lake */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div>
              <div style={{ color: MUTED, fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em" }}>Lake</div>
              <div style={{ fontWeight: 800, fontSize: 17 }}>{lake?.name || "Choose a lake"}</div>
            </div>
            {(step === "choose" || step === "review") && (
              <button onClick={() => setPicker(true)} style={linkBtn}>{lake ? "Change" : "Choose"}</button>
            )}
          </div>
        </Card>

        {step === "choose" || step === "staging" ? (
          <>
            <p style={{ color: MUTED, margin: 0 }}>Add depth readings from your own fishfinder to your private lake map.</p>
            <Card>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>Sonar source</div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0" }}>
                <span><b>Deeper</b> <span style={{ color: MUTED }}>CSV export</span></span>
                <span style={{ color: BLUE, fontWeight: 700 }}>Supported</span>
              </div>
              {(formats?.not_supported_yet || [{ id: "humminbird", label: "Humminbird" }]).map((f) => (
                <div key={f.id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0",
                  borderTop: "1px solid rgba(238,242,247,0.06)" }}>
                  <b>{f.label}</b><span style={{ color: MUTED }}>Coming soon</span>
                </div>
              ))}
            </Card>
            <input ref={fileInput} type="file" accept=".csv,text/csv" style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void stage(f); }} />
            <button disabled={!lake || step === "staging"} onClick={() => fileInput.current?.click()} style={primary(!lake)}>
              {step === "staging" ? "Reading your file…" : "Choose CSV file"}
            </button>
            <button onClick={() => setHelp((v) => !v)} style={linkBtn}>How to export from Deeper {help ? "▴" : "▾"}</button>
            {help && <Card><div style={{ color: MUTED, lineHeight: 1.45 }}>{deeper?.help ||
              "In the Fish Deeper app, open the scan in History and export it as CSV after it has synced. Only scans recorded in Boat or On-shore GPS mode include positions."}</div></Card>}
            <div style={{ color: MUTED, fontSize: 13, textAlign: "center" }}>🔒 Private to you</div>
          </>
        ) : null}

        {step === "review" && s && (
          <>
            <PathPreview path={s.path} />
            <Card>
              <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{scan?.label || "Scan"}</div>
              <div style={{ color: MUTED, fontSize: 13 }}>Deeper · CSV export</div>
              <Rows rows={[
                ["When", s.started_at ? `${lakeDate(s.started_at, zone)} · ${lakeTime(s.started_at, 0, zone)} – ${lakeTime(s.started_at, survey?.duration_s ?? s.duration_min * 60, zone, true)}` : "Unknown"],
                ["Length", elapsed(survey?.duration_s ?? s.duration_min * 60)],
                ["Depth readings", s.readings.toLocaleString()],
                ["Depth range", `${s.depth_ft.min}–${s.depth_ft.max} ft`],
                ["Units", "Metres and °C (assumed — the export doesn't say)"],
                ...(survey ? [["Seconds without depth", survey.counts.seconds_without_depth?.toLocaleString() ?? "0"] as [string, string]] : []),
              ]} />
            </Card>
            <LakeCheck s={s} lakeName={lake?.name} />
            {survey?.flags.filter((f) => FLAG_TEXT[f]).map((f) => (
              <div key={f} role="note" style={{ color: AMBER, fontSize: 15 }}>⚠︎ {FLAG_TEXT[f]}</div>
            ))}
            {s.already_added && <div style={{ color: AMBER }}>This file is already in your map. Adding it again changes nothing.</div>}
            {error && <div role="alert" style={{ color: AMBER }}>{error}</div>}
            {confirmOutside && <div role="alert" style={{ color: AMBER }}>Most of this scan is outside {lake?.name}. Choose the right lake, or tap again to add it anyway.</div>}
            <button onClick={add} style={primary(false)}>{confirmOutside ? "Add anyway" : "Add to lake map"}</button>
            <button onClick={() => { setScan(null); pendingFile = null; setStep("choose"); }} style={linkBtn}>Choose another file</button>
          </>
        )}

        {step === "processing" && (
          <Card><div style={{ fontWeight: 700 }}>Building your map…</div>
            <div style={{ color: MUTED, marginTop: 4 }}>Your existing map stays as it is until this finishes.</div></Card>
        )}

        {step === "done" && scan?.result && (
          <>
            <Card>
              <div style={{ fontSize: 28, fontWeight: 800 }}>
                {scan.result.area_measurable === false ? "Depth readings added"
                  : scan.result.newly_charted_acres.total > 0
                  ? `${scan.result.newly_charted_acres.total.toFixed(1)} acres newly charted`
                  : "No new area"}
              </div>
              <div style={{ color: MUTED, marginTop: 4 }}>
                {!scan.result.readings_added ? "This scan was already in your map."
                  : scan.result.area_measurable === false
                  ? `${scan.result.readings_added.toLocaleString()} readings added. Charted area is measured inside the lake's outline — outline this lake in Lake Builder to see it.`
                  : `${scan.result.readings_added.toLocaleString()} readings added · ${scan.result.charted_acres.total.toFixed(1)} acres charted on this lake`}
              </div>
            </Card>
            <button onClick={() => navigate(`/depth/scans/${scan.id}/review`)} style={primary(false)}>Review passes</button>
            <button onClick={() => navigate("/explore")} style={secondary}>View lake</button>
            <button onClick={() => { setScan(null); setStep("choose"); }} style={linkBtn}>Add another scan</button>
          </>
        )}

        {/* Scans already on this lake */}
        {step === "choose" && mine.filter((m) => m.status === "added").length > 0 && (
          <Card>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Your scans on this lake</div>
            {mine.filter((m) => m.status === "added").map((m) => (
              <div key={m.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8,
                padding: "8px 0", borderTop: "1px solid rgba(238,242,247,0.06)" }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 600, overflowWrap: "anywhere" }}>{m.label || "Scan"}</span>
                  <span style={{ color: MUTED, fontSize: 13 }}>
                    {m.summary.started_at ? lakeDate(m.summary.started_at, m.summary.zone || null) : ""} · {m.summary.readings.toLocaleString()} readings
                  </span>
                </span>
                <span style={{ display: "flex", gap: 12 }}>
                  <button onClick={() => navigate(`/depth/scans/${m.id}/review`)} style={linkBtn}>Review</button>
                  <button style={{ ...linkBtn, color: MUTED }} onClick={async () => {
                    if (!window.confirm("Remove this scan? Its readings leave your map, which is rebuilt from your other scans. Waypoints you saved stay.")) return;
                    await removeScan(m.id).catch(() => undefined);
                    setMine((x) => x.filter((y) => y.id !== m.id));
                  }}>Remove</button>
                </span>
              </div>
            ))}
          </Card>
        )}
      </div>

      {proPrompt && (
        <Sheet onClose={() => setProPrompt(false)}>
          <div style={{ fontWeight: 800, fontSize: 17 }}>Build your own depth map</div>
          <p style={{ color: MUTED, lineHeight: 1.45 }}>Turning your fishfinder scans into a private depth map is part of Clarity Pro.</p>
          <button onClick={() => navigate("/upgrade")} style={primary(false)}>See Pro</button>
        </Sheet>
      )}

      {picker && (
        <Sheet onClose={() => setPicker(false)}>
          <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 6 }}>Which lake is this scan from?</div>
          {items.map((w) => (
            <button key={w.key} onClick={() => {
              setLakeKey(w.key); setPicker(false);
              if (pendingFile && step === "review") void stage(pendingFile, w);
            }} style={{ ...rowBtn, fontWeight: w.key === lake?.key ? 800 : 600 }}>{w.name}</button>
          ))}
          <button onClick={() => {
            setPicker(false);
            navigate("/lake-builder", { state: { mode: "add", lat: s?.center.lat, lng: s?.center.lng, suggestedName: "",
              returnTo: "/depth/import" } });
          }} disabled={!s} style={{ ...rowBtn, color: BLUE }}>+ Add a new lake{s ? "" : " (choose a file first)"}</button>
        </Sheet>
      )}
    </div>
  );
}

function LakeCheck({ s, lakeName }: { s: Scan["summary"]; lakeName?: string }) {
  const pct = s.inside_share != null ? Math.round(s.inside_share * 100) : null;
  const map: Record<string, [string, string]> = {
    match: ["#4ade80", `Scan matches this lake${pct != null ? ` · ${pct}% of readings inside` : ""}`],
    partial: [AMBER, `Only ${pct}% of readings are inside ${lakeName || "this lake"}'s outline. Official outlines can be off.`],
    elsewhere: [AMBER, `Most readings are outside ${lakeName || "this lake"}. Is this the right lake?`],
    no_outline: [MUTED, "This lake has no outline yet, so the scan can't be checked against it."],
  };
  const [color, text] = map[s.lake_check];
  return <div style={{ color, fontWeight: 600 }}>{s.lake_check === "match" ? "✓ " : ""}{text}</div>;
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <div style={{ marginTop: 8 }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0",
          borderTop: "1px solid rgba(238,242,247,0.06)", fontSize: 15 }}>
          <span style={{ color: MUTED }}>{k}</span><span style={{ textAlign: "right" }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div role="dialog" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(0,0,0,0.5)",
      display: "flex", alignItems: "flex-end" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxHeight: "75%", overflowY: "auto", background: SURFACE,
        borderRadius: "18px 18px 0 0", padding: "16px 16px calc(env(safe-area-inset-bottom,0px) + 16px)", color: "#eef2f7" }}>
        {children}
      </div>
    </div>
  );
}

const primary = (disabled: boolean): CSSProperties => ({
  width: "100%", minHeight: 50, borderRadius: 12, border: "none", fontWeight: 700, fontSize: 16,
  background: disabled ? "rgba(238,242,247,0.12)" : BLUE, color: disabled ? MUTED : "#fff", cursor: disabled ? "default" : "pointer",
});
const secondary: CSSProperties = { width: "100%", minHeight: 48, borderRadius: 12, border: `1px solid ${BLUE}`,
  background: "transparent", color: BLUE, fontWeight: 700, fontSize: 15, cursor: "pointer" };
const linkBtn: CSSProperties = { background: "none", border: "none", color: BLUE, fontWeight: 700, fontSize: 15,
  cursor: "pointer", minHeight: 44, padding: 0 };
const rowBtn: CSSProperties = { width: "100%", minHeight: 50, background: "none", border: "none", color: "#eef2f7",
  borderBottom: "1px solid rgba(238,242,247,0.06)", textAlign: "left", fontSize: 15, cursor: "pointer" };
