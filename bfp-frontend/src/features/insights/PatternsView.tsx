// src/features/insights/PatternsView.tsx
//
// Patterns (Pro; Dec 31 2026, ChatGPT stats boards 10–15, 26): a grouped chooser (What I threw,
// Conditions, When & how big) plus Match conditions, then one dimension at a time with counts and
// shares. Tapping a bar selects it and filters the catch wall below; tapping again clears it.
// Descriptive only: without time spent per lure or per condition these are shares of the log.

import { lbOz, lbOzTotal } from "@/lib/weight";
import { useMemo, useState } from "react";
import type { Ctx } from "./ctx";
import { CatchWall, ShareBars, Strip, pct, photoOf, shortDate } from "./parts";
import { OneDayCheck } from "./SimilarDays";
import { Chevron } from "@/design/icons";
import { LureImage } from "@/features/lures/LureImage";
import {
  countOutings, eligible, groups, qualifies, readiness, shares, techniqueCounts, top, totals, unitWord, type Dim,
} from "@/lib/insights/engine";
import { techniqueOf, TECHNIQUES } from "@/data/lure-options";
import { lureDisplayName } from "@/data/lures";
import { ChevronDown, Close } from "@/design/icons";

export const DIM_META: Record<Dim, { group: string; title: string; chip: string }> = {
  lure: { group: "What I threw", title: "Lure", chip: "Lure" },
  color: { group: "What I threw", title: "Color", chip: "Color" },
  technique: { group: "What I threw", title: "Technique", chip: "Technique" },
  water: { group: "Conditions", title: "Water temperature", chip: "Water temp" },
  air: { group: "Conditions", title: "Air temperature", chip: "Air temp" },
  pressure: { group: "Conditions", title: "Pressure", chip: "Pressure" },
  wind: { group: "Conditions", title: "Wind", chip: "Wind" },
  sky: { group: "Conditions", title: "Sky", chip: "Sky" },
  time: { group: "When & how big", title: "Time of day", chip: "Time" },
  weight: { group: "When & how big", title: "Weight", chip: "Weight" },
};
const GROUPS: { title: string; dims: Dim[] }[] = [
  { title: "What I threw", dims: ["lure", "color", "technique"] },
  { title: "Conditions", dims: ["water", "air", "pressure", "wind", "sky"] },
  { title: "When & how big", dims: ["time", "weight"] },
];
const CONDITIONS: Dim[] = ["water", "air", "pressure", "wind", "sky"];

const SlidersIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" />
  </svg>
);

function Chooser({ dim, onPick, onMatch }: { dim: Dim | null; onPick: (d: Dim) => void; onMatch: () => void }) {
  return (
    <>
      <button className="c2-btn c2-ins__primary c2-ins__match" onClick={onMatch}><SlidersIcon /> Match conditions</button>
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="c2-lib__eyebrow">{g.title}</div>
          <div className="c2-lib__chips">
            {g.dims.map((d) => <button key={d} className={`c2-lib__chip${dim === d ? " is-on" : ""}`} aria-pressed={dim === d} onClick={() => onPick(d)}>{DIM_META[d].chip}</button>)}
          </div>
        </div>
      ))}
    </>
  );
}

