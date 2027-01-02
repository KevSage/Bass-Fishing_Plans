// src/features/insights/PatternsView.tsx
//
// One Patterns topic at a time (Pro; board P4, Jan 1 2027): the most common answer, then every answer
// with its count and share. Tapping a bar selects it and filters the catch wall below; tapping again
// clears it. The front page with all ten topics is PatternsHome.
// Descriptive only: without time spent per lure or per condition these are shares of the log.

import { lbOz, lbOzTotal } from "@/lib/weight";
import { useMemo, useState } from "react";
import type { Ctx } from "./ctx";
import { CatchWall, MORE, ShareBars, Strip, pct, photoOf, shortDate } from "./parts";
import { CONDITIONS, DIM_META } from "./topics";
import { OneDayCheck } from "./SimilarDays";
import { LureImage } from "@/features/lures/LureImage";
import {
  MIN_VIEW, countOutings, eligible, groups, qualifies, readiness, shares, techniqueCounts, top, totals, unitWord, type Dim,
} from "@/lib/insights/engine";
import { techniqueOf, TECHNIQUES } from "@/data/lure-options";
import { lureDisplayName } from "@/data/lures";
import { Chevron, Close, Sliders } from "@/design/icons";
import { countText, missingText, topicAnswer } from "@/lib/insights/overview";

export function PatternsView({ ctx, dim, onBack, sel, setSel }: {
  ctx: Ctx; dim: Dim; onBack: () => void; sel: string | null; setSel: (k: string | null) => void;
}) {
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

  const unit = ctx.unit;
  const el = eligible(base, dim);
  const excluded = base.length - el.length;
  const rows = dim === "technique"
    ? techniqueCounts(base).map((t) => ({ key: t.key, label: t.label, count: t.count, share: el.length ? t.count / el.length : 0, catches: t.catches }))
    : shares(base, dim).map((g) => ({ key: g.key, label: g.label, count: g.count, share: g.share, catches: g.catches }));
  const limit = dim === "lure" ? 4 : 6;
  const long = (dim === "lure" || dim === "color") && rows.length > limit + 1;
  const shown = long && !expand ? rows.slice(0, limit) : rows;
  const others = long && !expand ? rows.slice(limit) : [];
  const selected = rows.find((r) => r.key === sel) || null;
  const selGroup = selected ? groups(base, dim, unit).find((g) => g.key === selected.key) : undefined;
  const selOk = selGroup ? qualifies(selGroup, el, unit) : false;
  const topLure = selected && dim !== "lure" && selected.catches.length ? top(selected.catches, "lure") : null;
  const wall = selected ? selected.catches : base;
  // The answer on top: the one you picked, else the most common (water needs ten readings first)
  const common = dim === "water" && el.length < MIN_VIEW ? null : topicAnswer(base, dim);
  const lead = selected ? { key: selected.key, label: selected.label, count: `${selected.count} of ${el.length}` }
    : common ? { key: common.keys[0], label: common.answer, count: countText(common) } : null;
  const t = dim === "weight" ? totals(base) : null;

  const caveat = CONDITIONS.includes(dim) ? "Share of catches you logged in these conditions, not a measure of what works best."
    : dim === "time" ? "By each catch's local time. Time fished in each window is unknown."
    : dim === "weight" ? null
    : "Share of the fish you logged. How long you fished each one is unknown, so this isn't a measure of what works best.";

  const lureOpts = groups(scoped, "lure", unit);
  return (
    <>
      <button className="c2-detail__back c2-pt__back" onClick={onBack}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />All patterns</button>
      <div className="c2-pt__topictitle"><h2>{DIM_META[dim].title}</h2><span>{base.length} fish</span></div>
      {lead && dim === "lure" && <div className="c2-pt__hero"><LureImage key={lead.key} id={lead.key} size="large" /></div>}
      {lead && <div className="c2-pt__lead"><strong>{lead.label}</strong><strong>{lead.count}</strong></div>}
      {missingText(excluded, dim) && <p className="c2-ov__none">{missingText(excluded, dim)}</p>}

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

      {dim === "weight" && selected && <p className="c2-ov__none">Tap the range again to return to all weighed fish.</p>}
      {dim === "water" && el.length < 10 ? null : rows.length === 0 || el.length === 0 ? (
        <p className="c2-detail__p">{dim === "water" ? "None of these catches has a measured water temperature yet. Readings come from USGS gauges on the same water, so many lakes never have one." : "Nothing recorded for these catches yet."}</p>
      ) : (
        <ShareBars of={el.length} selected={sel} onSelect={setSel} onMore={others.length ? () => setExpand(true) : undefined}
          rows={[...shown.map((r) => ({ key: r.key, label: r.label, count: r.count })),
            ...(others.length ? [{ key: MORE, label: `${others.length} other ${dim === "lure" ? "lures" : "colors"}`, count: others.reduce((n, r) => n + r.count, 0) }] : [])]} />
      )}
      {long && expand && <button className="c2-ins__expand" onClick={() => setExpand(false)}>Show fewer</button>}

      {dim === "water" && (
        <>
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
        <button className="c2-btn c2-ins__secondary c2-ins__match" onClick={() => ctx.push({ kind: "match" })}><Sliders size={20} /> Match conditions</button>
      )}
      {!ready.ok && scoped.length > 0 && (
        <div className="c2-detail__plan"><div className="c2-detail__planlabel">Building a pattern</div>
          <p>These are counts, not patterns yet. Patterns need at least 10 catches across 3 {unitWord(unit, 3)} in this view.</p></div>
      )}

      <CatchWall catches={wall} onOpen={ctx.openCatch}
        onJournal={() => ctx.openJournal(selected ? { label: selected.label, ids: wall.map((e) => e.id) } : null)} />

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
