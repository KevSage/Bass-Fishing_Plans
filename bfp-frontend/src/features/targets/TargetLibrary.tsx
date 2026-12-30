// src/features/targets/TargetLibrary.tsx
//
// The Library's Targets tab: every target as a photo card, filtered by season (researched
// "strong" ratings) and by bank access. A card opens the target's sheet.

import { useMemo, useState } from "react";
import { SEASON_LABEL, TARGETS, photoStyle, type Season } from "@/data/targets";
import { TargetSheet } from "./TargetSheet";

const SEASONS: Season[] = ["winter", "prespawn", "spawn", "postspawn", "summer", "fall"];

export function TargetLibrary({ initialId }: { initialId?: string | null }) {
  const [season, setSeason] = useState<Season | null>(null);
  const [bank, setBank] = useState(false);
  const [open, setOpen] = useState<string | null>(initialId ?? null);
  const list = useMemo(() => TARGETS.filter((t) => (!season || t.seasons[season] === "strong") && (!bank || t.bank)), [season, bank]);
  return (
    <div className="c2 c2-targetlib">
      <div className="c2-targetlib__filters" role="group" aria-label="Filter targets">
        {SEASONS.map((s) => (
          <button key={s} className={`c2-chip c2-chip--action${season === s ? " is-on" : ""}`} aria-pressed={season === s}
            onClick={() => setSeason(season === s ? null : s)}>{SEASON_LABEL[s]}</button>
        ))}
        <button className={`c2-chip c2-chip--action${bank ? " is-on" : ""}`} aria-pressed={bank} onClick={() => setBank(!bank)}>From the bank</button>
      </div>
      <p className="c2-caption" style={{ margin: "0 0 10px" }}>
        {season ? `${list.length} strong in ${SEASON_LABEL[season].toLowerCase()}` : `${list.length} targets`}
        {bank ? " · reachable from the bank" : ""}. Photos are examples, not your lake.
      </p>
      <div className="c2-targetlib__grid">
        {list.map((t) => (
          <button key={t.id} className="c2-targetcard" onClick={() => setOpen(t.id)} aria-label={`${t.name}: ${t.what}`}>
            <span className="c2-targetcard__img" style={photoStyle(t.photo)} />
            <span className="c2-targetcard__body">
              <strong>{t.name}</strong>
              <span className="c2-caption">{t.what}</span>
            </span>
          </button>
        ))}
        {list.length === 0 && <p className="c2-muted">No targets match. Clear a filter.</p>}
      </div>
      {open && <TargetSheet targetId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
