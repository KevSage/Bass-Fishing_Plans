// src/features/insights/StatsPages.tsx
//
// Your numbers, Lakes, one lake, Records and Best day (Dec 31 2026, ChatGPT stats boards 05–09).
// History is free; a lake's lure shares are analysis (Pro). Every page ends with its catch wall.

import { lbOz, lbOzTotal, weightParts } from "@/lib/weight";
import { Fragment, useMemo, useState } from "react";
import type { Ctx } from "./ctx";
import {
  CatchWall, LakeMap, ProNote, Row, SectionHead, ShareBars, Strip, SubHead,
  dateOf, longDate, lureId, photoOf, timeOf,
} from "./parts";
import { LureImage } from "@/features/lures/LureImage";
import { lureDisplayName } from "@/data/lures";
import { bestDay, lakeStats, shares, speciesRecords, totals, unitWord, weightOf } from "@/lib/insights/engine";
import { daysOf } from "@/lib/insights/overview";
import { amount, bestBag, inches, lengthOf, longestRecords, useBagRules } from "@/lib/bag";
import { Chevron, Star } from "@/design/icons";

const BarsIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M5 20V11M10 20V5M15 20v-8M20 20v-5" /></svg>
);
const Wave = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M3 9c3-2 6 2 9 0s6 2 9 0M3 15c3-2 6 2 9 0s6 2 9 0" /></svg>
);

export function NumbersPage({ ctx }: { ctx: Ctx }) {
  const t = totals(ctx.scoped);
  return (
    <>
      <SubHead back="Insights" onBack={ctx.back} kicker="Your fishing log" title="Your numbers" scope={ctx.scopeBar} />
      <div className="c2-ins__bignum"><strong>{t.fish}</strong><span>{t.fish === 1 ? "catch" : "catches"}</span></div>
      <p className="c2-ins__bigline">{t.weighed ? `${lbOz(t.totalLb)} across ${t.weighed} weighed ${t.weighed === 1 ? "fish" : "fish"}.` : "No weights logged yet."}</p>
      <Strip items={[
        { value: String(t.lakes), label: t.lakes === 1 ? "Lake" : "Lakes" },
        { value: String(daysOf(ctx.scoped)), label: daysOf(ctx.scoped) === 1 ? "Day" : "Days" },
        { value: String(t.lures), label: t.lures === 1 ? "Lure" : "Lures" },
        { value: t.avgLb != null ? lbOz(t.avgLb) : "–", label: "Average" },
      ]} />
      <div className="c2-acct-group">
        <Row icon={<BarsIcon />} label="Weight distribution" value={ctx.isPro ? `${t.weighed} weighed` : "Pro"} onClick={() => ctx.openPatterns("weight")} />
      </div>
      <CatchWall catches={ctx.scoped} onOpen={ctx.openCatch} onJournal={() => ctx.openJournal(null)} />
    </>
  );
}

export function LakesPage({ ctx }: { ctx: Ctx }) {
  const lakes = lakeStats(ctx.scoped);
  return (
    <>
      <SubHead back="Overview" onBack={ctx.back} kicker="Your fishing log" title="Lakes" />
      <p className="c2-ins__meta" style={{ marginTop: 10 }}>{lakes.length} {lakes.length === 1 ? "lake" : "lakes"} · ranked by catches · {ctx.rangeLabel.toLowerCase()}</p>
      <div className="c2-ins__lakes">
        {lakes.map((l) => (
          <button key={l.key} className="c2-ins__lakerow" onClick={() => ctx.push({ kind: "lake", key: l.key, prevLake: ctx.lake })}>
            <span className="c2-ins__lakethumb">{ctx.isPro && l.topLure ? <LureImage id={l.topLure.key} size="small" /> : <Wave />}</span>
            <span className="c2-ins__laketext"><strong>{l.name}</strong><span>{ctx.isPro && l.topLure ? l.topLure.label : `${l.outings} ${unitWord(ctx.unit, l.outings)}`}</span></span>
            <span className="c2-ins__lakecount">{l.count}</span>
            <Chevron size={18} color="var(--muted)" />
          </button>
        ))}
      </div>
    </>
  );
}

