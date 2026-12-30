// src/features/targets/TargetSheet.tsx
//
// One target's Library entry as a sheet over whatever is open (plans, the Library, Fish).
// Photo (an example, never your water), what it is, when it's good (researched season
// ratings), depth, wind/light, why bass use it, how to fish it, how to find it, lures that
// suit it, sources. Closing returns to the same place.

import { useState } from "react";
import { LURE_CATALOG } from "@/data/lures";
import { RATING_LABEL, SEASON_LABEL, TARGET_BY_ID, conditionNotes, type Season } from "@/data/targets";
import { LureSheet } from "@/features/lures/LureSheet";
import { Close } from "@/design/icons";

const SEASONS: Season[] = ["winter", "prespawn", "spawn", "postspawn", "summer", "fall"];
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

export function TargetSheet({ targetId, onClose, onLibrary, note }: {
  targetId: string;
  onClose: () => void;
  /** The plan's own advice for this target, shown first ("In this plan"). */
  note?: string | null;
  /** Open the full Library on the Targets tab. */
  onLibrary?: () => void;
}) {
  const t = TARGET_BY_ID[targetId];
  const [lure, setLure] = useState<string | null>(null);
  if (!t) return null;
  const notes = conditionNotes(t);
  const lures = t.lures.filter((l) => LURE_CATALOG[l]);
  return (
    <div className="c2">
      <div role="dialog" aria-label={`${t.name} in the Targets library`} className="c2-sheet-backdrop" onClick={onClose}>
        <div className="c2-sheet c2-sheet--tall c2-target-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 6 }}>
            <span className="c2-micro">Targets</span>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close target details"><Close /></button>
          </div>
          <div className="c2-target-sheet__img">
            <img src={t.photo.src} alt={t.photo.alt} style={{ objectPosition: `${t.photo.focus.x * 100}% ${t.photo.focus.y * 100}%` }} />
            <span className="c2-target-example">Example photo</span>
          </div>
          <div className="c2-sheet__title" style={{ margin: "10px 0 2px" }}>{t.name}</div>
          <p style={{ lineHeight: 1.5, margin: "0 0 10px" }}>{t.what}</p>
          {note && (
            <div className="c2-target-note">
              <div className="c2-micro" style={{ color: "var(--blue)", marginBottom: 4 }}>In this plan</div>
              <p style={{ margin: 0, lineHeight: 1.5 }}>{note}</p>
            </div>
          )}
          <div className="c2-target-facts">
            {t.depthFt && <span className="c2-tag">{t.depthFt[0]}–{t.depthFt[1]} ft</span>}
            <span className="c2-tag">{t.bank ? "Bank or boat" : "Boat"}</span>
            {notes.map((n) => <span key={n} className="c2-tag">{n}</span>)}
          </div>

          <div className="c2-micro" style={{ margin: "14px 0 6px" }}>When it's good</div>
          <div className="c2-target-seasons" role="list">
            {SEASONS.map((s) => (
              <div key={s} role="listitem" className={`c2-target-season is-${t.seasons[s]}`}
                aria-label={`${SEASON_LABEL[s]}: ${RATING_LABEL[t.seasons[s]]}`}>
                <span>{SEASON_LABEL[s]}</span><strong>{RATING_LABEL[t.seasons[s]]}</strong>
              </div>
            ))}
          </div>

          <div className="c2-micro" style={{ margin: "16px 0 4px" }}>Why bass use it</div>
          <p style={{ lineHeight: 1.55, margin: 0 }}>{t.why}</p>

          <div className="c2-micro" style={{ margin: "16px 0 4px" }}>How to fish it</div>
          <ul className="c2-target-list">{t.how.map((h) => <li key={h}>{h}</li>)}</ul>

          <div className="c2-micro" style={{ margin: "16px 0 4px" }}>How to find it</div>
          <ul className="c2-target-list">{t.find.map((h) => <li key={h}>{h}</li>)}</ul>

          {t.also && (
            <div className="c2-target-also">
              <img src={t.also.photo.src} alt={t.also.photo.alt} />
              <div><strong>{t.also.name}</strong><p className="c2-caption" style={{ margin: "2px 0 0", lineHeight: 1.4 }}>{t.also.what}</p></div>
            </div>
          )}

          {lures.length > 0 && (
            <>
              <div className="c2-micro" style={{ margin: "16px 0 6px" }}>Lures that suit it</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {lures.map((l) => (
                  <button key={l} className="c2-tag c2-tag--link" onClick={() => setLure(l)}>
                    {LURE_CATALOG[l].display_name.split(" (")[0]}
                  </button>
                ))}
              </div>
            </>
          )}

          {t.sources.length > 0 && (
            <>
              <div className="c2-micro" style={{ margin: "16px 0 4px" }}>Sources</div>
              <ul className="c2-target-sources">
                {t.sources.map((s) => <li key={s.id}><a href={s.url} target="_blank" rel="noreferrer">{host(s.url)}</a></li>)}
              </ul>
            </>
          )}

          {onLibrary && <div className="c2-stack" style={{ marginTop: 14 }}><button className="c2-link" onClick={onLibrary}>Browse all targets</button></div>}
        </div>
      </div>
      {lure && <LureSheet lureId={lure} onClose={() => setLure(null)} />}
    </div>
  );
}
