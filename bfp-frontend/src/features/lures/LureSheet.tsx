// src/features/lures/LureSheet.tsx
//
// One lure's Library page, opened over whatever is showing (Dec 30 2026 redesign, ChatGPT
// screens 04–06). The Library grid, Lake Home's Tie This On, plans, the lure picker and Fish
// all open it; the back row returns to exactly where the angler was.
//   generic   category, name, blended hero, When it shines, How to fish it, the colours plans
//             use (with the water each suits), rod/reel/line and the setup tip
//   from a plan  "In this plan" with the plan's cue, the plan's colour (an "Example finish"
//             label when the picture shows another), How to fish it, the plan's targets
// With `onUse` (the lure picker) it offers "Use this lure"; it never selects on its own.

import { useEffect } from "react";
import { LureImage, useLureImage } from "@/features/lures/LureImage";
import { LURE_CATALOG } from "@/data/lures";
import { getGearForLure } from "@/data/lure-gear";
import { LURE_GUIDE } from "@/data/lure-guide";
import colorGuide from "@/data/lure-colors-guide.json";
import { getSwatchBackground } from "@/data/lure-colors";
import { iconFor } from "@/data/targets";
import { categoryLabel } from "@/lib/library-filter";
import { Chevron } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const CG = colorGuide as { lures: Record<string, string[]>; colors: Record<string, { tag: string | null; note: string | null }> };

/** What the plan said about this lure, when the page opens from a plan. */
export type LurePlanContext = {
  lake?: string | null;
  slot?: "Primary" | "Pivot";
  note?: string | null;
  color?: string | null;
  plastic?: string | null;
  targets?: { name: string; id?: string | null }[];
  onTarget?: (id: string) => void;
};

/** The shared back row + title block of a Library page. */
export function DetailHead({ back, onBack, eyebrow, title }: { back: string; onBack: () => void; eyebrow: string; title: string }) {
  return (
    <header className="c2-detail__head">
      <img className="c2-detail__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
      <button className="c2-detail__back" onClick={onBack}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />{back}</button>
      <div className="c2-detail__eyebrow">{eyebrow}</div>
      <h1 className="c2-detail__title">{title}</h1>
    </header>
  );
}

/** Keep the page behind still while a Library page is open. */
export function useLockScroll() {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
}

export function LureSheet({ lureId, onClose, onUse, onLibrary, backLabel, plan }: {
  lureId: string;
  onClose: () => void;
  onUse?: () => void;
  /** Open the full Library page (filters, every lure). */
  onLibrary?: () => void;
  backLabel?: string;
  plan?: LurePlanContext;
}) {
  useLockScroll();
  const lure = LURE_CATALOG[lureId];
  const pic = useLureImage(lureId, plan?.color, plan?.plastic);
  if (!lure) return null;
  const name = lure.display_name.split(" (")[0];
  const gear = getGearForLure(lureId);
  const guide = LURE_GUIDE[lureId];
  const colors = (CG.lures[lureId] || []).slice(0, 4);
  const shown = pic.art?.shownFinish?.toLowerCase();
  const back = backLabel || (plan ? "Back to plan" : "Back");

  return (
    <div className="c2 c2-detail" role="dialog" aria-label={`${name} in the Lure Library`}>
      <DetailHead back={back} onBack={onClose} eyebrow={categoryLabel(lure.primary_category) + (lure.finesse ? " · Finesse" : "")} title={name} />

      {pic.src && (
        <div className="c2-detail__hero">
          <LureImage id={lureId} finish={plan?.color} plastic={plan?.plastic} decorative={false} className="c2-detail__heroimg" tagClassName="c2-lure-example c2-lure-example--hero" />
        </div>
      )}

      <div className="c2-detail__body">
        {plan && (plan.note || plan.lake) && (
          <div className="c2-detail__plan">
            <div className="c2-detail__planlabel">In this plan{plan.slot ? ` · ${plan.slot}` : plan.lake ? ` · ${plan.lake}` : ""}</div>
            {plan.note && <p>{plan.note}</p>}
          </div>
        )}

        {plan?.color && (
          <div className="c2-detail__swatchrow">
            <i style={{ background: getSwatchBackground(plan.color) }} aria-hidden />
            <strong>{cap(plan.color)}</strong>
            {pic.example && shown && <span>Example finish · {cap(shown)}</span>}
          </div>
        )}

        {!plan && guide && (
          <section>
            <h2 className="c2-detail__h2">When it shines</h2>
            <p className="c2-detail__p">{guide.when}</p>
          </section>
        )}
        <section>
          <h2 className="c2-detail__h2">How to fish it</h2>
          <p className="c2-detail__p">{guide?.how || lure.description}</p>
        </section>

        {plan?.targets && plan.targets.length > 0 && (
          <section>
            <h2 className="c2-detail__h2">Targets in this plan</h2>
            {plan.targets.map((t) => {
              const icon = iconFor(t.name);
              const inner = (
                <>
                  {icon ? <img className="c2-detail__ticon" src={icon} alt="" /> : <span className="c2-detail__ticon" />}
                  <span className="c2-detail__tname">{cap(t.name)}</span>
                  {t.id && plan.onTarget && <Chevron size={20} color="var(--muted)" />}
                </>
              );
              return t.id && plan.onTarget
                ? <button key={t.name} className="c2-detail__trow" onClick={() => plan.onTarget!(t.id!)}>{inner}</button>
                : <div key={t.name} className="c2-detail__trow">{inner}</div>;
            })}
          </section>
        )}

        {!plan && colors.length > 0 && (
          <section>
            <h2 className="c2-detail__h2">Recommended colors</h2>
            <div className="c2-detail__colors">
              {colors.map((c) => (
                <div key={c} className="c2-detail__color">
                  <i style={{ background: getSwatchBackground(c) }} aria-hidden />
                  <span className="c2-detail__colorname">{cap(c)}</span>
                  {CG.colors[c]?.tag && <span className="c2-detail__colortag">{CG.colors[c].tag}</span>}
                  {shown === c && <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Shown in the picture"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                </div>
              ))}
            </div>
          </section>
        )}

        {gear && (
          <section>
            <h2 className="c2-detail__h2">Rod, reel &amp; line</h2>
            <div className="c2-detail__gear">
              {([["Rod", gear.rod], ["Reel", gear.reel], ["Line", gear.line]] as const).map(([k, v]) => (
                <div key={k} className="c2-detail__gearrow"><span>{k}</span><span>{v}</span></div>
              ))}
            </div>
            {gear.note && (
              <div className="c2-detail__tip">
                <div className="c2-detail__planlabel">Setup tip</div>
                <p>{gear.note}</p>
              </div>
            )}
          </section>
        )}

        {(onUse || onLibrary) && (
          <div className="c2-stack" style={{ marginTop: 20 }}>
            {onUse && <button className="c2-btn c2-btn--primary" onClick={onUse}>Use this lure</button>}
            {onLibrary && <button className="c2-link" onClick={onLibrary}>Browse the Lure Library</button>}
          </div>
        )}
      </div>
    </div>
  );
}