/** One lake: map, numbers, most logged lures (Pro), its catches. Opened from a ranked lake. */
export function LakePage({ ctx }: { ctx: Ctx }) {
  const t = totals(ctx.scoped);
  const lures = shares(ctx.scoped, "lure").slice(0, 3);
  const [sel, setSel] = useState<string | null>(null);
  const wall = sel ? ctx.scoped.filter((e) => lureId(e.lure) === sel) : ctx.scoped;
  return (
    <>
      <SubHead back="Back" onBack={ctx.back} kicker="Your fishing log" title="Lakes" scope={ctx.scopeBar} />
      <LakeMap name={ctx.lakeName} catches={ctx.scoped} />
      <Strip items={[
        { value: String(t.fish), label: "Fish" },
        { value: String(t.outings), label: t.unit === "trip" ? "Trips" : "Days" },
        { value: t.weighed ? lbOzTotal(t.totalLb) : "–", label: "Total" },
      ]} />
      {ctx.isPro ? (lures.length > 0 && (
        <>
          <div className="c2-lib__eyebrow">Most logged lures</div>
          <ShareBars lures selected={sel} onSelect={setSel}
            rows={lures.map((g) => ({ key: g.key, label: g.label, count: g.count, share: g.share, lure: g.key }))} />
        </>
      )) : <ProNote title="Lures here are Pro" body="See which lures you logged the most fish on at this lake, with counts and shares." onUpgrade={ctx.upgrade} />}
      <CatchWall catches={wall} onOpen={ctx.openCatch} onJournal={() => ctx.openJournal(sel ? { label: lureDisplayName(sel), ids: wall.map((e) => e.id) } : null)} />
    </>
  );
}

