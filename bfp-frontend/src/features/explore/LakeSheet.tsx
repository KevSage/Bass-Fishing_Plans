// src/features/explore/LakeSheet.tsx
//
// The lake drawer over the Explore map: collapsed (name, place, conditions) →
// middle (fishing actions) → expanded (everything, scrolling). The handle and the
// header drag it at any height; the content drags it below full height and scrolls
// at full height, handing a pull-down at its top back to the drawer. The map stays
// live wherever the drawer doesn't cover it. Rules: lib/sheet-snap.ts.

import { safeTop } from "@/lib/safe-area";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { dragOwner, follow, snap, stops, type Detent, type Stops } from "@/lib/sheet-snap";

// The tab bar's Fish orb rises ~20 px above the bar: keep the collapsed drawer's content clear of it
const ORB_CLEARANCE = 22;

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function LakeSheet({ detent, onDetent, header, children, label, onVisibleTop }: {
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
  const [drag, setDrag] = useState<number | null>(null);   // finger-following top edge, null at rest
  const detentRef = useRef(detent);
  detentRef.current = detent;

  // Stops from the container and the header's real height (content and safe areas set them)
  useLayoutEffect(() => {
    const measure = () => {
      const h = box.current?.clientHeight || 0;
      const hh = head.current?.offsetHeight || 0;
      if (!h || !hh) return;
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

  // Touch: native listeners so a drawer drag can stop the page from scrolling
  useEffect(() => {
    const el = sheet.current;
    if (!el || !s) return;
    let start = 0, from = 0, owner: "sheet" | "content" | null = null, onHead = false;
    let lastY = 0, lastT = 0, vy = 0, moved = false;
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      start = lastY = t.clientY;
      lastT = performance.now();
      from = s[detentRef.current];
      owner = null;
      moved = false;
      vy = 0;
      onHead = !!head.current?.contains(e.target as Node) || (e.target as HTMLElement).closest?.(".c2-sheet2__handle") != null;
      // Horizontal galleries keep their own swipes
      if ((e.target as HTMLElement).closest?.("[data-swipe]")) owner = "content";
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      const dy = t.clientY - start;
      if (owner === null) {
        if (Math.abs(dy) < 6) return;
        owner = onHead ? "sheet" : dragOwner(detentRef.current, scroller.current?.scrollTop || 0, dy);
      }
      if (owner !== "sheet") return;
      e.preventDefault();
      moved = true;
      const now = performance.now();
      if (now > lastT) vy = 0.7 * ((t.clientY - lastY) / (now - lastT)) + 0.3 * vy;
      lastY = t.clientY;
      lastT = now;
      setDrag(follow(from + dy, s));
    };
    const up = () => {
      if (owner === "sheet" && moved) {
        const y = follow(from + (lastY - start), s);
        onDetent(snap(y, vy, s));
      }
      owner = null;
      setDrag(null);
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", up);
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", up);
    };
  }, [s, onDetent]);

  // Mouse (web and simulator): drag by the handle
  const mouseDown = useCallback((e: React.MouseEvent) => {
    if (!s) return;
    const start = e.clientY, from = s[detentRef.current];
    let lastY = start, lastT = performance.now(), vy = 0, moved = false;
    const move = (ev: MouseEvent) => {
      const now = performance.now();
      if (now > lastT) vy = (ev.clientY - lastY) / (now - lastT);
      lastY = ev.clientY;
      lastT = now;
      if (Math.abs(ev.clientY - start) > 4) moved = true;
      if (moved) setDrag(follow(from + ev.clientY - start, s));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (moved) onDetent(snap(follow(from + lastY - start, s), vy, s));
      setDrag(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, [s, onDetent]);

  const tapHandle = () => onDetent(detent === "collapsed" ? "middle" : detent === "middle" ? "expanded" : "collapsed");

  const y = drag ?? restY;
  return (
    <div ref={box} className="c2-sheet2-box">
      <div
        ref={sheet}
        role="region"
        aria-label={label}
        className="c2-sheet2"
        data-detent={detent}
        style={{
          transform: y == null ? "translateY(100%)" : `translateY(${Math.round(y)}px)`,
          transition: drag != null || reduced() ? "none" : "transform 320ms cubic-bezier(0.2, 0.9, 0.25, 1)",
        }}
      >
        <button
          className="c2-sheet2__handle"
          onClick={tapHandle}
          onMouseDown={mouseDown}
          aria-label={detent === "expanded" ? "Collapse lake details" : "Show more lake details"}
          aria-expanded={detent !== "collapsed"}
        />
        <div ref={head} className="c2-sheet2__head">{header}</div>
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
