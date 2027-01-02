// src/lib/use-sheet-drag.ts
//
// The finger side of a three-stop drawer (Explore's lake drawer, Fish mode's drawer): the handle and
// header drag it at any height; the content drags it below full height and scrolls at full height,
// handing a pull-down at its top back to the drawer. Rules: lib/sheet-snap.ts.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { dragOwner, follow, snap, type Detent, type Stops } from "@/lib/sheet-snap";

export function useSheetDrag({ sheet, scroller, stops: s, detent, onDetent, isHead }: {
  sheet: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  stops: Stops | null;
  detent: Detent;
  onDetent: (d: Detent) => void;
  /** The parts that always drag the drawer (handle, header), even at full height. */
  isHead: (el: HTMLElement) => boolean;
}) {
  const [drag, setDrag] = useState<number | null>(null);   // finger-following top edge, null at rest
  const detentRef = useRef(detent);
  detentRef.current = detent;
  const stopsRef = useRef(s);
  stopsRef.current = s;
  const release = useRef(onDetent);
  release.current = onDetent;
  const headRef = useRef(isHead);
  headRef.current = isHead;
  const ready = !!s;

  // Touch: native listeners so a drawer drag can stop the page from scrolling
  useEffect(() => {
    const el = sheet.current;
    if (!el || !ready) return;
    let start = 0, from = 0, owner: "sheet" | "content" | null = null, onHead = false;
    let lastY = 0, lastT = 0, vy = 0, moved = false;
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !stopsRef.current) return;
      const t = e.touches[0];
      start = lastY = t.clientY;
      lastT = performance.now();
      from = stopsRef.current[detentRef.current];
      owner = null;
      moved = false;
      vy = 0;
      onHead = headRef.current(e.target as HTMLElement);
      // Horizontal galleries keep their own swipes
      if ((e.target as HTMLElement).closest?.("[data-swipe]")) owner = "content";
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      const st = stopsRef.current;
      if (!st) return;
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
      setDrag(follow(from + dy, st));
    };
    const up = () => {
      const st = stopsRef.current;
      if (owner === "sheet" && moved && st) release.current(snap(follow(from + (lastY - start), st), vy, st));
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
  }, [ready, sheet, scroller]);

  // Mouse (web and simulator): drag by the handle
  const onMouseDown = useCallback((e: React.MouseEvent) => {
    const s0 = stopsRef.current;
    if (!s0) return;
    const start = e.clientY, from = s0[detentRef.current];
    let lastY = start, lastT = performance.now(), vy = 0, moved = false;
    const move = (ev: MouseEvent) => {
      const now = performance.now();
      if (now > lastT) vy = (ev.clientY - lastY) / (now - lastT);
      lastY = ev.clientY;
      lastT = now;
      if (Math.abs(ev.clientY - start) > 4) moved = true;
      if (moved) setDrag(follow(from + ev.clientY - start, s0));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (moved) release.current(snap(follow(from + lastY - start, s0), vy, s0));
      setDrag(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, []);

  return { drag, onMouseDown };
}
