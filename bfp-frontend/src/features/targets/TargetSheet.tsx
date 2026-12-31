// src/features/targets/TargetSheet.tsx
//
// One target's Library page, opened over whatever is showing (Dec 30 2026 redesign, ChatGPT
// screens 08–09). The only place a target's full photo appears (an example, never your water);
// everywhere else uses its contour icon. From a plan it adds "In this plan" and the plan's lure.
// Then the researched facts: when it's good, depth and access, how to find it, lures that suit
// it, sources. The back row returns to where the angler was.

import { useState } from "react";
import { LURE_CATALOG } from "@/data/lures";
import { RATING_LABEL, SEASON_LABEL, TARGET_BY_ID, TARGET_GROUP, conditionNotes, type Season } from "@/data/targets";
import { LureSheet, DetailHead, useLockScroll } from "@/features/lures/LureSheet";
import { LureImage } from "@/features/lures/LureImage";
import { Chevron } from "@/design/icons";

const SEASONS: Season[] = ["winter", "prespawn", "spawn", "postspawn", "summer", "fall"];
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function TargetSheet({ targetId, onClose, onLibrary, note, backLabel, slot, planLure }: {
  targetId: string;
  onClose: () => void;
  /** The plan's own advice for this target, shown first ("In this plan"). */
  note?: string | null;
  /** Open the full Library on the Targets tab. */
  onLibrary?: () => void;
  backLabel?: string;
  /** Which part of the plan this target came from. */
  slot?: "Primary" | "Pivot";
  /** The lure the plan pairs with it. */
  planLure?: { id: string; color?: string | null; plastic?: string | null } | null;
}) {
  useLockScroll();
  const t = TARGET_BY_ID[targetId];
  const [lure, setLure] = useState<{ id: string; fromPlan: boolean } | null>(null);
  const [imgOk, setImgOk] = useState(true);
  if (!t) return null;
  const notes = conditionNotes(t);
  const lures = t.lures.filter((l) => LURE_CATALOG[l]);
  const fromPlan = note != null || slot != null;
  const back = backLabel || (fromPlan ? "Back to plan" : "Back");
  const pl = planLure && LURE_CATALOG[planLure.id] ? planLure : null;

  return (
    <div className="c2 c2-detail" role="dialog" aria-label={`${t.name} in the Targets library`}>
      <DetailHead back={back} onBack={onClose} eyebrow={TARGET_GROUP[t.id] || "Target"} title={t.name} />

      {imgOk && (
        <div className="c2-detail__hero c2-detail__hero--photo">
          <img src={t.photo.src} alt={t.photo.alt} onError={() => setImgOk(false)}
            style={{ objectPosition: `${t.photo.focus.x * 100}% ${t.photo.focus.y * 100}%` }} />
          <span className="c2-detail__example">Example photo</span>
        </div>
      )}

      <div className="c2-detail__body">
        {(note || slot) && (
          <div className="c2-detail__plan">
            <div className="c2-detail__planlabel">In this plan{slot ? ` · ${slot}` : ""}</div>
            {note && <p>{note}</p>}
          </div>
        )}

        {pl && (
          <button className="c2-detail__lurerow" onClick={() => setLure({ id: pl.id, fromPlan: true })}>
            <span className="c2-detail__lurethumb"><LureImage id={pl.id} finish={pl.color} plastic={pl.plastic} size="small" /></span>
            <span className="c2-detail__lurerowtext">
              <strong>{LURE_CATALOG[pl.id].display_name.split(" (")[0]}</strong>
              {pl.color && <span>{cap(pl.color)}</span>}
            </span>
            <Chevron size={20} color="var(--muted)" />
          </button>
        )}

        <section>
          <h2 className="c2-detail__h2">What to look for</h2>
          <p className="c2-detail__p">{t.what}</p>
        </section>
        <section>
          <h2 className="c2-detail__h2">Why bass use it</h2>
          <p className="c2-detail__p">{t.why}</p>
        </section>
        <section>
          <h2 className="c2-detail__h2">How to fish it</h2>
          {t.how.map((h) => <p key={h} className="c2-detail__p">{h}</p>)}
        </section>

        <section>
          <h2 className="c2-detail__h2">When it's good</h2>
          <div className="c2-target-seasons" role="list">
            {SEASONS.map((s) => (
              <div key={s} role="listitem" className={`c2-target-season is-${t.seasons[s]}`}
                aria-label={`${SEASON_LABEL[s]}: ${RATING_LABEL[t.seasons[s]]}`}>
                <span>{SEASON_LABEL[s]}</span><strong>{RATING_LABEL[t.seasons[s]]}</strong>
              </div>
            ))}
          </div>
          <div className="c2-target-facts" style={{ marginTop: 10 }}>
            {t.depthFt && <span className="c2-tag">{t.depthFt[0]}–{t.depthFt[1]} ft</span>}
            <span className="c2-tag">{t.bank ? "Bank or boat" : "Boat"}</span>
            {notes.map((n) => <span key={n} className="c2-tag">{n}</span>)}
          </div>
        </section>

        <section>
          <h2 className="c2-detail__h2">How to find it</h2>
          {t.find.map((h) => <p key={h} className="c2-detail__p">{h}</p>)}
        </section>

        {t.also && (
          <div className="c2-target-also">
            <img src={t.also.photo.src} alt={t.also.photo.alt} />
            <div><strong>{t.also.name}</strong><p className="c2-caption" style={{ margin: "2px 0 0", lineHeight: 1.3 }}>{t.also.what}</p></div>
          </div>
        )}

        {lures.length > 0 && (
          <section>
            <h2 className="c2-detail__h2">Lures that suit it</h2>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {lures.map((l) => (
                <button key={l} className="c2-tag c2-tag--link" onClick={() => setLure({ id: l, fromPlan: false })}>
                  {LURE_CATALOG[l].display_name.split(" (")[0]}
                </button>
              ))}
            </div>
          </section>
        )}

        {t.sources.length > 0 && (
          <section>
            <h2 className="c2-detail__h2 c2-detail__h2--small">Sources</h2>
            <ul className="c2-target-sources">
              {t.sources.map((s) => <li key={s.id}><a href={s.url} target="_blank" rel="noreferrer">{host(s.url)}</a></li>)}
            </ul>
          </section>
        )}

        {onLibrary && <div className="c2-stack" style={{ marginTop: 16 }}><button className="c2-link" onClick={onLibrary}>Browse all targets</button></div>}
      </div>

      {lure && (
        <LureSheet lureId={lure.id} onClose={() => setLure(null)} backLabel={t.name}
          plan={lure.fromPlan && pl ? { color: pl.color, plastic: pl.plastic, slot, note: note ?? null } : undefined} />
      )}
    </div>
  );
}
