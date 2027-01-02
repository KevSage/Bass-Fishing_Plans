import { describe, expect, it } from "vitest";
import { fromTyped, lbOz, lbOzDash, lbOzTotal, sumWeights, toTyped, weightParts } from "./weight";

describe("weights", () => {
  it("read in pounds and ounces", () => {
    expect([2.1, 2.0625, 5.25, 2, 2.99, 0.75, 6.8, 0.01].map(lbOz)).toEqual(["2 lb 2 oz", "2 lb 1 oz", "5 lb 4 oz", "2 lb", "3 lb", "12 oz", "6 lb 13 oz", "1 oz"]);
    expect([2.125, 5, 0.75].map(lbOzDash)).toEqual(["2-2", "5-0", "0-12"]);
    expect(weightParts(12.9375)).toEqual([{ n: "12", u: "lb" }, { n: "15", u: "oz" }]);
  });
  it("every ounce survives being stored to two places", () => {
    for (let t = 1; t < 16 * 25; t++) {
      const typed = { lb: String(Math.floor(t / 16)), oz: String(t % 16) };
      expect(toTyped(fromTyped(typed.lb, typed.oz))).toEqual(typed);
    }
  });
  it("2 and 1 is 2 lb 1 oz, 2 and 10 is 2 lb 10 oz, and a point means a decimal scale", () => {
    expect([fromTyped("2", "1"), fromTyped("2", "10"), fromTyped("2.10", ""), fromTyped("2.1", "9")].map((w) => lbOz(Number(w)))).toEqual(["2 lb 1 oz", "2 lb 10 oz", "2 lb 2 oz", "2 lb 2 oz"]);
    expect([fromTyped("", ""), fromTyped("0", ""), fromTyped("", "12"), fromTyped(".", "")]).toEqual(["", "", "0.75", ""]);
  });
  it("a season's total drops the ounces", () => expect([99.5, 205.75].map(lbOzTotal)).toEqual(["99 lb 8 oz", "206 lb"]));
  it("a total is the sum of the fish as shown", () => expect(lbOz(sumWeights([2.1, 2.1, 2.1, 2.1, 2.1]))).toBe("10 lb 10 oz"));
});
