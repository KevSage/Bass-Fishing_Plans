import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachPinHold, PIN_HOLD_MS } from "./pin-hold";

/** Just enough of an element: listeners, and events that remember what was done to them. */
function pin() {
  const on = new Map<string, ((e: any) => void)[]>();
  const el = { addEventListener: (k: string, f: any) => on.set(k, [...(on.get(k) || []), f]), setAttribute() {}, tabIndex: -1 } as unknown as HTMLElement;
  const send = (k: string, e: any = {}) => {
    const ev = { stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...e };
    (on.get(k) || []).forEach((f) => f(ev));
    return ev;
  };
  const log: string[] = [];
  attachPinHold(el, { onHold: () => log.push("show"), onRelease: () => log.push("hide"), onKey: () => log.push("open") });
  const at = (x: number, y: number, n = 1) => ({ timeStamp: Date.now(), touches: Array.from({ length: n }, () => ({ clientX: x, clientY: y })) });
  return { send, log, at };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("catch pins", () => {
  it("show on a hold, and hide on letting go", () => {
    const p = pin();
    p.send("touchstart", p.at(50, 50));
    vi.advanceTimersByTime(PIN_HOLD_MS);
    expect(p.log).toEqual(["show"]);
    expect(p.send("touchmove", p.at(80, 90))).toMatchObject({ prevented: true, stopped: true });   // the map doesn't pan under it
    expect(p.send("touchend")).toMatchObject({ prevented: true, stopped: false });
    expect(p.log).toEqual(["show", "hide"]);
  });
  it("let a tap through to the map", () => {
    const p = pin();
    p.send("touchstart", p.at(50, 50));
    vi.advanceTimersByTime(90);
    expect(p.send("touchend")).toMatchObject({ prevented: false, stopped: false });
    expect(p.send("click")).toMatchObject({ prevented: false, stopped: false });
    vi.advanceTimersByTime(1000);
    expect(p.log).toEqual([]);
  });
  it("stay shut when the finger was panning or pinching", () => {
    const p = pin();
    p.send("touchstart", p.at(50, 50));
    p.send("touchmove", p.at(65, 50));
    vi.advanceTimersByTime(1000);
    p.send("touchend");
    p.send("touchstart", p.at(50, 50));
    p.send("touchstart", p.at(50, 50, 2));
    vi.advanceTimersByTime(1000);
    expect(p.log).toEqual([]);
  });
  it("treat a move that came before the hold as a pan, even when it's delivered late", () => {
    const p = pin();
    p.send("touchstart", p.at(50, 50));
    const early = { ...p.at(80, 50), timeStamp: Date.now() + 100 };
    vi.advanceTimersByTime(PIN_HOLD_MS);
    expect(p.send("touchmove", early)).toMatchObject({ prevented: false, stopped: false });
    expect(p.send("touchend")).toMatchObject({ prevented: false });
    expect(p.log).toEqual(["show", "hide"]);
  });
  it("hide if the phone takes the touch away, and open from the keyboard", () => {
    const p = pin();
    p.send("touchstart", p.at(50, 50));
    vi.advanceTimersByTime(PIN_HOLD_MS);
    p.send("touchcancel");
    p.send("keydown", { key: "Enter" });
    expect(p.log).toEqual(["show", "hide", "open"]);
  });
});
