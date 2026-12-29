// src/features/plans/BuildPlanSheet.tsx
//
// Build a plan (Clarity 2.0), over the selected lake: Date, Fishing window, Fishing from,
// Water clarity, and the strategy (Clarity recommends / Choose my lures). Sensible defaults
// so Generate works with no changes: today, the last window used (4 h the first time),
// the last access, Unknown clarity. Generating never touches a running fishing session;
// a failure keeps every choice for a retry. Plans are Pro (the server enforces it).

import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { generatePlan, RateLimitError } from "@/lib/api";
import type { LakeHomeData } from "@/lib/lake-home-api";
import type { Water } from "@/lib/my-waters";
import { getAccount } from "@/lib/account-scope";
import { Overlay } from "@/design/Overlay";
import { Chevron, Close } from "@/design/icons";
import { LurePicker, lureName, type LureChoice } from "@/features/plans/LurePicker";
import {
  addDays, dayLabel, durationLabel, label, lakeClock, loadTrip, MAX_DAYS, parseClock, PRESETS, rememberTrip,
  resolveWindow, serverLureName, type Access, type Clarity, type Trip,
} from "@/features/plans/trip";

type Sub = null | "date" | "window" | "access" | "clarity" | "lures";

const ACCESS: { id: Access; label: string; sub: string }[] = [
  { id: "bank", label: "Bank", sub: "Shoreline only" },
  { id: "kayak", label: "Kayak", sub: "Boat targets, shorter travel" },
  { id: "boat", label: "Boat", sub: "The whole lake" },
];
const CLARITY: { id: Clarity; label: string; sub: string; swatch: string }[] = [
  { id: "clear", label: "Clear", sub: "You can see a white lure several feet down", swatch: "#3B82B8" },
  { id: "stained", label: "Stained", sub: "A white lure fades within a foot or two", swatch: "#4E6B3A" },
  { id: "muddy", label: "Muddy", sub: "Opaque, brown water", swatch: "#7A5A36" },
  { id: "unknown", label: "Unknown", sub: "Unsure? Leave it unknown", swatch: "transparent" },
];