export function RecordsPage({ ctx }: { ctx: Ctx }) {
  const recs = speciesRecords(ctx.scoped);
  const allTime = useMemo(() => speciesRecords(ctx.entries), [ctx.entries]);
  const day = bestDay(ctx.scoped);
  const rules = useBagRules();      // the ones you set in Fish mode
  const long = useMemo(() => longestRecords(ctx.scoped), [ctx.scoped]);
  const bags = useMemo(() => (["weight", "length"] as const).map((by) => ({ by, b: bestBag(ctx.scoped, { ...rules, by }) })).filter((x) => x.b), [ctx.scoped, rules]);
  const lead = recs.find((r) => r.catch) ?? null;
  const label = (s: string) => {
    const r = recs.find((x) => x.species === s)!;
    const a = allTime.find((x) => x.species === s)!;
    return r.catch && a.catch && r.catch.id !== a.catch.id ? "Best in view" : "Personal best";
  };
  return (
    <>
      <SubHead back="Insights" onBack={ctx.back} kicker="Your fishing log" title="Records" scope={ctx.scopeBar} />
      {lead?.catch && (
        <>
          <button className={`c2-ins__pb${photoOf(lead.catch) ? "" : " is-plain"}`} onClick={() => ctx.openCatch(lead.catch!)}>
            {photoOf(lead.catch) && <img src={photoOf(lead.catch)!} alt="" />}
            <span className="c2-ins__pbtext">
              <span className="c2-lib__eyebrow">{lead.label} bass · {label(lead.species)}</span>
              <strong>{lbOz(weightOf(lead.catch)!)}</strong>
              <span>{longDate(lead.catch)}{timeOf(lead.catch) ? ` · ${timeOf(lead.catch)}` : ""}</span>
              <span className="c2-ins__pblake">{lead.catch.lakeName}</span>
            </span>
          </button>
          {lead.catch.lure && (
            <button className="c2-detail__lurerow c2-ins__lurelink" onClick={() => ctx.openCatch(lead.catch!)}>
              <span className="c2-detail__lurethumb"><LureImage id={lureId(lead.catch.lure)} finish={lead.catch.color} size="small" /></span>
              <span className="c2-detail__lurerowtext"><strong>{lureDisplayName(lead.catch.lure)}</strong><span>Open catch</span></span>
              <Chevron size={18} color="var(--muted)" />
            </button>
          )}
        </>
      )}
      <div className="c2-ins__recs">
        {recs.filter((r) => r !== lead).map((r) => (
          <button key={r.species} className="c2-ins__rec" disabled={!r.catch} onClick={() => r.catch && ctx.openCatch(r.catch)}>
            <span className="c2-ins__recthumb">{r.catch && photoOf(r.catch) ? <img src={photoOf(r.catch)!} alt="" /> : <Wave />}</span>
            <span className="c2-ins__rectext">
              <strong>{r.label} bass</strong>
              <span>{r.catch ? `${label(r.species)} · ${longDate(r.catch)}` : r.caught ? `${r.caught} caught · no weights logged yet` : "No catches logged yet"}</span>
            </span>
            {r.catch && <span className="c2-ins__recw">{lbOz(weightOf(r.catch)!)}</span>}
            {r.catch && <Chevron size={18} color="var(--muted)" />}
          </button>
        ))}
      </div>
      {long.length > 0 && (
        <>
          <h2 className="c2-detail__h2" style={{ marginTop: 22 }}>Longest</h2>
          <div className="c2-ins__recs">
            {long.map((r) => (
              <button key={r.species} className="c2-ins__rec" onClick={() => ctx.openCatch(r.catch)}>
                <span className="c2-ins__recthumb">{photoOf(r.catch) ? <img src={photoOf(r.catch)!} alt="" /> : <Wave />}</span>
                <span className="c2-ins__rectext"><strong>{r.label} bass</strong><span>{longDate(r.catch)}</span></span>
                <span className="c2-ins__recw">{inches(lengthOf(r.catch)!)}</span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
          </div>
        </>
      )}
      {bags.length > 0 && (
        <>
          <div className="c2-row-between" style={{ marginTop: 22, alignItems: "baseline" }}><h2 className="c2-detail__h2" style={{ margin: 0 }}>Best bag</h2><span className="c2-ins__bagrules">Best {rules.count}{rules.minIn ? ` · ${rules.minIn} in min` : ""}</span></div>
          <p className="c2-fsheet__meta">{({ 3: "Three", 5: "Five", 7: "Seven" } as Record<number, string>)[rules.count]} fish from one day on one lake</p>
          <div className="c2-ins__recs">
            {bags.map(({ by, b }) => (
              <button key={by} className="c2-ins__rec" onClick={() => ctx.openJournal({ label: `${by === "weight" ? "Heaviest" : "Longest"} bag`, ids: b!.fish.map((f) => f.id) })}>
                <span className="c2-ins__rectext"><strong>{by === "weight" ? "Heaviest" : "Longest"}</strong>
                  <span>{[b!.lake, dateOf(b!.date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), b!.fish.length < rules.count ? `${b!.fish.length} fish` : null].filter(Boolean).join(" · ")}</span></span>
                <span className="c2-ins__recw">{amount(b!.total, by)}</span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            ))}
          </div>
        </>
      )}
      {!lead && recs.every((r) => !r.caught) && <p className="c2-detail__p">No catches in this view yet.</p>}
      {!lead && !long.length && recs.some((r) => r.caught) && <p className="c2-detail__p">Add a weight or length to a catch to start your records.</p>}
      {day && (
        <button className="c2-ins__daycard" onClick={() => ctx.push({ kind: "bestday" })}>
          <Star size={26} color="var(--lib-accent)" />
          <span><span className="c2-lib__eyebrow">Best day</span><strong>{lbOz(day.totalLb)} · {day.catches.length} fish</strong>
            <span>{dateOf(day.date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span></span>
          <Chevron size={18} color="var(--muted)" />
        </button>
      )}
    </>
  );
}

export function BestDayPage({ ctx }: { ctx: Ctx }) {
  const day = bestDay(ctx.scoped);
  const [sel, setSel] = useState<string | null>(null);
  if (!day) return <><SubHead back="Records" onBack={ctx.back} kicker="Your fishing log" title="Best day" scope={ctx.scopeBar} /><p className="c2-detail__p">No weighed fish in this view.</p></>;
  const lures = shares(day.catches, "lure");
  const wall = sel ? day.catches.filter((e) => lureId(e.lure) === sel) : day.catches;
  const picked = lures.find((l) => l.key === sel);
  return (
    <>
      <SubHead back="Records" onBack={ctx.back} kicker="Your fishing log" title="Best day" scope={ctx.scopeBar} />
      <div className="c2-lib__eyebrow" style={{ marginTop: 18 }}>{dateOf(day.date).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}{day.lakes.length ? ` · ${day.lakes.join(", ")}` : ""}</div>
      <div className="c2-ins__bignum">{weightParts(day.totalLb).map((x) => <Fragment key={x.u}><strong>{x.n}</strong><span>{x.u}</span></Fragment>)}</div>
      <Strip items={[
        { value: String(day.catches.length), label: "Fish" },
        { value: String(day.weighed), label: "Weighed" },
        { value: day.avgLb != null ? lbOz(day.avgLb) : "–", label: "Average" },
      ]} />
      <SectionHead title="Lures that day" />
      {picked ? (
        <div className="c2-ins__picked">
          <span className="c2-ins__barthumb"><LureImage id={picked.key} size="small" /></span>
          <span><strong>{picked.label}</strong><span>{picked.count} of {day.catches.length} catches</span></span>
          <button onClick={() => setSel(null)} aria-label="Clear lure">×</button>
        </div>
      ) : (
        <ShareBars lures selected={sel} onSelect={setSel} rows={lures.map((g) => ({ key: g.key, label: g.label, count: g.count, share: g.share, lure: g.key }))} />
      )}
      <CatchWall catches={wall} onOpen={ctx.openCatch}
        action={sel ? { label: "Clear filter", onClick: () => setSel(null) } : { label: "Journal", onClick: () => ctx.openJournal({ label: "Best day", ids: day.catches.map((e) => e.id) }) }} />
    </>
  );
}
