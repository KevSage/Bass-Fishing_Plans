// src/features/insights/PatternsHome.tsx
//
// Patterns' front page (Jan 1 2027, ChatGPT boards P1–P3, P5, P6): what your catches have in common,
// before you tap anything. The strongest pattern and its one-day check carry the same weight; every
// topic shows its most common answer. Below the thresholds it says what's still needed.

import type { ReactNode } from "react";
import contoursUrl from "@/assets/lake-contours.svg";
import { Arrow, Bars, CalendarSearch, Chevron, Clock, Lock, Plus, Sliders, Thermometer } from "@/design/icons";
import { MIN_VIEW, MIN_VIEW_OUTINGS, countOutings, leadFinding, readiness, unitWord, type Dim } from "@/lib/insights/engine";
import { countText, emptyAnswer, topicAnswer } from "@/lib/insights/overview";
import type { Ctx } from "./ctx";
import { SectionHead } from "./parts";
import { OneDayCheck } from "./SimilarDays";
import { DIM_META, TOPIC_GROUPS } from "./topics";

const NO_VALUE: Partial<Record<Dim, string>> = { water: "no water reading", lure: "no lure logged", color: "no color logged", time: "no time" };

export function WideButton({ icon, label, onClick, soft, plain }: { icon: ReactNode; label: string; onClick: () => void; soft?: boolean; plain?: boolean }) {
  return (
    <button className={`c2-pt__wide${soft ? " is-soft" : ""}`} onClick={onClick}>{icon}<span>{label}</span>{!plain && <Chevron size={18} />}</button>
  );
}

function Panel({ icon, eyebrow, title, children }: { icon: ReactNode; eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="c2-ov__card c2-pt__panel">
      <img className="c2-ov__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
      <span className="c2-pt__panelicon">{icon}</span>
      <div className="c2-lib__eyebrow">{eyebrow}</div>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** A free account (P6): what Patterns does, without showing any paid result. */
export function PatternsPro({ ctx, onOverview }: { ctx: Ctx; onOverview: () => void }) {
  const n = ctx.scoped.length, outings = countOutings(ctx.scoped, ctx.unit);
  return (
    <>
      <Panel icon={<Lock size={30} />} eyebrow="Patterns · Pro" title="Find patterns in your log">
        <p>Compare lures, weather and timing. Check how much one trip shaped the numbers behind each pattern.</p>
        {n > 0 && <strong>{n} fish · {outings} {unitWord(ctx.unit, outings)} in your log</strong>}
      </Panel>
      <WideButton icon={<Bars size={22} />} label="Explore Pro" onClick={ctx.upgrade} />
      <WideButton soft plain icon={<Arrow size={20} style={{ transform: "rotate(180deg)" }} />} label="Back to Overview" onClick={onOverview} />
      <p className="c2-ov__none" style={{ marginTop: 16 }}>Your numbers, records and journal stay available for free.</p>
    </>
  );
}

export function PatternsHome({ ctx, onTopic, onSimilar, onFilters }: {
  ctx: Ctx; onTopic: (d: Dim, key?: string | null) => void; onSimilar: () => void; onFilters: (() => void) | null;
}) {
  const list = ctx.analysis, unit = ctx.unit;
  const ready = readiness(list);
  const finding = ready.ok ? leadFinding(list) : null;
  const out = ctx.scoped.length - list.length;
  const banner = ctx.excluded && (
    <div className="c2-pt__excluded"><strong>{ctx.excluded.label} excluded{out ? ` · ${out} fish` : ""}</strong><button onClick={ctx.restore}>Undo</button></div>
  );

  if (!ready.ok) {
    const fishLeft = ready.needCatches > 0;
    const words = unitWord(unit, 2);
    return (
      <>
        {banner}
        <Panel icon={<Bars size={30} />} eyebrow={`${ready.catches} fish · ${ready.outings} ${unitWord(unit, ready.outings)}`}
          title={fishLeft ? `${ready.needCatches} more fish to go` : `${ready.needOutings} more ${unitWord(unit, ready.needOutings)} to go`}>
          <p>Patterns need {MIN_VIEW} fish across at least {MIN_VIEW_OUTINGS} {words}.
            {!fishLeft ? ` You've already hit ${MIN_VIEW} fish.` : ready.needOutings === 0 ? ` You've already hit ${MIN_VIEW_OUTINGS} ${words}.` : ""}</p>
          <span className="c2-ov__track"><i style={{ width: `${Math.min(1, fishLeft ? ready.catches / MIN_VIEW : ready.outings / MIN_VIEW_OUTINGS) * 100}%` }} /></span>
          <div className="c2-row-between c2-pt__need">
            <strong className={fishLeft ? "" : "is-done"}>{Math.min(ready.catches, MIN_VIEW)} of {MIN_VIEW} fish</strong>
            <strong className={ready.needOutings ? "" : "is-done"}>{Math.min(ready.outings, MIN_VIEW_OUTINGS)} of {MIN_VIEW_OUTINGS} {words}</strong>
          </div>
        </Panel>
        <WideButton icon={<Plus size={20} />} label="Log a catch" onClick={ctx.logCatch} />
        {onFilters && <WideButton soft icon={<Sliders size={22} />} label="Change filters" onClick={onFilters} />}
      </>
    );
  }

  const without = finding ? finding.total - finding.eligibleCount : 0;
  return (
    <>
      {banner}
      <div className="c2-lib__eyebrow c2-pt__count">{list.length} fish · {ready.outings} {unitWord(unit, ready.outings)}</div>
      <div className="c2-ov__card c2-pt__fact">
        <div className="c2-pt__facthead">{finding?.dim === "water" ? <Thermometer /> : finding?.dim === "time" ? <Clock /> : <Bars size={22} />}Strongest pattern</div>
        {finding ? (
          <>
            <strong>{finding.headline}</strong>
            <p>{finding.support}{without > 0 && NO_VALUE[finding.dim] ? ` ${without} fish had ${NO_VALUE[finding.dim]}.` : ""}</p>
            <div className="c2-pt__acts is-end"><button onClick={() => onTopic(finding.dim, finding.group.key)}>See breakdown <Chevron size={15} /></button></div>
          </>
        ) : (
          <><strong>No single pattern yet.</strong><p>Nothing covers at least 5 fish across 3 {unitWord(unit, 3)}. Your most common answers are below.</p></>
        )}
      </div>
      {finding && <OneDayCheck ctx={ctx} group={finding.group.catches} banner />}

      <WideButton icon={<Sliders size={22} />} label="Match conditions" onClick={() => ctx.push({ kind: "match" })} />
      <WideButton soft icon={<CalendarSearch />} label="Find similar days" onClick={onSimilar} />

      <SectionHead title="Explore your catches" />
      <p className="c2-ov__none">Most common answers among logged fish</p>
      {TOPIC_GROUPS.map((g) => (
        <div key={g.title}>
          <div className="c2-lib__eyebrow">{g.title}</div>
          <div className="c2-pt__topics">
            {g.dims.map((d) => {
              const a = topicAnswer(list, d);
              return (
                <button key={d} className="c2-ov__card c2-pt__topic" onClick={() => onTopic(d)}>
                  <span className="c2-pt__topichead">{DIM_META[d].chip}<Chevron size={16} color="var(--muted)" /></span>
                  <strong className={a ? "" : "is-none"}>{a ? a.answer.split(" & ").map((x, i) => <span key={x}>{i ? "& " : ""}<span className={x.includes("–") ? "is-range" : undefined}>{x}</span> </span>) : emptyAnswer(d)}</strong>
                  {a && <span className="c2-pt__topicn">{countText(a)}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}
