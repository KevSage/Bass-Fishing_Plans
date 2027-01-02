// src/features/explore/LakeSheet.tsx
//
// The lake drawer over the Explore map: collapsed (name, place, conditions) →
// middle (fishing actions) → expanded (everything, scrolling). The handle and the
// header drag it at any height; the content drags it below full height and scrolls
// at full height, handing a pull-down at its top back to the drawer. The map stays
// live wherever the drawer doesn't cover it. Rules: lib/sheet-snap.ts; the drag itself: lib/use-sheet-drag.ts.

import { safeTop } from "@/lib/safe-area";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { stops, type Detent, type Stops } from "@/lib/sheet-snap";
import { AlertRow, useAlertHost } from "@/components/alerts/AlertRow";
import { useSheetDrag } from "@/lib/use-sheet-drag";

// The tab bar's Fish orb rises ~20 px above the bar: keep the collapsed drawer's content clear of it
const ORB_CLEARANCE = 22;

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function LakeSheet({ detent, onDetent, header, children, label, onVisibleTop, onCatch }: {
  /** Opens the fish an alert is about. */
  onCatch?: (ref: string) => void;
  detent: Detent;
  onDetent: (d: Detent) => void;
  header: ReactNode;            // always visible: sets the collapsed height
  children: ReactNode;          // revealed at middle and expanded
  label: string;
  /** The drawer's resting top edge (px from the container top), for framing the map above it. */
  onVisibleTop?: (y: number, d: Detent) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [s, setS] = useState<Stops | null>(null);
  // First line under the handle (board 24g). The drawer doesn't move for it: the conditions give up their place
  const alertEl = useRef<HTMLDivElement>(null);
  const alert = useAlertHost();
  const up = useRef(false);
  up.current = !!alert;
  const sized = useRef(0);      // the height the stops were measured for

  // Stops from the container and the header's real height (content and safe areas set them)
  useLayoutEffect(() => {
    const measure = () => {
      const h = box.current?.clientHeight || 0;
      if (up.current && sized.current === h) return;
      const hh = (head.current?.offsetHeight || 0) - (alertEl.current?.offsetHeight || 0);
      if (!h || !hh) return;
      sized.current = h;
      const st = stops(h, hh + 24 + ORB_CLEARANCE, { top: safeTop() + 8 });   // expanded stops below the status bar
      // Middle: just tall enough to show everything up to the marked element (the fishing
      // actions); the rest of the screen goes to the map.
      const end = scroller.current?.querySelector<HTMLElement>("[data-sheet-middle-end]");
      if (end && scroller.current) {
        const bottom = end.offsetTop - scroller.current.offsetTop + end.offsetHeight;
        const need = 24 + hh + bottom + 14 + ORB_CLEARANCE;
        st.middle = Math.min(st.collapsed, Math.max(st.expanded, h - need));
      }
      setS(st);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) {
      if (box.current) ro.observe(box.current);
      if (head.current) ro.observe(head.current);
      if (scroller.current) ro.observe(scroller.current);   // content arriving moves the middle stop
    }
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  const restY = s ? s[detent] : null;
  useEffect(() => {
    if (s && restY != null) onVisibleTop?.(restY, detent);
  }, [s, restY, detent, onVisibleTop]);

  // Back to the top of the content whenever the drawer leaves full height
  useEffect(() => {
    if (detent !== "expanded" && scroller.current) scroller.current.scrollTop = 0;
  }, [detent]);

  const { drag, onMouseDown } = useSheetDrag({ sheet, scroller, stops: s, detent, onDetent,
    isHead: (el) => !!head.current?.contains(el) || el.closest?.(".c2-sheet2__handle") != null });

  const tapHandle = () => onDetent(detent === "collapsed" ? "middle" : detent === "middle" ? "expanded" : "collapsed");

  const y = drag ?? restY;
  return (
    <div ref={box} className="c2-sheet2-box">
      <div
        ref={sheet}
        role="region"
        aria-label={label}
        className={`c2-sheet2${alert ? " has-alert" : ""}`}
        data-detent={detent}
        style={{
          transform: y == null ? "translateY(100%)" : `translateY(${Math.round(y)}px)`,
          transition: drag != null || reduced() ? "none" : "transform 320ms cubic-bezier(0.2, 0.9, 0.25, 1)",
        }}
      >
        <button
          className="c2-sheet2__handle"
          onClick={tapHandle}
          onMouseDown={onMouseDown}
          aria-label={detent === "expanded" ? "Collapse lake details" : "Show more lake details"}
          aria-expanded={detent !== "collapsed"}
        />
        <div ref={head} className="c2-sheet2__head">
          <div ref={alertEl}>{alert && <AlertRow a={alert} onCatch={onCatch} />}</div>
          {header}
        </div>
        <div
          ref={scroller}
          className="c2-sheet2__body"
          style={{ overflowY: detent === "expanded" && drag == null ? "auto" : "hidden", overflowX: "hidden",
            maxHeight: s ? `calc(100% - ${(head.current?.offsetHeight || 0) + 30}px)` : undefined }}
          aria-hidden={detent === "collapsed"}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