export function BuildPlanSheet({ water, home, onClose }: { water: Water; home: LakeHomeData | null; onClose: () => void }) {
  const navigate = useNavigate();
  const [trip, setTrip] = useState<Trip>(loadTrip);
  const [mode, setMode] = useState<"recommended" | "lures">("recommended");
  const [lures, setLures] = useState<LureChoice>({ primary: null, pivot: null });
  const [sub, setSub] = useState<Sub>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const offset = Number(home?.weather?.timezone_offset ?? -new Date().getTimezoneOffset() * 60);
  const today = lakeClock(new Date(), offset).date;
  const date = addDays(today, trip.dayOffset);
  // Sun times: today from the live weather, later days from the outlook (Pro); manual times always work
  const sun = useMemo(() => {
    if (trip.dayOffset === 0) return { sunrise: parseClock(home?.weather?.sunriseTime), sunset: parseClock(home?.weather?.sunsetTime) };
    const d = home?.daily?.find((x) => x.date === date);
    return { sunrise: parseClock(d?.sunrise), sunset: parseClock(d?.sunset) };
  }, [trip.dayOffset, date, home]);
  const win = resolveWindow(trip, new Date(), offset, sun);
  const set = (p: Partial<Trip>) => { setTrip((t) => ({ ...t, ...p })); setErr(null); };

  const generate = async () => {
    if (!win.ok) { setErr(win.error); return; }
    if (mode === "lures" && !lures.primary) { setSub("lures"); return; }
    if (water.lat == null || water.lng == null) { setErr("This water has no position yet."); return; }
    const email = getAccount();
    if (!email || email.startsWith("id:")) { setErr("Sign in again to build a plan."); return; }
    setBusy(true);
    setErr(null);
    try {
      const res = await generatePlan({
        email, latitude: water.lat, longitude: water.lng, location_name: water.name, lake_key: water.lake_key ?? undefined,
        access_type: trip.access, clarity: trip.clarity, mode, planned_start: win.start, planned_end: win.end,
        ...(mode === "lures" && lures.primary ? { user_primary_lure: serverLureName(lures.primary) } : {}),
        ...(mode === "lures" && lures.pivot ? { user_secondary_lure: serverLureName(lures.pivot) } : {}),
      });
      rememberTrip(trip);
      onClose();
      navigate(`/plan?token=${res.token}&owner=1`, { state: { planResponse: res, lakeName: water.name } });
    } catch (e: any) {
      const { status, detail } = parseApiError(e);
      if (e instanceof RateLimitError || status === 429) setErr("You've used today's plans. More tomorrow.");
      else if (status === 403) setErr("Building plans is part of Clarity Pro.");
      else if (status === 400 && detail) setErr(detail);
      else setErr("Couldn't build the plan. Your choices are kept: try again.");
    } finally {
      setBusy(false);
    }
  };

  const windowText = win.ok ? `${label(win.startMin)}–${label(win.endMin)} · ${durationLabel(win.minutes)}` : "Choose";
  const Row = ({ title, value, onClick }: { title: string; value: string; onClick: () => void }) => (
    <button className="c2-list-row" onClick={onClick} disabled={busy}>
      <span className="c2-list-row__body"><span className="c2-list-row__title">{title}</span></span>
      <span className="c2-muted" style={{ fontWeight: 600 }}>{value}</span>
      <Chevron color="var(--muted)" />
    </button>
  );

  return (
    <Overlay>
      <div role="dialog" aria-label={`Build a plan for ${water.name}`} className="c2-sheet-backdrop" onClick={() => !busy && onClose()}>
        <div className="c2-sheet c2-sheet--tall" onClick={(e) => e.stopPropagation()}>
          {sub === "lures" ? (
            <LurePicker initial={lures} onBack={() => setSub(null)} onUse={(c) => { setLures(c); setMode("lures"); setSub(null); }} />
          ) : sub === "date" ? (
            <Pick title="Date" onBack={() => setSub(null)}>
              {Array.from({ length: MAX_DAYS + 1 }, (_, i) => (
                <Option key={i} on={trip.dayOffset === i} title={dayLabel(i, addDays(today, i))}
                  onPick={() => { set({ dayOffset: i, startMode: i > 0 && trip.startMode === "now" ? "time" : trip.startMode }); setSub(null); }} />
              ))}
            </Pick>
          ) : sub === "window" ? (
            <Pick title="Fishing window" onBack={() => setSub(null)}>
              <div className="c2-micro" style={{ margin: "4px 0 6px" }}>Start</div>
              <div className="c2-seg" role="radiogroup" aria-label="Start">
                {trip.dayOffset === 0 && <SegBtn on={trip.startMode === "now"} onClick={() => set({ startMode: "now" })}>Now</SegBtn>}
                <SegBtn on={trip.startMode === "sunrise"} onClick={() => set({ startMode: "sunrise" })} disabled={sun.sunrise == null}>Sunrise</SegBtn>
                <SegBtn on={trip.startMode === "time"} onClick={() => set({ startMode: "time" })}>Time</SegBtn>
              </div>
              {trip.startMode === "time" && (
                <input type="time" className="c2-time" value={trip.time} step={900} onChange={(e) => set({ time: e.target.value })} aria-label="Start time" />
              )}
              <div className="c2-micro" style={{ margin: "14px 0 6px" }}>How long</div>
              <div className="c2-chips-grid">
                {PRESETS.map((m) => <SegBtn key={m} on={trip.duration === m} onClick={() => set({ duration: m })}>{durationLabel(m)}</SegBtn>)}
                <SegBtn on={typeof trip.duration === "number" && !PRESETS.includes(trip.duration)}
                  onClick={() => set({ duration: typeof trip.duration === "number" && !PRESETS.includes(trip.duration) ? trip.duration : 90 })}>Custom</SegBtn>
              </div>
              {typeof trip.duration === "number" && !PRESETS.includes(trip.duration) && (
                <label className="c2-caption" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
                  Minutes <input type="number" min={15} max={960} step={15} className="c2-time" style={{ width: 110 }} value={trip.duration}
                    onChange={(e) => set({ duration: Math.max(15, Math.min(960, Number(e.target.value) || 15)) })} />
                </label>
              )}
              <button className={`c2-list-row${trip.duration === "daylight" ? " is-on" : ""}`} style={{ marginTop: 8 }}
                onClick={() => set({ duration: "daylight", startMode: trip.startMode === "now" ? "now" : "sunrise" })}
                disabled={sun.sunset == null}>
                <span className="c2-list-row__body"><span className="c2-list-row__title">Sunrise to sunset</span>
                  {sun.sunset == null && <span className="c2-list-row__sub">Sun times aren't known for that day yet</span>}</span>
                {trip.duration === "daylight" && <span style={{ color: "var(--blue)" }}>●</span>}
              </button>
              <div className="c2-window-sum">
                {win.ok ? <><strong>{label(win.startMin)} – {label(win.endMin)}</strong><span className="c2-muted">{dayLabel(trip.dayOffset, date)} · {durationLabel(win.minutes)}</span></>
                  : <span style={{ color: "var(--amber)" }}>{win.error}</span>}
              </div>
              <button className="c2-btn c2-btn--primary" disabled={!win.ok} onClick={() => setSub(null)}>Use window</button>
            </Pick>
          ) : sub === "access" ? (
            <Pick title="Fishing from" onBack={() => setSub(null)}>
              {ACCESS.map((a) => <Option key={a.id} on={trip.access === a.id} title={a.label} sub={a.sub} onPick={() => { set({ access: a.id }); setSub(null); }} />)}
            </Pick>
          ) : sub === "clarity" ? (
            <Pick title="Water clarity" onBack={() => setSub(null)}>
              {CLARITY.map((c) => (
                <Option key={c.id} on={trip.clarity === c.id} title={c.label} sub={c.sub} swatch={c.swatch}
                  onPick={() => { set({ clarity: c.id }); setSub(null); }} />
              ))}
            </Pick>
          ) : (
            <div className="c2-stack" style={{ gap: 4 }}>
              <div className="c2-row-between" style={{ marginBottom: 4 }}>
                <div>
                  <div className="c2-sheet__title" style={{ margin: 0 }}>Build a plan</div>
                  <div className="c2-caption">{water.name}</div>
                </div>
                <button className="c2-icon-btn" onClick={onClose} aria-label="Close" disabled={busy}><Close /></button>
              </div>
              <Row title="Date" value={dayLabel(trip.dayOffset, date)} onClick={() => setSub("date")} />
              <Row title="Fishing window" value={windowText} onClick={() => setSub("window")} />
              <Row title="Fishing from" value={ACCESS.find((a) => a.id === trip.access)!.label} onClick={() => setSub("access")} />
              <Row title="Water clarity" value={CLARITY.find((c) => c.id === trip.clarity)!.label} onClick={() => setSub("clarity")} />
              <div className="c2-micro" style={{ margin: "12px 0 2px", color: "var(--blue)" }}>Strategy</div>
              <Option on={mode === "recommended"} title="Clarity recommends" sub="Targets for your trip, then the lures to fish them"
                onPick={() => setMode("recommended")} radio />
              <Option on={mode === "lures"} title="Choose my lures"
                sub={lures.primary ? `${lureName(lures.primary)}${lures.pivot ? ` · pivot ${lureName(lures.pivot)}` : " · Clarity picks the pivot"}` : "Pick a primary and an optional pivot"}
                onPick={() => { setMode("lures"); if (!lures.primary) setSub("lures"); }} radio />
              {mode === "lures" && lures.primary && <button className="c2-link" style={{ textAlign: "left" }} onClick={() => setSub("lures")}>Edit lures</button>}
              {err && <p role="status" className="c2-caption" style={{ color: "var(--amber)", margin: "6px 0 0" }}>{err}</p>}
              <button className="c2-btn c2-btn--primary" style={{ marginTop: 10 }} onClick={generate} disabled={busy}>
                {busy ? "Building your plan…" : "Generate plan"}
              </button>
              {busy && <p className="c2-caption" style={{ textAlign: "center" }}>Reading the forecast for your window and writing the plan. Usually 15–30 seconds.</p>}
            </div>
          )}
        </div>
      </div>
    </Overlay>
  );
}

/** apiPost throws "<status> <body>"; the body is FastAPI's {"detail": ...}. */
function parseApiError(e: any): { status: number | null; detail: string | null } {
  const m = /^(\d{3})\s+([\s\S]*)$/.exec(String(e?.message || ""));
  if (!m) return { status: null, detail: null };
  let detail: string | null = null;
  try {
    const d = JSON.parse(m[2]).detail;
    detail = typeof d === "string" ? d : null;
  } catch {
    /* not JSON */
  }
  return { status: Number(m[1]), detail };
}

function Pick({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="c2-stack" style={{ gap: 6 }}>
      <div className="c2-row-between" style={{ marginBottom: 4 }}>
        <button className="c2-link" onClick={onBack}>‹ Back</button>
        <div className="c2-sheet__title" style={{ margin: 0 }}>{title}</div>
        <span style={{ width: 48 }} />
      </div>
      {children}
    </div>
  );
}

function Option({ on, title, sub, onPick, swatch, radio }: { on: boolean; title: string; sub?: string; onPick: () => void; swatch?: string; radio?: boolean }) {
  return (
    <button className={`c2-list-row${on ? " is-on" : ""}`} onClick={onPick} role={radio ? "radio" : undefined} aria-checked={radio ? on : undefined}>
      {swatch !== undefined && <span className="c2-swatch" style={{ background: swatch, border: swatch === "transparent" ? "1px dashed var(--line-strong)" : undefined }} />}
      <span className="c2-list-row__body">
        <span className="c2-list-row__title" style={{ display: "block" }}>{title}</span>
        {sub && <span className="c2-list-row__sub">{sub}</span>}
      </span>
      <span className={`c2-radio${on ? " is-on" : ""}`} aria-hidden />
    </button>
  );
}

function SegBtn({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return <button role="radio" aria-checked={on} className={on ? "is-on" : ""} onClick={onClick} disabled={disabled}>{children}</button>;
}
