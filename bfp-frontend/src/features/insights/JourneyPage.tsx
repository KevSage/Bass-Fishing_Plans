// src/features/insights/JourneyPage.tsx
//
// Your journey (free; Dec 31 2026, ChatGPT boards 19–24, 27). Story: the latest personal best, the
// next milestone in reach, and every first and record from the angler's own log. Seasons: chapters
// with the current one live. Range: technique ranks as five steps (1, 10, 50, 100, 500 fish), with
// what the next rank needs. No XP or levels; no locked badge grid.

import { lbOz } from "@/lib/weight";
import { inches, lengthOf } from "@/lib/bag";
import { useMemo, useState } from "react";
import type { Ctx } from "./ctx";
import { SubHead, longDate, lureId, photoOf, shortDate, timeOf } from "./parts";
import { LureImage } from "@/features/lures/LureImage";
import { lureDisplayName } from "@/data/lures";
import { chapters, nextMilestone, ranks, storyIn, type Milestone, type StoryEntry } from "@/lib/insights/journey";
import { SPECIES, speciesOf, totals, weightOf } from "@/lib/insights/engine";
import { Chevron, Pin, Plus, Star } from "@/design/icons";

type Tab = "story" | "seasons" | "range";

const KindIcon = ({ m }: { m: Milestone }) => {
  if (m.kind === "lake") return <Pin size={22} />;
  if (m.kind === "badge") {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M8 4h8v5a4 4 0 01-8 0V4zM8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 13v4M8.5 20h7M10 17h4" />
      </svg>
    );
  }
  return <Star size={22} />;
};

function StoryRow({ s, onOpen }: { s: StoryEntry; onOpen: () => void }) {
  const m = s.milestones[0];
  const p = photoOf(s.catch);
  return (
    <button className="c2-ins__story" onClick={onOpen}>
      <span className="c2-ins__storydot" aria-hidden />
      <span className={`c2-ins__storythumb${p ? "" : ` is-${m.tier ?? m.kind}`}`}>{p ? <img src={p} alt="" loading="lazy" /> : <KindIcon m={m} />}</span>
      <span className="c2-ins__storytext">
        <strong>{m.title}</strong>
        <span>{m.detail ? `${m.detail} · ` : ""}{longDate(s.catch)}</span>
        {s.milestones.length > 1 && <span className="c2-ins__storyalso">Also: {s.milestones.slice(1).map((x) => x.title).join(", ")}</span>}
      </span>
      <Chevron size={18} color="var(--muted)" />
    </button>
  );
}

