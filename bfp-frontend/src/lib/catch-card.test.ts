import { describe, expect, it } from "vitest";
import { cardText, skyIcon, wrapWords, type CardFacts } from "./catch-card";

const f: CardFacts = { weight: 6.8, length: null, species: "Largemouth bass", record: "Personal best", day: "Aug 30", lake: "Hard Labor Creek Reservoir",
  lure: "Mid-Depth Crankbait", finish: "Crawfish", example: true, air: 68, windDir: "NNE", wind: 5, pressureIn: 30.03, sky: "clear" };

describe("catch card words", () => {
  it("reads as approved", () => {
    expect(cardText(f, true)).toEqual({ size: [{ n: "6", u: "lb" }, { n: "13", u: "oz" }], species: "Largemouth bass", day: "Aug 30", lake: "Hard Labor Creek Reservoir", conditions: [
      { kind: "air", label: "Air", value: "68°F" }, { kind: "wind", label: "Wind", value: "NNE 5 mph" }, { kind: "pressure", label: "Pressure", value: "30.03 inHg" }, { kind: "sky", label: "Sky", value: "Clear" }] });
  });
  it("keeps the lake off unless it's on", () => expect(cardText(f, false).lake).toBeNull());
  it("leads with weight, then length, then the fish", () => {
    expect(cardText({ ...f, length: 20.25 }, false)).toMatchObject({ size: [{ n: "6", u: "lb" }, { n: "13", u: "oz" }], species: "Largemouth bass · 20¼ in" });
    expect(cardText({ ...f, weight: null, length: 18.25 }, false)).toMatchObject({ size: [{ n: "18¼", u: "in" }], species: "Largemouth bass" });
    expect(cardText({ ...f, weight: null }, false)).toMatchObject({ size: [{ n: "Largemouth bass", u: "" }], species: null });
  });
  it("keeps a real zero and leaves out what's missing", () => {
    expect(cardText({ ...f, air: 0, windDir: null, wind: 0, pressureIn: null, sky: null }, false).conditions.map((c) => c.value)).toEqual(["0°F", "0 mph"]);
    expect(cardText({ ...f, air: null, wind: null, pressureIn: null, sky: null }, false).conditions).toEqual([]);
  });
  it("wraps a long name and shortens only when it must", () => {
    const m = (s: string) => s.length;
    expect(wrapWords(m, "Aug 30 · Hard Labor Creek Reservoir", 20, 2)).toEqual(["Aug 30 · Hard Labor", "Creek Reservoir"]);
    expect(wrapWords(m, "one two three four five six", 8, 2)).toEqual(["one two", "three f…".slice(0, 5) + "…"]);
  });
  it("picks a sky", () => expect(["Clear", "Partly cloudy", "Overcast", "Light rain"].map(skyIcon)).toEqual(["sun", "partly", "cloud", "rain"]));
});
