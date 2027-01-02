// src/lib/pin-hold.ts
//
// Catch pins open on a press and hold, and close when you let go (Kevin, Jan 1 2027: tapping the map
// kept opening pins). A plain tap on a pin passes through to the map, and a finger that lands on one
// while panning or pinching never opens it.

export const PIN_HOLD_MS = 300;    // shorter than the map's own hold (500 ms), so a pin answers first
const SLOP_PX = 10;

export type PinHold = {
  onHold: (at: { x: number; y: number }) => void;
  onRelease: () => void;
  /** Keyboard and screen readers can't hold: they open the catch itself. */
  onKey?: () => void;
};

export function attachPinHold(el: HTMLElement, h: PinHold) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let from = { x: 0, y: 0 };
  let held = false;
  let startedAt = 0;               // when the finger landed, on the events' own clock
  let swallow = false;             // the click a browser sends after a hold
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  const begin = (x: number, y: number) => {
    cancel();
    from = { x, y };
    held = false;
    swallow = false;
    timer = setTimeout(() => { timer = null; held = true; h.onHold(from); }, PIN_HOLD_MS);
  };
  const end = (): boolean => {
    cancel();
    const was = held;
    held = false;
    if (was) { swallow = true; h.onRelease(); }
    return was;
  };
  const moved = (x: number, y: number) => { if (timer && Math.hypot(x - from.x, y - from.y) > SLOP_PX) cancel(); };

  el.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) { cancel(); return; }
    startedAt = e.timeStamp;
    begin(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    // A phone busy drawing can run the timer before it delivers moves that came earlier: that was a pan
    const t = e.touches[0];
    if (held && e.timeStamp - startedAt < PIN_HOLD_MS && Math.hypot(t.clientX - from.x, t.clientY - from.y) > SLOP_PX) { held = false; h.onRelease(); }
    if (held) { e.preventDefault(); e.stopPropagation(); return; }     // the map stays put under the card
    if (e.touches.length !== 1) cancel();
    else moved(t.clientX, t.clientY);
  }, { passive: false });
  // The map still hears the finger lift (its gestures count fingers); no tap follows it
  el.addEventListener("touchend", (e) => { if (end()) e.preventDefault(); }, { passive: false });
  el.addEventListener("touchcancel", () => void end());

  el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    begin(e.clientX, e.clientY);
    const move = (ev: MouseEvent) => { if (held) ev.stopPropagation(); else moved(ev.clientX, ev.clientY); };
    const up = () => { window.removeEventListener("mousemove", move, true); window.removeEventListener("mouseup", up, true); end(); };
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", up, true);
  });
  el.addEventListener("click", (e) => {
    if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); }
  });
  el.addEventListener("contextmenu", (e) => e.preventDefault());       // Android's long-press menu
  if (h.onKey) {
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); h.onKey!(); }
    });
  }
}

/** Did this map event start on a catch pin? */
export const onCatchPin = (e: { originalEvent?: Event }) =>
  !!(e.originalEvent?.target as HTMLElement | null)?.closest?.(".catch-pin-container");
