// src/features/lures/LureSheet.tsx
//
// One lure's Library entry as a sheet over whatever is open (Clarity 2.0). Lake Home's
// Tie This On opens it; the plan builder's lure picker, plans, Fish and catch history
// reuse it. Closing returns to the same place: nothing behind it navigates or changes.
// With `onUse` (the lure picker) it offers "Use this lure"; it never selects on its own.

import { LureImage, useLureImage } from "@/features/lures/LureImage";
import { LURE_CATALOG } from "@/data/lures";
import { getGearForLure } from "@/data/lure-gear";
import { Close } from "@/design/icons";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LureSheet({ lureId, onClose, onUse, onLibrary }: {
  lureId: string;
  onClose: () => void;
  onUse?: () => void;
  /** Open the full Library page (filters, every lure). */
  onLibrary?: () => void;
}) {
  const lure = LURE_CATALOG[lureId];
  if (!lure) return null;
  const name = lure.display_name.split(" (")[0];
  const photo = useLureImage(lureId).src;
  const gear = getGearForLure(lureId);
  const groups: [string, string[]][] = [
    ["Seasons", lure.season_affinity],
    ["Water", lure.water_clarity],
    ["Conditions", lure.conditions],
    ["Cover", lure.cover_type],
  ];
  return (
    <div className="c2">
      <div role="dialog" aria-label={`${name} in the Lure Library`} className="c2-sheet-backdrop" onClick={onClose}>
        <div className="c2-sheet c2-sheet--tall c2-lure-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 6 }}>
            <span className="c2-micro">Lure Library</span>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close lure details"><Close /></button>
          </div>
          {photo && <div className="c2-lure-sheet__img"><LureImage id={lureId} decorative={false} /></div>}
          <div className="c2-sheet__title" style={{ margin: "10px 0 2px" }}>{name}</div>
          <div className="c2-caption" style={{ marginBottom: 10 }}>{cap(lure.primary_category)}{lure.finesse ? " · Finesse" : ""}</div>
          <p style={{ lineHeight: 1.55, marginBottom: 14 }}>{lure.description}</p>

          {gear && (
            <div className="c2-lure-sheet__box">
              <div className="c2-micro" style={{ marginBottom: 6 }}>Rod, reel and line</div>
              {([["Rod", gear.rod], ["Reel", gear.reel], ["Line", gear.line]] as const).map(([k, v]) => (
                <div key={k} className="c2-row-between" style={{ padding: "6px 0", gap: 12 }}>
                  <span className="c2-muted">{k}</span><span style={{ textAlign: "right", fontWeight: 600 }}>{v}</span>
                </div>
              ))}
              <p className="c2-caption" style={{ marginTop: 6, lineHeight: 1.45 }}>{gear.note}</p>
            </div>
          )}

          {groups.filter(([, v]) => v.length).map(([k, v]) => (
            <div key={k} style={{ marginTop: 12 }}>
              <div className="c2-micro" style={{ marginBottom: 6 }}>{k}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {v.map((t) => <span key={t} className="c2-tag">{cap(t)}</span>)}
              </div>
            </div>
          ))}

          <div className="c2-stack" style={{ marginTop: 18 }}>
            {onUse && <button className="c2-btn c2-btn--primary" onClick={onUse}>Use this lure</button>}
            {onLibrary && <button className="c2-link" onClick={onLibrary}>Browse the Lure Library</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
