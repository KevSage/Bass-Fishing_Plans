// src/features/fish/FishDrawer.tsx
//
// Fish mode's one drawer (Jan 1 2027, boards 01–13): collapsed, middle, expanded, between the trip
// header and the dock. Now is its floor: it never closes, a pull down stops at the chart depth and
// the next cast. Everything else (Spots, a spot, the plan, trip controls…) renders in here through
// FishSheetFrame, one at a time; its X or a pull down goes back to where it was opened from.
// Heights follow the content, so the map keeps whatever the drawer doesn't need.
// An alert takes the first line and never moves the drawer: what's marked c2-fd__yield (the lure row, a
// nearby spot, the bag's quieter lines) gives up its place until the alert has gone.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Detent, Stops } from "@/lib/sheet-snap";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import { useKeyboardInset } from "@/components/waypoints/useKeyboardInset";
import { AlertRow, useAlertHost } from "@/components/alerts/AlertRow";
import { setHosts, setMapBottom, setRest, topFrame, useFishUi } from "./fish-ui";

const HANDLE = 22;
const CLEAR = 24;            // the raised camera button dips into the bottom of the drawer
const TOP_GAP = 30;          // a strip of map stays above the expanded drawer
const MIDDLE_MAX = 0.72;     // the middle stop never takes more than this much of the space

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function FishDrawer({ head, peek, body, guiding = false, onCatch }: {
  /** The Cast Guide is running: collapsed, an alert and the guide share the height the two lines had. */
  guiding?: boolean;
  /** Opens the fish an alert is about. */
  onCatch?: (ref: string) => void;
  /** Now's first line: always visible. */
  head: ReactNode;
  /** Shown under the head only while collapsed (the lure row), in place of the body. */
  peek: ReactNode;
  /** Now's middle and expanded content; mark the last row of the middle with data-fd-middle. */
  body: (expanded: boolean) => ReactNode;
}) {
  const ui = useFishUi();
  const top = topFrame(ui.frames);
  const alert = useAlertHost();
  const kb = useKeyboardInset();
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const headEl = useRef<HTMLDivElement>(null);
  const peekEl = useRef<HTMLDivElement>(null);
  const nowEl = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [frameHost, setFrameHost] = useState<HTMLDivElement | null>(null);
  const [guideHost, setGuideHost] = useState<HTMLDivElement | null>(null);
  const [stops, setStops] = useState<Stops | null>(null);
  const [headH, setHeadH] = useState(0);
  const quiet = useRef(new Map<string, Stops>());      // each view's stops with no alert up, by the space there was
  const nowMiddle = useRef<number | null>(null);      // Now's height to the end of the middle rows, and in full
  const nowFull = useRef<number | null>(null);

  useEffect(() => { setHosts({ frameHost, guideHost }); return () => setHosts({ frameHost: null, guideHost: null }); }, [frameHost, guideHost]);

  // A detail has its own stop; each root remembers its own
  const [detail, setDetail] = useState<{ id: number; d: Detent } | null>(null);
  const isDetail = !!top && !top.root;
  const detent: Detent = isDetail ? (detail?.id === top.id ? detail.d : top.stop) : top ? ui.rest[ui.tab] : ui.rest.now;
  const setDetent = (d: Detent) => (isDetail ? setDetail({ id: top.id, d }) : setRest(top ? ui.tab : "now", d));
  const release = (d: Detent) => {
    if (top && d === "collapsed") {          // pulled right down: back to the caller
      if (top.sticky) return;
      if (ui.frames.length === 1) setRest("now", "collapsed");   // the caller is Now, and the map was wanted
      top.close();
      return;
    }
    setDetent(d);
  };

  const { drag, onMouseDown } = useSheetDrag({ sheet, scroller, stops, detent, onDetent: release,
    isHead: (el) => !!headEl.current?.contains(el) || !!el.closest?.(".c2-fd__handle, .c2-fd__title") });

  // Now switches to the large readings while it's being pulled past half way
  const expandedNow = !top && !!stops && (drag != null ? drag < (stops.expanded + stops.middle) / 2 : detent === "expanded");

  const key = `${top?.id ?? "now"}:${expandedNow}`;
  const alertUp = alert ? (alert.kind === "failed" ? "stays" : "brief") : null;
  useLayoutEffect(() => {
    const measure = () => {
      const H = box.current?.clientHeight || 0;
      const hh = headEl.current?.offsetHeight || 0;
      if (!H) return;
      setHeadH(hh);
      // Same view, same screen: the alert fits into the height there is
      const size = `${key}:${H}`;
      const was = alertUp ? quiet.current.get(size) : undefined;
      const at = (visible: number) => Math.round(Math.max(TOP_GAP, H - visible));
      const middleCap = H * MIDDLE_MAX;
      let st: Stops;
      if (top) {
        // The frame on screen is the only child that isn't hidden
        const el = frameHost && ([...frameHost.children] as HTMLElement[]).find((c) => !c.hidden);
        const need = HANDLE + hh + (el?.offsetHeight || 260) + CLEAR;
        const end = el?.querySelector<HTMLElement>("[data-fd-middle]");     // the rest waits for a pull up
        const mid = end && el ? HANDLE + hh + end.getBoundingClientRect().bottom - el.getBoundingClientRect().top + CLEAR : need;
        st = { collapsed: at(Math.min(150, need)), middle: at(Math.min(mid, middleCap)), expanded: at(need) };
      } else {
        const end = nowEl.current?.querySelector<HTMLElement>("[data-fd-middle]");
        if (end && nowEl.current && !expandedNow) {
          nowMiddle.current = end.getBoundingClientRect().bottom - nowEl.current.getBoundingClientRect().top;
        }
        if (expandedNow) nowFull.current = nowEl.current?.offsetHeight ?? null;
        st = {
          collapsed: at(HANDLE + hh + (peekEl.current?.offsetHeight || 0) + CLEAR),
          middle: at(Math.min(HANDLE + hh + (nowMiddle.current ?? 220) + CLEAR, middleCap)),
          expanded: nowFull.current ? at(HANDLE + hh + nowFull.current + CLEAR) : TOP_GAP,   // no empty space under the last row
        };
      }
      if (!alertUp) quiet.current.set(size, st);
      // A failure stays, so it may never push what matters under the dock: room is added only when it's short
      else if (was) st = alertUp === "brief" ? was : { collapsed: Math.min(was.collapsed, st.collapsed), middle: Math.min(was.middle, st.middle), expanded: Math.min(was.expanded, st.expanded) };
      setStops((p) => (p && p.collapsed === st.collapsed && p.middle === st.middle && p.expanded === st.expanded ? p : st));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    for (const el of [box.current, headEl.current, peekEl.current, nowEl.current, frameHost]) if (el) ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); };
  }, [key, frameHost, alertUp]);

  const rest = stops ? stops[detent] : null;

  // Following keeps the boat in the middle of the map you can see. Only Now moves that line, and not
  // at full height: opening a sheet never shifts the map.
  useEffect(() => {
    if (top || rest == null || detent === "expanded" || !box.current) return;
    setMapBottom(Math.round(box.current.getBoundingClientRect().top + rest));
  }, [!!top, rest, detent]);

  // Content starts at its top whenever the drawer changes what it shows or leaves full height
  useEffect(() => { if (detent !== "expanded" && scroller.current) scroller.current.scrollTop = 0; }, [detent]);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [top?.id]);

  // Typing needs the whole drawer, above the keyboard. Native, because what's in here is rendered
  // from other parts of the app and React would send the event to them.
  const raise = useRef(() => {});
  raise.current = () => { if (detent !== "expanded") setDetent("expanded"); };
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (!el.matches("input:not([type=range]), textarea")) return;
      raise.current();
      window.setTimeout(() => {            // once the drawer has risen; only its content scrolls
        sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 3;
      }, 360);
    };
    sc.addEventListener("focusin", onFocus);
    return () => sc.removeEventListener("focusin", onFocus);
  }, []);

  const y = drag ?? rest;
  // 0 collapsed → 1 a little way up: the lure line gives way to the full content
  const open = !stops || y == null ? 1 : top ? 1 : Math.max(0, Math.min(1, (stops.collapsed - y) / 70));
  const next: Detent = detent === "collapsed" ? "middle" : detent === "middle" ? "expanded" : top ? "middle" : "collapsed";
  return (
    <div ref={box} className="c2 c2-fd-box" onScroll={(e) => { if (e.target === box.current) box.current.scrollTop = 0; }} style={kb > 0 ? { bottom: kb } : undefined}>
      <section ref={sheet} className={`c2-fd${drag != null ? " is-dragging" : ""}${alert ? " has-alert" : ""}${guiding && !top ? " is-guiding" : ""}`} data-detent={detent} aria-label="Fishing"
        style={{ transform: y == null ? "translateY(100%)" : `translateY(${Math.round(y)}px)`,
          transition: drag != null || reduced() ? "none" : undefined }}>
        <button className="c2-fd__handle" onClick={() => setDetent(next)} onMouseDown={onMouseDown}
          aria-label={detent === "expanded" ? "Collapse" : "Expand"} aria-expanded={detent === "expanded"} />
        <div ref={headEl} className="c2-fd__head">
          {alert && <AlertRow a={alert} onCatch={onCatch} />}
          <div ref={setGuideHost} className="c2-fd__guide" />
          {!top && head}
        </div>
        <div ref={scroller} className="c2-fd__body"
          style={{ height: detent === "expanded" && stops ? `calc(100% - ${stops.expanded + HANDLE + headH}px)` : undefined,
            overflowY: detent === "expanded" && drag == null ? "auto" : "hidden" }}>
          {!top && (
            <>
              <div ref={peekEl} className="c2-fd__peek c2-fd__yield" aria-hidden={open > 0.5}
                style={{ opacity: 1 - open, visibility: open >= 1 ? "hidden" : undefined, pointerEvents: open > 0.5 ? "none" : undefined }}>{peek}</div>
              <div ref={nowEl} className="c2-fd__now" aria-hidden={open < 0.5}
                style={{ opacity: open, visibility: open <= 0 ? "hidden" : undefined }}>{body(expandedNow)}</div>
            </>
          )}
          <div ref={setFrameHost} className="c2-fd__frames" hidden={!top} />
        </div>
      </section>
    </div>
  );
}
