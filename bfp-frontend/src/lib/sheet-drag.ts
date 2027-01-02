// src/lib/sheet-drag.ts
//
// Every sheet drags closed (Kevin, Jan 1: "you can only close it from the X"). One listener for the
// whole app: a downward drag on a .c2-sheet / .c2-fsheet, once its content is scrolled to the top,
// moves the sheet with the finger; released past CLOSE_PX (or flicked), it closes the way a tap
// on the backdrop does, else it springs back. Sideways swipes, inputs, sliders and anything
// marked data-no-sheet-drag are left alone.

const SHEETS = ".c2-sheet, .c2-fsheet";
const BACKDROPS = ".c2-sheet-backdrop, .c2-fsheet-backdrop";
const SKIP = "input, textarea, select, [role=slider], [contenteditable=true], [data-no-sheet-drag]";
export const START_PX = 8;
export const CLOSE_PX = 90;
export const FLICK_PX_PER_MS = 0.6;

/** Whether a release closes the sheet. Pure. */
export function releaseCloses(dy: number, velocity: number): boolean {
  return dy >= CLOSE_PX || (dy > 24 && velocity >= FLICK_PX_PER_MS);
}

type Drag = { sheet: HTMLElement; x: number; y: number; lastY: number; lastT: number; v: number; on: boolean; dead: boolean };

function closer(sheet: HTMLElement): (() => void) | null {
  const back = sheet.parentElement;
  if (back && back.matches(BACKDROPS)) return () => back.click();
  const x = sheet.querySelector<HTMLElement>('button[aria-label="Close"]');
  return x ? () => x.click() : null;
}

let installed = false;
export function installSheetDrag(doc: Document = document): void {
  if (installed) return;
  installed = true;
  let d: Drag | null = null;

  doc.addEventListener("touchstart", (e) => {
    d = null;
    if (e.touches.length !== 1) return;
    const t = e.target as Element | null;
    const sheet = t?.closest?.(SHEETS) as HTMLElement | null;
    if (!sheet || t!.closest(SKIP) || !closer(sheet)) return;
    // Only from the top of the content (a scrolled sheet scrolls first), and not inside a scroller
    // of its own that isn't at its top
    let el: Element | null = t;
    while (el && el !== sheet.parentElement) {
      if ((el as HTMLElement).scrollTop > 0) return;
      el = el.parentElement;
    }
    const p = e.touches[0];
    d = { sheet, x: p.clientX, y: p.clientY, lastY: p.clientY, lastT: e.timeStamp, v: 0, on: false, dead: false };
  }, { passive: true, capture: true });

  doc.addEventListener("touchmove", (e) => {
    if (!d || d.dead) return;
    const p = e.touches[0];
    const dx = p.clientX - d.x, dy = p.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < START_PX && Math.abs(dy) < START_PX) return;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) { d.dead = true; return; }   // scrolling up or swiping sideways
      d.on = true;
      d.sheet.style.transition = "none";
    }
    e.preventDefault();
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.v = (p.clientY - d.lastY) / dt;
    d.lastY = p.clientY;
    d.lastT = e.timeStamp;
    d.sheet.style.transform = `translateY(${Math.max(0, dy - START_PX)}px)`;
  }, { passive: false, capture: true });

  const end = () => {
    const g = d;
    d = null;
    if (!g || !g.on) return;
    const dy = g.lastY - g.y - START_PX;
    const sheet = g.sheet;
    sheet.style.transition = "transform 200ms ease-out";
    if (releaseCloses(dy, g.v)) {
      const close = closer(sheet);
      sheet.style.transform = "translateY(100%)";
      setTimeout(() => {
        close?.();
        sheet.style.transform = "";   // if the sheet stays (e.g. it refused to close), put it back
        sheet.style.transition = "";
      }, 180);
    } else {
      sheet.style.transform = "";
      setTimeout(() => { sheet.style.transition = ""; }, 220);
    }
  };
  doc.addEventListener("touchend", end, { capture: true });
  doc.addEventListener("touchcancel", end, { capture: true });
}
