// src/features/catches/LureChooser.tsx
//
// "Choose a lure" (Dec 31 2026, ChatGPT catch board 12): search, the last-used lure first, then
// every lure as a wet-stone card. Picking hands back the lure id; nothing is saved here.

import { useMemo, useState } from "react";
import { Overlay } from "@/design/Overlay";
import { LURES_ARRAY, LURE_CATALOG } from "@/data/lures";
import { LureImage } from "@/features/lures/LureImage";
import { matchesSearch } from "@/lib/library-filter";
import { Chevron, Search } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

const name = (id: string) => (LURE_CATALOG[id]?.display_name || id).split(" (")[0];

export function LureChooser({ current, currentColor, kicker = "Log a catch", onPick, onClose }: {
  current?: string | null; currentColor?: string | null; kicker?: string;
  onPick: (lureId: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const list = useMemo(() => [...LURES_ARRAY].filter((l) => matchesSearch(l, q)).sort((a, b) => name(a.id).localeCompare(name(b.id))), [q]);
  const cur = current && LURE_CATALOG[current] ? current : null;
  return (
    <Overlay>
      <div className="c2 c2-share c2-lurechoose" role="dialog" aria-label="Choose a lure">
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <button className="c2-detail__back" onClick={onClose}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Back</button>
          <div className="c2-lib__kicker">{kicker}</div>
          <h1 className="c2-lib__title">Choose a lure</h1>
        </header>
        <label className="c2-lib__search" style={{ marginTop: 12 }}>
          <Search size={20} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${LURES_ARRAY.length} lures`} aria-label="Search lures" />
        </label>
        {cur && !q && (
          <>
            <div className="c2-lib__eyebrow">Last used</div>
            <button className="c2-detail__lurerow" onClick={() => onPick(cur)}>
              <span className="c2-detail__lurethumb"><LureImage id={cur} finish={currentColor} size="small" /></span>
              <span className="c2-detail__lurerowtext"><strong>{name(cur)}</strong>{currentColor && <span>{currentColor.replace(/\b\w/g, (c) => c.toUpperCase())}</span>}</span>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#39BFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Selected"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </button>
          </>
        )}
        <div className="c2-lib__eyebrow">{q ? `${list.length} lure${list.length === 1 ? "" : "s"}` : "All lures"}</div>
        <div className="c2-lib__grid">
          {list.map((l) => (
            <button key={l.id} className="c2-lib__card" onClick={() => onPick(l.id)} aria-label={`${name(l.id)}. Choose`}>
              <span className="c2-lib__cardimg"><LureImage id={l.id} loading="lazy" size="small" /></span>
              <strong>{name(l.id)}</strong>
            </button>
          ))}
        </div>
      </div>
    </Overlay>
  );
}

/** Species and colour for a quick catch (+1 fish setup and Change). */
export function QuickSetup({ species, onSpecies, onDone, onClose, lureLabel, onLure }: {
  species: string; onSpecies: (s: string) => void; onDone: () => void; onClose: () => void; lureLabel: string | null; onLure: () => void;
}) {
  return (
    <div className="c2-sheet-backdrop" role="dialog" aria-label="Set up +1 fish" onClick={onClose}>
      <div className="c2-sheet c2-lib__sheet" onClick={(e) => e.stopPropagation()}>
        <div className="c2-lib__sheethandle" aria-hidden />
        <h2 className="c2-lib__sheettitle">+1 fish</h2>
        <p className="c2-share__note" style={{ marginTop: 6 }}>One tap logs a fish with this lure and species at the current time. Add a photo or weight later.</p>
        <div className="c2-lib__eyebrow">Lure</div>
        <button className="c2-acct-group c2-acct-row" style={{ width: "100%", padding: "6px 14px" }} onClick={onLure}>
          <span className="c2-acct-row__label">{lureLabel || "Choose lure"}</span><Chevron size={18} color="var(--muted)" />
        </button>
        <div className="c2-lib__eyebrow">Species</div>
        <div className="c2-lib__chips">
          {[["largemouth", "Largemouth"], ["smallmouth", "Smallmouth"], ["spotted", "Spotted"]].map(([v, l]) => (
            <button key={v} className={`c2-lib__chip${species === v ? " is-on" : ""}`} aria-pressed={species === v} onClick={() => onSpecies(v)}>{l}</button>
          ))}
        </div>
        <button className="c2-btn c2-lib__apply" disabled={!lureLabel} onClick={onDone}>Done</button>
      </div>
    </div>
  );
}
