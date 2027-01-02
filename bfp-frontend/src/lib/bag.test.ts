import { describe, expect, it } from "vitest";
import type { CatchEntry } from "@/components/CatchLog";
import { bagOf, bestBag, bestFive, inches, isBest, longestRecords, quarterDown, sizeText } from "./bag";

let n = 0;
const c = (p: Partial<CatchEntry> & { day?: string }) => ({ id: `c${++n}`, species: "largemouth", lakeName: "Lanier", caughtAt: `${p.day || "2026-05-01"}T12:00:00`, ...p }) as CatchEntry;
const len = (...xs: number[]) => xs.map((length) => c({ length }));
const byLen = { by: "length" as const, count: 5, minIn: 0 };
const byLb = { by: "weight" as const, count: 5, minIn: 0 };

describe("lengths", () => {
  it("rounds down to the quarter, never up, and keeps an exact quarter", () => {
    expect([18.24, 18.25, 18.49, 18.99, 18.3].map(quarterDown)).toEqual([18, 18.25, 18.25, 18.75, 18.25]);
  });
  it("reads as an angler says it", () => {
    expect([18, 18.25, 18.5, 18.75, 18.3].map(inches)).toEqual(["18 in", "18¼ in", "18½ in", "18¾ in", "18.3 in"]);
    expect(sizeText({ weight: 4.5, length: 20 })).toBe("4.50 lb");
    expect(sizeText({ weight: 4.5, length: 20 }, "length")).toBe("20 in");
    expect(sizeText({ length: 20 })).toBe("20 in");
    expect(sizeText({ weight: 0 })).toBeNull();
  });
});

describe("bag", () => {
  it("is the best five, and says what the next fish has to beat", () => {
    const b = bagOf(len(14, 18.3, 12, 20, 16.5, 15), byLen);
    expect(b.fish.map((f) => f.size)).toEqual([20, 18.25, 16.5, 15, 14]);
    expect(b.total).toBe(83.75);
    expect(b.toBeat).toBe(14);
  });
  it("isn't full until it has five sized fish", () => {
    const b = bagOf([...len(14, 15), c({ weight: 3 })], byLen);
    expect(b).toMatchObject({ full: false, toBeat: null, unsized: 1 });
  });
  it("leaves out fish under the minimum, in either unit, but never guesses about one you didn't measure", () => {
    const list = [c({ length: 11.9, weight: 1 }), c({ length: 12, weight: 1.2 }), c({ weight: 2 })];
    expect(bagOf(list, { ...byLen, minIn: 12 })).toMatchObject({ total: 12, short: 1, unsized: 1 });
    expect(bagOf(list, { ...byLb, minIn: 12 }).total).toBeCloseTo(3.2);
    expect(bagOf(list, { ...byLb, minIn: 12 }).unmeasured).toBe(1);        // counted, and marked
    expect([bagOf(list, byLb).unmeasured, bagOf(list, { ...byLen, minIn: 12 }).unmeasured]).toEqual([0, 0]);
  });
  it("best five in words", () => {
    expect(bestFive(len(14, 15.25), "length")).toBe("29¼ in");
    expect(bestFive(len(14), "weight")).toBeNull();
  });
  it("your best bag is one day on one water", () => {
    const list = [c({ weight: 3 }), c({ weight: 4 }), c({ weight: 5, lakeName: "Allatoona" }), c({ weight: 2, day: "2026-06-01" }), c({ weight: 6, day: "2026-06-01" })];
    expect(bestBag(list, byLb)).toMatchObject({ total: 8, date: "2026-06-01", lake: "Lanier" });
    expect(bestBag(list, byLb, (e) => e.caughtAt.startsWith("2026-06"))).toMatchObject({ total: 7 });
    expect(bestBag([c({ weight: 9 })], byLb)).toBeNull();
  });
});

describe("longest", () => {
  it("is kept per species, and the first fish doesn't count as a best", () => {
    const a = c({ length: 18 }), b = c({ length: 21.25, day: "2026-05-02" }), s = c({ length: 16, species: "spotted" });
    expect(longestRecords([a, b, s]).map((r) => r.catch.id)).toEqual([b.id, s.id]);
    expect(isBest(b, [a, b, s], "length")).toBe(true);
    expect(isBest(a, [a, b, s], "length")).toBe(false);
    expect(isBest(s, [a, b, s], "length")).toBe(false);
  });
  it("the earlier fish keeps a tied best", () => {
    const a = c({ length: 20 }), b = c({ length: 20, day: "2026-05-02" });
    expect([isBest(a, [a, b], "length"), isBest(b, [a, b], "length")]).toEqual([true, false]);
  });
});