export function PatternsView({ ctx, dim, setDim, sel, setSel }: {
  ctx: Ctx; dim: Dim | null; setDim: (d: Dim | null) => void; sel: string | null; setSel: (k: string | null) => void;
}) {
  const [changing, setChanging] = useState(false);
  const [expand, setExpand] = useState(false);
  const [wLure, setWLure] = useState<string | null>(null);
  const [wTech, setWTech] = useState<string | null>(null);
  const [pick, setPick] = useState<"lure" | "tech" | null>(null);
  const scoped = ctx.analysis;   // the one-day check can set an outing aside
  const ready = readiness(scoped);

  // Weight: lure and technique filters narrow the population first
  const base = useMemo(() => dim === "weight"
    ? scoped.filter((e) => (!wLure || (e.lure || "").trim().toLowerCase().replace(/[-\s]+/g, "_") === wLure) && (!wTech || techniqueOf(e.lure) === wTech))
    : scoped, [scoped, dim, wLure, wTech]);

  if (!dim) {
    return (
      <>
        <h2 className="c2-ins__headline" style={{ marginTop: 18 }}>Explore your catches</h2>
        <Chooser dim={null} onPick={(d) => { setDim(d); setSel(null); }} onMatch={() => ctx.push({ kind: "match" })} />
      </>
    );
  }

  const unit = ctx.unit;
  const el = eligible(base, dim);
  const excluded = base.length - el.length;
  const rows = dim === "technique"
    ? techniqueCounts(base).map((t) => ({ key: t.key, label: t.label, count: t.count, share: el.length ? t.count / el.length : 0, catches: t.catches }))
    : shares(base, dim).map((g) => ({ key: g.key, label: g.label, count: g.count, share: g.share, catches: g.catches }));
  const long = (dim === "lure" || dim === "color") && rows.length > 6;
  const shown = long && !expand ? rows.slice(0, dim === "lure" ? 4 : 6) : rows;
  const selected = rows.find((r) => r.key === sel) || null;
  const selGroup = selected ? groups(base, dim, unit).find((g) => g.key === selected.key) : undefined;
  const selOk = selGroup ? qualifies(selGroup, el, unit) : false;
  const topLure = selected && dim !== "lure" && selected.catches.length ? top(selected.catches, "lure") : null;
  const wall = selected ? selected.catches : base;
  const t = dim === "weight" ? totals(base) : null;

  const meta: Record<Dim, string> = {
    lure: `${el.length} fish · ${rows.length} ${rows.length === 1 ? "lure" : "lures"} · ranked by catch count`,
    color: `${el.length} fish with a color logged${excluded ? ` · ${excluded} without` : ""}`,
    technique: `Share of ${el.length} logged ${el.length === 1 ? "catch" : "catches"}`,
    water: `${el.length} of ${base.length} catches have a measured water temperature (a USGS gauge on the same water). ${excluded ? `The other ${excluded} have no reading.` : ""}`,
    air: `${el.length} of ${base.length} catches have an air temperature`,
    pressure: `${el.length} of ${base.length} catches have a pressure reading`,
    wind: `${el.length} of ${base.length} catches have wind`,
    sky: `${el.length} of ${base.length} catches have sky data`,
    time: `${el.length} of ${base.length} catches have a time`,
    weight: `${el.length} of ${base.length} fish weighed`,
  };
  const caveat = CONDITIONS.includes(dim) ? "Share of catches you logged in these conditions, not a measure of what works best."
    : dim === "time" ? "By each catch's local time. Time fished in each window is unknown."
    : dim === "weight" ? null
    : "Share of the fish you logged. How long you fished each one is unknown, so this isn't a measure of what works best.";

  const lureOpts = groups(scoped, "lure", unit);
  return (
    <>
      <div className="c2-ins__dimhead">
        <div><div className="c2-lib__eyebrow">{DIM_META[dim].group}</div><h2>{DIM_META[dim].title}</h2></div>
        <button className="c2-ins__change" onClick={() => setChanging(true)}>Change <ChevronDown size={16} /></button>
      </div>
      {dim !== "water" && <p className="c2-ins__meta">{meta[dim]}</p>}

      {dim === "water" && (
        <>
          <Strip items={[{ value: String(el.length), label: "Measured" }, { value: String(excluded), label: "No reading" }, { value: String(base.length), label: "Catches" }]} />
          <p className="c2-fsheet__meta">Clarity only uses a USGS gauge on the same water. Missing readings stay empty.</p>
          {el.length > 0 && <h2 className="c2-detail__h2" style={{ marginTop: 14 }}>Measured catches</h2>}
          {el.slice(0, el.length > 8 ? 6 : 8).map((e) => (
            <button key={e.id} className="c2-trips__catch" onClick={() => ctx.openCatch(e)}>
              <span className="c2-trips__cthumb">{photoOf(e) ? <img src={photoOf(e)!} alt="" loading="lazy" /> : null}</span>
              <span className="c2-trips__text"><strong>{shortDate(e)}{Number(e.weight) > 0 ? ` · ${lbOz(Number(e.weight))}` : ""}</strong><span>{e.lakeName}</span></span>
              <span className="c2-trips__fish" style={{ color: "var(--lib-accent)" }}>{Math.round(Number(e.waterTemp))}°F</span>
              <Chevron size={18} color="var(--muted)" />
            </button>
          ))}
          {excluded > 0 && (
            <button className="c2-fsheet__row" onClick={() => ctx.openJournal({ label: "No water reading", ids: base.filter((e) => e.waterTemp == null).map((e) => e.id) })}>
              <span className="c2-fsheet__rowtext"><strong>Without a reading</strong></span><span className="c2-fsheet__value">{excluded} catches</span><Chevron size={18} color="var(--muted)" />
            </button>
          )}
          {el.length < 10 && <p className="c2-fsheet__meta">More measured catches are needed to show a pattern.</p>}
        </>
      )}
      {dim === "weight" && (
        <div className="c2-lib__chips" style={{ marginTop: 10 }}>
          {selected && <button className="c2-lib__chip is-on" onClick={() => setSel(null)}>{selected.label} <Close size={13} /></button>}
          <button className={`c2-lib__chip${wLure ? " is-on" : ""}`} onClick={() => setPick("lure")}>{wLure ? lureDisplayName(wLure) : "All lures"}</button>
          <button className={`c2-lib__chip${wTech ? " is-on" : ""}`} onClick={() => setPick("tech")}>{wTech ?? "All techniques"}</button>
        </div>
      )}
      {t && !selected && (
        <Strip items={[{ value: String(t.fish), label: "Fish" }, { value: t.weighed ? lbOzTotal(t.totalLb) : "–", label: "Total" }, { value: t.avgLb != null ? lbOz(t.avgLb) : "–", label: "Average" }]} />
      )}

      {dim === "weight" && selected ? (
        <div style={{ marginTop: 14 }}>
          <h3 className="c2-ins__headline" style={{ fontSize: "var(--fs-title2)" }}>{selected.count} of {el.length} weighed fish</h3>
          <p className="c2-detail__p">{excluded ? `${excluded} ${excluded === 1 ? "catch has" : "catches have"} no weight. ` : ""}Tap the range again to return to all weighed fish.</p>
        </div>
      ) : dim === "water" && el.length < 10 ? null : rows.length === 0 || el.length === 0 ? (
        <p className="c2-detail__p">{dim === "water" ? "None of these catches has a measured water temperature yet. Readings come from USGS gauges on the same water, so many lakes never have one." : "Nothing recorded for these catches yet."}</p>
      ) : (
        <ShareBars lures={dim === "lure"} selected={sel} onSelect={(k) => setSel(k)}
          rows={shown.map((r) => ({ key: r.key, label: r.label, count: r.count, share: dim === "weight" ? undefined : r.share, lure: dim === "lure" ? r.key : null }))} />
      )}
      {dim === "weight" && selected && (
        <ShareBars selected={sel} onSelect={(k) => setSel(k)} rows={rows.map((r) => ({ key: r.key, label: r.label, count: r.count }))} />
      )}
      {long && <button className="c2-ins__expand" onClick={() => setExpand(!expand)}>{expand ? "Show fewer" : `See all ${rows.length} ${dim === "lure" ? "lures" : "colors"}`}</button>}

      {selected && dim !== "weight" && (
        <div className="c2-detail__plan">
          <div className="c2-detail__planlabel">{selected.label} · {selected.count} fish · {selGroup?.outings ?? countOutings(selected.catches, unit)} {unitWord(unit, selGroup?.outings ?? 0)}</div>
          <p>{pct(selected.share)} of {el.length}.{!selOk ? " Too few fish across too few outings to call it a pattern yet." : ""}</p>
          {topLure && (
            <div className="c2-detail__lurerow" style={{ marginTop: 8 }}>
              <span className="c2-detail__lurethumb"><LureImage id={topLure.key} size="small" /></span>
              <span className="c2-detail__lurerowtext"><strong>{topLure.label}</strong><span>Most logged lure here · {topLure.count} of {selected.count}</span></span>
            </div>
          )}
        </div>
      )}
      {selected && selOk ? <OneDayCheck ctx={ctx} group={selected.catches} /> : ctx.excluded && <OneDayCheck ctx={ctx} group={[]} />}
      {caveat && rows.length > 0 && <p className="c2-ins__caveat">{caveat}</p>}
      {CONDITIONS.includes(dim) && (
        <button className="c2-btn c2-ins__secondary c2-ins__match" onClick={() => ctx.push({ kind: "match" })}><SlidersIcon /> Match conditions</button>
      )}
      {!ready.ok && scoped.length > 0 && (
        <div className="c2-detail__plan"><div className="c2-detail__planlabel">Building a pattern</div>
          <p>These are counts, not patterns yet. Patterns need at least 10 catches across 3 {unitWord(unit, 3)} in this view.</p></div>
      )}

      <CatchWall catches={wall} onOpen={ctx.openCatch}
        onJournal={() => ctx.openJournal(selected ? { label: selected.label, ids: wall.map((e) => e.id) } : null)} />

      {changing && (
        <div className="c2-sheet-backdrop" role="dialog" aria-label="Choose a pattern" onClick={() => setChanging(false)}>
          <div className="c2-sheet c2-lib__sheet" onClick={(e) => e.stopPropagation()}>
            <div className="c2-lib__sheethandle" aria-hidden />
            <h2 className="c2-lib__sheettitle">Explore your catches</h2>
            <Chooser dim={dim} onPick={(d) => { setDim(d); setSel(null); setExpand(false); setChanging(false); }} onMatch={() => { setChanging(false); ctx.push({ kind: "match" }); }} />
          </div>
        </div>
      )}
      {pick && (
        <div className="c2-sheet-backdrop" role="dialog" aria-label={pick === "lure" ? "Lure" : "Technique"} onClick={() => setPick(null)}>
          <div className="c2-sheet c2-ins__picker" onClick={(e) => e.stopPropagation()}>
            <div className="c2-lib__sheethandle" aria-hidden />
            <h2 className="c2-lib__sheettitle">{pick === "lure" ? "Lure" : "Technique"}</h2>
            {(pick === "lure"
              ? [{ id: null as string | null, label: "All lures" }, ...lureOpts.map((g) => ({ id: g.key as string | null, label: `${g.label} · ${g.count}` }))]
              : [{ id: null as string | null, label: "All techniques" }, ...TECHNIQUES.map((x) => ({ id: x as string | null, label: x }))]
            ).map((o) => {
              const on = (pick === "lure" ? wLure : wTech) === o.id;
              return (
                <button key={String(o.id)} className={`c2-ins__pick${on ? " is-on" : ""}`} onClick={() => { (pick === "lure" ? setWLure : setWTech)(o.id); setSel(null); setPick(null); }}>
                  <span>{o.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