export function JourneyPage({ ctx }: { ctx: Ctx }) {
  const [tab, setTab] = useState<Tab>("story");
  const [pbOpen, setPbOpen] = useState(false);
  const [chapterKey, setChapterKey] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const entries = useMemo(() => storyIn(ctx.entries, ctx.lake, ctx.range), [ctx.entries, ctx.lake, ctx.range]);
  const next = useMemo(() => nextMilestone(ctx.entries), [ctx.entries]);
  const hero = entries.find((s) => s.milestones.some((m) => m.kind === "pb")) ?? entries[0] ?? null;
  const heroIsPb = !!hero?.milestones.some((m) => m.kind === "pb");
  const t = totals(ctx.scoped);

  // ---------------------------------------------------------------- PB detail (board 20)
  if (pbOpen && hero) {
    const c = hero.catch;
    const sp = SPECIES.find((s) => s.key === speciesOf(c.species));
    return (
      <>
        <SubHead back="Your journey" onBack={() => setPbOpen(false)} kicker={`${sp?.label ?? ""} bass`} title={heroIsPb ? "Personal best" : hero.milestones[0].title} />
        <button className={`c2-ins__pb${photoOf(c) ? "" : " is-plain"}`} onClick={() => ctx.openCatch(c)}>
          {photoOf(c) && <img src={photoOf(c)!} alt="" />}
          <span className="c2-ins__pbtext">
            <span className="c2-lib__eyebrow">{sp?.label ?? "Bass"} bass</span>
            {(weightOf(c) != null || lengthOf(c) != null) && <strong>{weightOf(c) != null ? lbOz(weightOf(c)!) : inches(lengthOf(c)!)}</strong>}
            <span>{longDate(c)}{timeOf(c) ? ` · ${timeOf(c)}` : ""}</span>
            <span className="c2-ins__pblake">{c.lakeName}</span>
          </span>
        </button>
        {c.lure && (
          <button className="c2-detail__lurerow c2-ins__lurelink" onClick={() => ctx.openLure(lureId(c.lure))}>
            <span className="c2-detail__lurethumb"><LureImage id={lureId(c.lure)} finish={c.color} size="small" /></span>
            <span className="c2-detail__lurerowtext"><strong>{lureDisplayName(c.lure)}</strong><span>View lure</span></span>
            <Chevron size={18} color="var(--muted)" />
          </button>
        )}
        {heroIsPb && <p className="c2-detail__p">Your heaviest logged {sp?.label.toLowerCase() ?? "bass"} at the time, across {ctx.entries.filter((e) => e.caughtAt <= c.caughtAt).length} catches.</p>}
        <button className="c2-btn c2-ins__primary" onClick={() => ctx.openCatch(c)}>Open original catch</button>
        <button className="c2-btn c2-ins__secondary" onClick={() => { setPbOpen(false); ctx.push({ kind: "records" }); }}>See species records</button>
      </>
    );
  }

  const head = <SubHead back="Insights" onBack={ctx.back} kicker="Angler story" title="Your journey" scope={ctx.entries.length ? ctx.scopeBar : undefined} />;

  // ---------------------------------------------------------------- early state (board 27)
  if (ctx.entries.length === 0) {
    return (
      <>
        {head}
        <div className="c2-ins__first">
          <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="var(--lib-accent)" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M3 9c3-2 6 2 9 0s6 2 9 0M3 15c3-2 6 2 9 0s6 2 9 0" /></svg>
          <h2>Start with one fish</h2>
          <p>Log a bass to mark your first catch. Add a weight to start your personal record.</p>
          <button className="c2-btn c2-ins__primary" onClick={ctx.logCatch}><Plus size={18} /> Log a catch</button>
        </div>
        <div className="c2-detail__plan"><div className="c2-detail__planlabel">Your first milestone</div><p>First Cast unlocks when you save your first catch. A photo is optional.</p></div>
      </>
    );
  }

  const tabs = (
    <div className="c2-seg c2-ins__seg" role="tablist" aria-label="Journey">
      {(["story", "seasons", "range"] as Tab[]).map((x) => (
        <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? "is-on" : ""} onClick={() => { setTab(x); window.scrollTo(0, 0); }}>
          {x.charAt(0).toUpperCase() + x.slice(1)}
        </button>
      ))}
    </div>
  );

  // ---------------------------------------------------------------- story
  if (tab === "story") {
    const list = more ? entries : entries.slice(0, 8);
    return (
      <>
        {head}{tabs}
        {hero ? (
          <>
            <button className={`c2-ins__pb${photoOf(hero.catch) ? "" : " is-plain"}`} onClick={() => setPbOpen(true)}>
              {photoOf(hero.catch) && <img src={photoOf(hero.catch)!} alt="" />}
              <span className="c2-ins__pbtext">
                <span className="c2-lib__eyebrow">{SPECIES.find((s) => s.key === speciesOf(hero.catch.species))?.label ?? "Bass"} bass</span>
                {(weightOf(hero.catch) != null || lengthOf(hero.catch) != null) && <strong>{weightOf(hero.catch) != null ? lbOz(weightOf(hero.catch)!) : inches(lengthOf(hero.catch)!)}</strong>}
                <span>{longDate(hero.catch)}{timeOf(hero.catch) ? ` · ${timeOf(hero.catch)}` : ""}</span>
                <span className="c2-ins__pblake">{hero.catch.lakeName}</span>
              </span>
            </button>
            <h2 className="c2-detail__h2" style={{ marginTop: 14 }}>{heroIsPb ? "A new personal best" : hero.milestones[0].title}</h2>
            <p className="c2-detail__p">
              {hero.catch.lure ? `You landed this bass on ${/^[aeiou]/i.test(lureDisplayName(hero.catch.lure)) ? "an" : "a"} ${lureDisplayName(hero.catch.lure).toLowerCase()} at ${hero.catch.lakeName}.` : `At ${hero.catch.lakeName}.`}
            </p>
          </>
        ) : <p className="c2-detail__p" style={{ marginTop: 14 }}>No milestones in this view. Try All lakes or All dates.</p>}
        {next && (
          <div className="c2-detail__plan"><div className="c2-detail__planlabel">Next milestone</div><p><strong>{next.title}.</strong> {next.detail}</p></div>
        )}
        {entries.length > 0 && (
          <>
            <h2 className="c2-detail__h2" style={{ marginTop: 20 }}>Your story</h2>
            <div className="c2-ins__timeline">{list.map((s) => <StoryRow key={s.catch.id} s={s} onOpen={() => ctx.openCatch(s.catch)} />)}</div>
            {entries.length > 8 && <button className="c2-ins__expand" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${entries.length}`}</button>}
          </>
        )}
      </>
    );
  }

  // ---------------------------------------------------------------- seasons
  if (tab === "seasons") {
    const chs = chapters(ctx.scoped);
    const ch = chs.find((c) => c.key === chapterKey) ?? chs.find((c) => c.catches.length > 0) ?? chs[0];
    return (
      <>
        {head}{tabs}
        <div className="c2-ins__dimhead" style={{ marginTop: 16 }}>
          <div><div className="c2-lib__eyebrow">{ch.label}</div><h2>{ch.name}</h2></div>
          {ch.live && <span className="c2-ins__live">Live</span>}
        </div>
        <div className="c2-ins__bignum"><strong>{ch.catches.length}</strong><span>{ch.catches.length === 1 ? "catch" : "catches"}</span></div>
        {ch.catches.length === 0 ? <p className="c2-detail__p">No catches yet this season.</p> : (
          <>
            {ch.topLures[0] && (
              <div className="c2-ins__seasonlure">
                <LureImage id={ch.topLures[0].key} />
                <strong>{ch.topLures.map((l) => l.label).join(" · ")}</strong>
                <span>Most logged lure{ch.topLures.length > 1 ? "s (tied)" : ""} this season · {ch.topLures[0].count} {ch.topLures[0].count === 1 ? "fish" : "fish"}</span>
              </div>
            )}
            {ch.topLake && <div className="c2-ins__seasonfact"><strong>{ch.topLake.name}</strong><span>Most logged lake this season · {ch.topLake.count} fish{ch.lakes.length > 1 ? ` · ${ch.lakes.length} lakes` : ""}</span></div>}
            {ch.heaviest && (
              <button className="c2-ins__seasonfact is-link" onClick={() => ctx.openCatch(ch.heaviest!)}>
                <strong>{lbOz(weightOf(ch.heaviest)!)} · {shortDate(ch.heaviest)}</strong><span>Heaviest weighed fish this season</span>
              </button>
            )}
            <button className="c2-btn c2-ins__secondary" onClick={() => ctx.openJournal({ label: ch.label, ids: ch.catches.map((e) => e.id) })}>View {ch.catches.length} {ch.catches.length === 1 ? "catch" : "catches"}</button>
          </>
        )}
        {chs.length > 1 && (
          <>
            <h2 className="c2-detail__h2" style={{ marginTop: 22 }}>{ch === chs[0] ? "Earlier seasons" : "Other seasons"}</h2>
            <div className="c2-acct-group">
              {chs.filter((c) => c.key !== ch.key).map((c) => (
                <button key={c.key} className="c2-acct-row" onClick={() => { setChapterKey(c.key); window.scrollTo(0, 0); }}>
                  <span className="c2-acct-row__label c2-acct-row__label--stack"><span>{c.label}{c.live ? " · live" : ""}</span><small>{c.name}</small></span>
                  <span className="c2-acct-row__value">{c.catches.length} fish{c.heaviest ? ` · ${lbOz(weightOf(c.heaviest)!)}` : ""}</span>
                  <Chevron size={18} color="var(--muted)" />
                </button>
              ))}
            </div>
          </>
        )}
      </>
    );
  }

  // ---------------------------------------------------------------- range
  const rs = ranks(ctx.scoped);
  const used = rs.filter((r) => r.count > 0).length;
  return (
    <>
      {head}{tabs}
      <div className="c2-ins__dimhead" style={{ marginTop: 16 }}>
        <h2>{used} of 5 techniques</h2>
        <span className="c2-ins__live is-plain">{ctx.scoped.length} fish</span>
      </div>
      {(ctx.lake || ctx.range !== "all") && <p className="c2-ins__meta">Counting {ctx.lakeName}, {ctx.rangeLabel.toLowerCase()}.</p>}
      <div className="c2-ins__ranks">
        {rs.map((r) => (
          <div key={r.technique} className="c2-ins__rank">
            <div className="c2-row-between"><strong>{r.technique}</strong><span className="c2-ins__rankn">{r.count} fish</span></div>
            <div className="c2-ins__steps" aria-label={`${r.lit} of 5 steps`}>{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < r.lit ? "is-on" : ""} />)}</div>
            <div className="c2-row-between c2-ins__meta"><span>{r.rank ?? "No catches"}</span><span>{r.next ?? "Top rank"}</span></div>
          </div>
        ))}
      </div>
      <button className="c2-ins__lakesline" onClick={() => ctx.push({ kind: "lakes" })}>
        <strong>{t.lakes} {t.lakes === 1 ? "lake" : "lakes"} explored</strong><span>View lakes <Chevron size={15} /></span>
      </button>
    </>
  );
}
