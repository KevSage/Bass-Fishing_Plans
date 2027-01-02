import { describe, expect, it } from "vitest";
import type { CatchEntry } from "@/components/CatchLog";
import { catchAlert, recordLine } from "./catch-alert";

let n = 0;
const c = (p: Partial<CatchEntry> & { day?: string }) => ({ id: `c${++n}`, species: "largemouth", lakeName: "Lanier", caughtAt: `${p.day || "2026-05-01"}T12:00:00`, ...p }) as CatchEntry;
const byLb = { by: "weight" as const, count: 5, minIn: 0 }, byLen = { ...byLb, by: "length" as const };
const now = { day: "2027-01-01" };

describe("what a saved fish says", () => {
  it("its size, as it was measured", () => {
    expect(catchAlert(c({ weight: 2.5 }), [], byLb)).toMatchObject({ kind: "saved", title: "Catch saved · 2 lb 8 oz" });
    expect(catchAlert(c({ length: 18.25 }), [], byLb).title).toBe("Catch saved · 18¼ in");
    expect(catchAlert(c({}), [], byLb).title).toBe("Catch saved");
  });
  it("without signal it's on the phone, and a record is still a record", () => {
    expect(catchAlert(c({ weight: 2.5, isOffline: true }), [], byLb)).toMatchObject({ kind: "local", title: "Saved on this phone · 2 lb 8 oz" });
    expect(catchAlert(c({ length: 21, isOffline: true }), [c({ length: 20 })], byLb)).toMatchObject({ kind: "record", sub: "Saved on this phone" });
  });
  it("a record needs something to beat, and a tie beats nothing", () => {
    expect(recordLine(c({ length: 20 }), [], byLen)).toBeNull();
    expect(recordLine(c({ length: 20 }), [c({ length: 20 })], byLen)).toBeNull();
    expect(recordLine(c({ length: 21.25 }), [c({ length: 20 })], byLen)).toBe("Your longest yet · 21¼ in");
    expect(recordLine(c({ weight: 5.2 }), [c({ weight: 4 })], byLen)).toBe("Your heaviest yet · 5 lb 3 oz");
  });
  it("says which kind when a bigger fish of another kind stands", () => {
    expect(recordLine(c({ length: 17, species: "spotted" }), [c({ length: 16, species: "spotted" }), c({ length: 21 })], byLen)).toMatch(/^Your longest spotted.* yet · 17 in$/);
  });
  it("a best bag beats another day's, by the rules you're using", () => {
    const old = [c({ length: 15, weight: 2 }), c({ length: 16, weight: 2.5 }), c({ length: 20, weight: 4 })];      // 51 in
    const today = [c({ length: 18, ...now }), c({ length: 17, ...now })];                                       // 35 in
    expect(recordLine(c({ length: 16, ...now }), [...old, ...today], byLen)).toBeNull();                       // 51 in: a tie
    expect(recordLine(c({ length: 17, ...now }), [...old, ...today], byLen)).toBe("New best bag · 52 in");
    expect(recordLine(c({ length: 17, ...now }), [...old, ...today], { ...byLen, minIn: 18 })).toBeNull();
    expect(recordLine(c({ length: 17, ...now }), today, byLen)).toBeNull();                                    // nothing to beat yet
  });
});
