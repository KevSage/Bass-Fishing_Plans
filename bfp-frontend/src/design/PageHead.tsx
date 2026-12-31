// src/design/PageHead.tsx
//
// The 2.0 page title (Dec 30 2026): kicker, large title with the shoreline motif, optional lead
// line, and a back row. In the Clarity 2.0 layout it replaces the shared header (which it hides);
// pages without a tab bar (FAQ, Upgrade, legal pages) get a way back. Renders nothing in the 1.0
// layout unless `always` is set, so older pages keep their own heroes there.

import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useNewShell } from "@/hooks/useNewShell";
import { hideSharedHeader, mapHome } from "@/lib/shell-nav";
import { Chevron } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

/** True in the 2.0 layout, where the page draws its own title. */
export function useOwnHeader(): boolean {
  const shell = useNewShell();
  useEffect(() => (shell ? hideSharedHeader() : undefined), [shell]);
  return shell;
}

export function PageHead({ kicker, title, lead, back = true, always = false, inset = true }: {
  kicker?: string; title?: string; lead?: string; back?: boolean | string; always?: boolean;
  /** Add the page gutter (off when the page wrapper already has it). */
  inset?: boolean;
}) {
  const shell = useOwnHeader();
  const navigate = useNavigate();
  const location = useLocation();
  if (!shell && !always) return null;
  const goBack = () => (location.key !== "default" ? navigate(-1) : navigate(mapHome()));
  return (
    <div className={`c2 c2-pagehead${shell ? " is-shell" : ""}${inset ? " is-inset" : ""}`}>
      <header className="c2-lib__head">
        {title && <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />}
        {back && (
          <button className="c2-detail__back" onClick={goBack}>
            <Chevron size={20} style={{ transform: "rotate(180deg)" }} />{typeof back === "string" ? back : "Back"}
          </button>
        )}
        {kicker && <div className="c2-lib__kicker">{kicker}</div>}
        {title && <h1 className="c2-lib__title">{title}</h1>}
        {lead && <p className="c2-plans__lead">{lead}</p>}
      </header>
    </div>
  );
}
