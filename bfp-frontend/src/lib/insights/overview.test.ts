import { describe, expect, it } from "vitest";
import type { CatchEntry } from "@/components/CatchLog";
import { DEFAULT_RULES } from "@/lib/bag";
import { countOutings } from "./engine";
import { busiestOuting } from "./similar";
import { countText, daysOf, goalOf, joinAnswers, missingText, recordRows, topicAnswer } from "./overview";

let n = 0;
const c = (o: Partial<CatchEntry> = {}): CatchEntry => ({ id: `c${n++}`, lakeName: "Bull Sluice", lakeKey: "bull", species: "largemouth", caughtAt: "2026-03-01T08:00:00", weight: 0, ...o } as CatchEntry);
const many = (k: number, o: Partial<CatchEntry> = {}) => Array.from({ length: k }, () => c(o));

describe("days", () => {
  it("one date on two lakes is one day, in Overview and in Patterns", () => {
    const list = [c(), c({ lakeKey: "oconee", lakeName: "Oconee" })];
    expect(daysOf(list)).toBe(1);
    expect(countOutings(list, "day")).toBe(1);
  });
});

describe("goal bar", () => {
  it("shows only Century Club, over the whole log, within reach", () => {
    expect(goalOf(many(91), null, "all")).toEqual({ have: 91, goal: 100 });
    expect(goalOf(many(3), null, "all")).toBeNull();
    expect(goalOf(many(100), null, "all")).toBeNull();
    expect(goalOf(many(91), "bull", "all")).toBeNull();
    expect(goalOf(many(91), null, "year")).toBeNull();
  });
});

describe("records", () => {
  const kinds = (l: CatchEntry[]) => recordRows(l, DEFAULT_RULES).map((r) => r.kind);
  it("one fish a day repeats nothing: no best day, no best bag", () => {
    expect(kinds([c({ weight: 4.3 }), c({ weight: 3, caughtAt: "2026-03-02T08:00:00" }), c({ length: 18.25, caughtAt: "2026-03-03T08:00:00" })])).toEqual(["species", "longest"]);
  });
  it("a bag of the same fish as the best day isn't said twice", () => {
    expect(kinds([c({ weight: 4 }), c({ weight: 3 })])).toEqual(["species", "day"]);
  });
  it("more fish than the bag holds: both", () => {
    expect(kinds([4, 3, 3, 2, 2, 1].map((weight) => c({ weight })))).toEqual(["species", "day", "bag"]);
  });
  it("nothing weighed or measured: no rows", () => expect(kinds(many(4))).toEqual([]));
});

describe("topic answers", () => {
  it("counts only catches with a value and reports the rest", () => {
    const a = topicAnswer([...many(3, { waterTemp: 54 }), c({ waterTemp: 61 }), c()], "water")!;
    expect([a.answer, countText(a), a.missing]).toEqual(["52–58°F", "3 of 4", 1]);
  });
  it("shows ties as ties", () => {
    const a = topicAnswer([c({ windSpeed: 2 }), c({ windSpeed: 7 })], "wind")!;
    expect([a.answer, countText(a)]).toEqual(["0–4 & 5–9 mph", "1 each of 2"]);
    expect(topicAnswer([c({ windSpeed: 2 }), c({ windSpeed: 7 }), c({ windSpeed: 12 })], "wind")!.answer).toBe("3-way tie");
  });
  it("is null when no catch has a value", () => expect(topicAnswer(many(2), "pressure")).toBeNull());
  it("writes a shared unit once, and only when it is shared", () => {
    expect(joinAnswers(["2–2½ lb", "2½–3 lb"])).toBe("2–2½ & 2½–3 lb");
    expect(joinAnswers(["10–14 mph", "15 mph and up"])).toBe("10–14 mph & 15 mph and up");
    expect(joinAnswers(["Jerkbait", "Popper"])).toBe("Jerkbait & Popper");
  });
  it("says what is missing", () => {
    expect(missingText(5, "lure")).toBe("5 catches have no lure logged.");
    expect(missingText(1, "water")).toBe("1 catch has no water reading.");
    expect(missingText(0, "lure")).toBeNull();
  });
});

describe("one-day check", () => {
  it("counts every trip that ties", () => {
    const on = (d: string) => many(2, { caughtAt: `2026-03-${d}T08:00:00` });
    expect(busiestOuting([...on("01"), ...on("02"), ...on("03")])!.ties).toBe(2);
    expect(busiestOuting([...on("01"), c({ caughtAt: "2026-03-02T08:00:00" })])!.ties).toBe(0);
  });
});
