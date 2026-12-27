// src/components/depth/DepthBandControl.tsx
//
// Sheet for choosing the depth band (bottom-depth range to follow). Used by
// planning mode (DepthPanel) and Finder sessions. `bottom` positions it above
// the toolbar (passed in to avoid importing FinderOverlay here).

import { BAND_LIMITS, BAND_PRESETS, bandLabel, setDepthBand, useDepthBand } from "@/lib/depth-band";

type Props = { bottom: string; personal?: boolean; onClose: () => void };

export default function DepthBandControl({ bottom, personal, onClose }: Props) {
  const band = useDepthBand();
  const step = (key: "minFt" | "maxFt", by: number) => setDepthBand({ on: true, [key]: band[key] + by });
  const isPreset = (p: [number, number]) => band.on && band.minFt === p[0] && band.maxFt === p[1];

  return (
    <div style={{ ...st.sheet, bottom }} role="dialog" aria-label="Depth band">
      <div style={st.head}>
        <div>
          <div style={st.title}>Depth band</div>
          <div style={st.sub}>Highlights bottom depth in this range. Follow the lines to stay over it.</div>
        </div>
        <button style={st.x} onClick={onClose} aria-label="Close">×</button>
      </div>

      <div style={st.chips}>
        {BAND_PRESETS.map((p) => (
          <button key={p.join("-")} style={{ ...st.chip, ...(isPreset(p) ? st.chipOn : {}) }}
            onClick={() => setDepthBand({ on: true, minFt: p[0], maxFt: p[1] })}>
            {p[0]}–{p[1]}
          </button>
        ))}
      </div>

      <div style={st.steppers}>
        <Stepper label="Shallow edge" value={band.minFt} color="#ffd166"
          onMinus={() => step("minFt", -1)} onPlus={() => step("minFt", 1)}
          minusOff={band.minFt <= BAND_LIMITS.min} plusOff={band.minFt >= BAND_LIMITS.max - BAND_LIMITS.minWidth} />
        <Stepper label="Deep edge" value={band.maxFt} color="#ff7a1a"
          onMinus={() => step("maxFt", -1)} onPlus={() => step("maxFt", 1)}
          minusOff={band.maxFt <= band.minFt + BAND_LIMITS.minWidth} plusOff={band.maxFt >= BAND_LIMITS.max} />
      </div>

      <div style={st.note}>
        Bottom depth at today's lake level, not lure depth.
        {personal ? " On your chart, lines appear only where it's measured or within 8 m; striped band = estimated." : ""}
      </div>

      <div style={st.row}>
        <button style={st.secondary} onClick={() => { setDepthBand({ on: false }); onClose(); }}>Band off</button>
        <button style={st.primary} onClick={() => { setDepthBand({ on: true }); onClose(); }}>
          Show {bandLabel(band)}
        </button>
      </div>
    </div>
  );
}

function Stepper(p: { label: string; value: number; color: string; onMinus: () => void; onPlus: () => void; minusOff: boolean; plusOff: boolean }) {
  return (
    <div style={st.stepper}>
      <div style={st.stepLabel}><span style={{ ...st.swatch, background: p.color }} />{p.label}</div>
      <div style={st.stepRow}>
        <button style={st.stepBtn} disabled={p.minusOff} onClick={p.onMinus} aria-label={`${p.label} shallower`}>−</button>
        <span style={st.stepVal}>{p.value}<span style={st.stepUnit}> ft</span></span>
        <button style={st.stepBtn} disabled={p.plusOff} onClick={p.onPlus} aria-label={`${p.label} deeper`}>+</button>
      </div>
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  sheet: {
    position: "fixed", left: 10, right: 10, zIndex: 40, maxWidth: 520, margin: "0 auto", background: "rgba(16,20,28,0.97)",
    border: "1px solid rgba(255,176,32,0.35)", borderRadius: 20, padding: "12px 14px", color: "#eef2f7",
    boxShadow: "0 12px 32px rgba(0,0,0,0.5)",
  },
  head: { display: "flex", alignItems: "flex-start", gap: 10 },
  title: { fontWeight: 700, fontSize: 15 },
  sub: { fontSize: 12, color: "rgba(255,255,255,0.6)", marginTop: 2 },
  x: { marginLeft: "auto", background: "none", border: "none", color: "rgba(255,255,255,0.6)", fontSize: 22, lineHeight: "22px", padding: 0, width: 28, height: 28 },
  chips: { display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" },
  chip: { background: "rgba(255,255,255,0.06)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 999,
    padding: "6px 11px", fontSize: 13, fontWeight: 600, fontVariantNumeric: "tabular-nums" },
  chipOn: { background: "rgba(255,176,32,0.22)", border: "1px solid #ffb020", color: "#ffd88a" },
  steppers: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 },
  stepper: { background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: "8px 10px" },
  stepLabel: { fontSize: 11, color: "rgba(255,255,255,0.6)", display: "flex", alignItems: "center", gap: 6 },
  swatch: { width: 14, height: 3, borderRadius: 2, display: "inline-block" },
  stepRow: { display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4 },
  stepBtn: { width: 34, height: 34, borderRadius: 10, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.06)",
    color: "#eef2f7", fontSize: 20, lineHeight: "30px", padding: 0 },
  stepVal: { fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums" },
  stepUnit: { fontSize: 12, fontWeight: 600, color: "rgba(255,255,255,0.55)" },
  note: { fontSize: 11, color: "rgba(255,255,255,0.5)", marginTop: 10 },
  row: { display: "flex", gap: 8, marginTop: 10 },
  primary: { flex: 1.4, background: "#ffb020", color: "#1a1204", border: "none", borderRadius: 12, padding: "10px", fontSize: 14, fontWeight: 800 },
  secondary: { flex: 1, background: "rgba(255,255,255,0.07)", color: "#eef2f7", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: "10px", fontSize: 14, fontWeight: 600 },
};
