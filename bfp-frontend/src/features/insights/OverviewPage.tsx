// src/features/insights/OverviewPage.tsx
//
// Insights · Overview (Jan 1 2027, ChatGPT boards O1–O5): how your fishing is going. Your numbers lead,
// then the latest catches, records, where they came from, Journey and trips. Patterns live in Patterns.
// Free: everything here except top lures and the catch rate.

import { MediaBadge } from "@/features/highlights/CatchMedia";
import { LureImage } from "@/features/lures/LureImage";
import contoursUrl from "@/assets/lake-contours.svg";
import { Award, Calendar, Chevron, Clock, FishIcon, Gauge, ImageOff, Ruler, Trophy, Waves } from "@/design/icons";
import { amount, inches, sizeText, useBagRules } from "@/lib/bag";
import { lbOz, lbOzTotal } from "@/lib/weight";
import { lakeStats, top, totals, unitWord, type TripSummary } from "@/lib/insights/engine";
import { daysOf, goalOf, recordRows } from "@/lib/insights/overview";
import type { Ctx } from "./ctx";
import { SectionHead, photoOf, shortDate } from "./parts";

const plural = (n: number, one: string) => (n === 1 ? one : `${one}s`);

export function OverviewPage({ ctx, trips, journey, onTripHistory }: {
  ctx: Ctx;
  trips: { trips: number; hours: number; rate: number | null };
  journey: { title: string; detail: string };
  onTripHistory: () => void;
}) {
  const { scoped, lake, range, isPro } = ctx;
  const rules = useBagRules();
  const t = totals(scoped);
  const days = daysOf(scoped);
  const goal = goalOf(ctx.entries, lake, range);
  const lakes = lakeStats(scoped);
  const records = recordRows(scoped, rules);
  const latest = [...scoped].sort((a, b) => b.caughtAt.localeCompare(a.caughtAt)).slice(0, 3);
  const lure = lake && isPro ? top(scoped, "lure") : null;
  const where = lake ? `At ${ctx.lakeName}` : range !== "all" ? ctx.rangeLabel
    : t.fish <= 3 ? (t.fish === 1 ? "Your first catch" : `First ${t.fish} catches`) : t.lakes > 1 ? "Across all lakes" : lakes[0]?.name ? `At ${lakes[0].name}` : "All your catches";
  const weight = t.weighed ? lbOzTotal(t.totalLb) : "–";

  return (
    <>
      <SectionHead title="Your numbers" link="Details" onLink={() => ctx.push({ kind: "numbers" })} />
      <div className="c2-ov__card c2-ov__numbers">
        <img className="c2-ov__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-ov__two">
          <div><span className="c2-ov__big"><strong>{t.fish}</strong> fish</span><span>{where}</span></div>
          <div><span className={`c2-ov__big${weight.length > 7 ? " is-long" : ""}`}><strong>{weight}</strong></span><span>{t.weighed ? `${t.weighed} weighed` : "No weights yet"}</span></div>
        </div>
        <div className="c2-ov__three">
          <span><strong>{t.lakes}</strong> {plural(t.lakes, "lake")}</span>
          <span><strong>{days}</strong> {plural(days, "day")}</span>
          <span><strong>{t.lures}</strong> {plural(t.lures, "lure")}</span>
        </div>
        {goal && (
          <button className="c2-ov__goal" onClick={() => ctx.push({ kind: "journey" })}>
            <span className="c2-ov__track"><i style={{ width: `${(goal.have / goal.goal) * 100}%` }} /></span>
            <span>{goal.goal - goal.have} more to reach {goal.goal} fish</span>
          </button>
        )}
      </div>

      <SectionHead title="Latest catches" link="Journal" onLink={() => ctx.openJournal(null)} />
      <div className="c2-ov__latest">
        {latest.map((e) => (
          <button key={e.id} className={`c2-ov__tile${photoOf(e) ? "" : " is-plain"}`} onClick={() => ctx.openCatch(e)} aria-label={`${shortDate(e)} catch`}>
            <MediaBadge videos={e.videoCount} />
            {photoOf(e) ? <img src={photoOf(e)!} alt="" loading="lazy" /> : <ImageOff size={26} />}
            <span><span>{shortDate(e)}</span><strong>{sizeText(e) ?? "No size"}</strong></span>
          </button>
        ))}
      </div>

      {records.length > 0 && (
        <>
          <SectionHead title="Records" link="See all" onLink={() => ctx.push({ kind: "records" })} />
          <div className={`c2-ov__card c2-ov__rows${records.some((r) => r.kind === "species" && photoOf(r.catch)) ? " has-photo" : ""}`}>
            {records.map((r) => {
              const [key, icon, label, value, open] =
                r.kind === "species" ? [r.label, photoOf(r.catch) ? <img src={photoOf(r.catch)!} alt="" /> : <Trophy />, r.label, lbOz(r.lb), () => ctx.openCatch(r.catch)] as const
                : r.kind === "longest" ? ["longest", <Ruler size={22} color="currentColor" />, "Longest", inches(r.inches), () => ctx.openCatch(r.catch)] as const
                : r.kind === "day" ? ["day", <Calendar />, "Best day", lbOz(r.day.totalLb), () => ctx.push({ kind: "bestday" })] as const
                : ["bag", <FishIcon size={22} />, "Best bag", amount(r.bag.total, r.by), () => ctx.openJournal({ label: "Best bag", ids: r.bag.fish.map((f) => f.id) })] as const;
              return (
                <button key={key} className="c2-ov__row" onClick={open}>
                  <span className={`c2-ov__icon${r.kind === "species" && photoOf(r.catch) ? " is-photo" : ""}`}>{icon}</span>
                  <strong>{label}</strong><span className="c2-ov__value">{value}</span><Chevron size={18} color="var(--muted)" />
                </button>
              );
            })}
          </div>
        </>
      )}

      {!lake && lakes.length > 0 && (
        <>
          <SectionHead title="Lakes" link={lakes.length > 2 ? `All ${lakes.length}` : undefined} onLink={() => ctx.push({ kind: "lakes" })} />
          {lakes.slice(0, 2).map((l) => (
            <button key={l.key} className="c2-ov__card c2-ov__row c2-ov__lake" onClick={() => ctx.push({ kind: "lake", key: l.key, prevLake: lake })}>
              <span className="c2-ov__icon"><Waves /></span>
              <span className="c2-ov__name"><strong>{l.name}</strong>
                <span>{isPro && l.topLure ? `${l.topLure.label} · ${l.topLure.count} fish` : `${l.outings} ${unitWord(ctx.unit, l.outings)}`}</span></span>
              <span className="c2-ov__value">{l.count} fish</span><Chevron size={18} color="var(--muted)" />
            </button>
          ))}
        </>
      )}
      {lure && (
        <>
          <SectionHead title="Most logged lure" link="Patterns" onLink={() => ctx.openPatterns("lure")} />
          <button className="c2-ov__card c2-ov__lure" onClick={() => ctx.openPatterns("lure", lure.key)}>
            <span className="c2-ov__name"><strong>{lure.label}</strong><span>{lure.count} of {t.fish} fish</span></span>
            <span className="c2-ov__lurepic"><LureImage id={lure.key} size="small" /></span>
            <Chevron size={18} color="var(--muted)" />
          </button>
        </>
      )}

      <button className="c2-ov__card c2-ov__row c2-ov__journey" onClick={() => ctx.push({ kind: "journey" })}>
        <img className="c2-ov__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <span className="c2-ov__icon"><Award /></span>
        <span className="c2-ov__name"><span className="c2-lib__eyebrow">Journey</span><strong>{journey.title}</strong><span>{journey.detail}</span></span>
        <Chevron size={18} color="var(--lib-accent)" />
      </button>

      <SectionHead title="Fish mode trips" />
      {trips.trips === 0 ? <p className="c2-ov__none">No trips recorded in Fish mode yet.</p> : (
        <div className="c2-ov__card c2-ov__rows">
          <button className="c2-ov__row" onClick={onTripHistory}>
            <span className="c2-ov__icon"><Clock /></span><strong>Trip history</strong>
            <span className="c2-ov__value">{trips.hours < 1 ? `${Math.round(trips.hours * 60)} min` : `${Math.round(trips.hours)} hr`} · {trips.trips} {plural(trips.trips, "trip")}</span><Chevron size={18} color="var(--muted)" />
          </button>
          {isPro && trips.rate != null && (
            <button className="c2-ov__row" onClick={() => ctx.push({ kind: "trips" })}>
              <span className="c2-ov__icon"><Gauge size={22} /></span><strong>Catch rate</strong>
              <span className="c2-ov__value">{trips.rate.toFixed(2)} fish/hr</span><Chevron size={18} color="var(--muted)" />
            </button>
          )}
        </div>
      )}
    </>
  );
}
