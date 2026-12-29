// src/features/plans/LurePicker.tsx
//
// Choose my lures (plan builder): a searchable visual catalog in the existing lure families.
// Primary is required; the pivot can stay "Let Clarity choose". Tapping a card fills the
// active slot; the ⓘ opens that lure's Library sheet without selecting it, and its "Use this
// lure" fills the slot. Use selection commits to the builder; Back discards changes.

import { useMemo, useState } from "react";
import { LURE_CATEGORIES } from "@/data/lure-categories";
import { LURE_CATALOG } from "@/data/lures";
import { darkLurePhoto } from "@/data/lure-photos";
import { LureSheet } from "@/features/lures/LureSheet";
import { Chevron, Search } from "@/design/icons";

export type LureChoice = { primary: string | null; pivot: string | null };   // catalog ids

const idOf = (name: string) => name.replace(/-/g, "_").replace(/ /g, "_");
const nameOf = (id: string) => (LURE_CATALOG[id]?.display_name || id.replace(/_/g, " ")).split(" (")[0];

export function LurePicker({ initial, onUse, onBack }: { initial: LureChoice; onUse: (c: LureChoice) => void; onBack: () => void }) {
  const [draft, setDraft] = useState<LureChoice>(initial);
  const [slot, setSlot] = useState<"primary" | "pivot">(initial.primary ? "pivot" : "primary");
  const [q, setQ] = useState("");
  const [info, setInfo] = useState<string | null>(null);

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    return LURE_CATEGORIES.map((c) => ({
      name: c.name,
      ids: c.lures.map(idOf).filter((id) => LURE_CATALOG[id] && (!term || nameOf(id).toLowerCase().includes(term) || c.name.toLowerCase().includes(term))),
    })).filter((g) => g.ids.length);
  }, [q]);

  const choose = (id: string) => {
    setDraft((d) => {
      if (slot === "primary") return { primary: id, pivot: d.pivot === id ? null : d.pivot };
      if (id === d.primary) return d;                       // the pivot must be a different lure
      return { ...d, pivot: id };
    });
    if (slot === "primary") setSlot("pivot");
  };

  const Slot = ({ k, title }: { k: "primary" | "pivot"; title: string }) => {
    const id = draft[k];
    return (
      <button className={`c2-slot${slot === k ? " is-on" : ""}`} onClick={() => setSlot(k)} aria-pressed={slot === k}>
        <span className="c2-micro">{title}</span>
        <span className="c2-slot__name">{id ? nameOf(id) : k === "primary" ? "Choose a lure" : "Let Clarity choose"}</span>
        {k === "pivot" && id && (
          <span role="button" tabIndex={0} className="c2-link" style={{ fontSize: 13 }}
            onClick={(e) => { e.stopPropagation(); setDraft((d) => ({ ...d, pivot: null })); }}>Clear</span>
        )}
      </button>
    );
  };

  return (
    <div className="c2-stack" style={{ gap: 10 }}>
      <div className="c2-row-between">
        <button className="c2-link" onClick={onBack} aria-label="Back without changing your lures">‹ Back</button>
        <div className="c2-sheet__title" style={{ margin: 0 }}>Choose my lures</div>
        <span style={{ width: 48 }} />
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <Slot k="primary" title="Primary" />
        <Slot k="pivot" title="Pivot (optional)" />
      </div>
      <label className="c2-search-field" style={{ margin: 0 }}>
        <Search size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lures" aria-label="Search lures" />
      </label>
      <div className="c2-lurepick">
        {groups.map((g) => (
          <div key={g.name}>
            <div className="c2-micro" style={{ margin: "10px 0 6px" }}>{g.name}</div>
            <div className="c2-lurepick__grid">
              {g.ids.map((id) => {
                const picked = draft.primary === id ? "Primary" : draft.pivot === id ? "Pivot" : null;
                const img = darkLurePhoto(id) || LURE_CATALOG[id]?.image;
                return (
                  <div key={id} className={`c2-lurecard${picked ? " is-picked" : ""}`}>
                    <button className="c2-lurecard__pick" onClick={() => choose(id)} aria-pressed={!!picked}
                      aria-label={`${nameOf(id)}${picked ? `, ${picked}` : ""}. Select for ${slot}`}>
                      {img && <img src={img} alt="" loading="lazy" />}
                      <span className="c2-lurecard__name">{nameOf(id)}</span>
                      {picked && <span className="c2-lurecard__tag">{picked}</span>}
                    </button>
                    <button className="c2-lurecard__info" onClick={() => setInfo(id)} aria-label={`About ${nameOf(id)}`}>i</button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {!groups.length && <p className="c2-caption">No lures match “{q}”.</p>}
      </div>
      <button className="c2-btn c2-btn--primary" disabled={!draft.primary} onClick={() => onUse(draft)}>
        {draft.primary ? "Use selection" : "Choose a primary lure"} {draft.primary && <Chevron size={16} />}
      </button>
      {info && (
        <LureSheet lureId={info} onClose={() => setInfo(null)}
          onUse={() => { choose(info); setInfo(null); }} />
      )}
    </div>
  );
}

export { nameOf as lureName };
