import { describe, expect, it } from "vitest";
import { finished, fresh, QUIET, raised, resolved, shownAlert, type AlertKind, type Raised } from "./alerts";

let n = 0;
const a = (id: string, kind: AlertKind, at = 0): Raised => ({ id, kind, title: id, n: ++n, at });
const put = (...xs: Raised[]) => xs.reduce(raised, QUIET);

describe("alerts", () => {
  it("shows one at a time, the more important first", () => {
    expect(shownAlert(put(a("note", "note"), a("fish", "saved")))?.id).toBe("fish");
    const s = put(a("record", "record"), a("check", "note"));
    expect(shownAlert(s)?.id).toBe("record");
    expect(shownAlert(finished(s, s.now!.n, 4200))?.id).toBe("check");
  });
  it("the same thing twice is one message", () => {
    const s = put(a("fish", "saved"), a("fish", "record"));
    expect([shownAlert(s)?.kind, s.next]).toEqual(["record", null]);
  });
  it("a failure covers a save and stays; the save comes back only while it's news", () => {
    const s = put(a("fish", "saved", 0), a("spot", "failed", 100));
    expect(shownAlert(finished(s, s.failed[0].n, 9000))?.id).toBe("spot");
    expect(shownAlert(resolved(s, "spot", 5000))?.id).toBe("fish");
    expect(shownAlert(resolved(s, "spot", 7000))).toBeNull();
  });
  it("retrying replaces its own failure, never stacks", () => {
    expect(put(a("spot", "failed"), a("spot", "failed")).failed).toHaveLength(1);
    const two = put(a("spot", "failed"), a("water", "failed"));
    expect(shownAlert(resolved(two, "water", 1))?.id).toBe("spot");
  });
  it("only the latest waits, and not past 6 seconds", () => {
    const s = put(a("x", "blocked", 0), a("one", "saved", 100), a("two", "saved", 200));
    expect(s.next?.id).toBe("two");
    expect(shownAlert(finished(s, s.now!.n, 7000))).toBeNull();
  });
  it("a message no screen showed is dropped, and never blocks the next", () => {
    expect(shownAlert(fresh(put(a("fish", "saved", 0)), 6001))).toBeNull();
    expect(shownAlert(put(a("old", "blocked", 0), a("new", "note", 60000)))?.id).toBe("new");
  });
});
