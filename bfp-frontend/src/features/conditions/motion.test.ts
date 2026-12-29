import { describe, expect, it } from "vitest";
import { hourMinutes, hourScene, moonLitPath, motionFor, rangeBar } from "./motion";

const day = { nowMin: 13 * 60, sunrise: 7 * 60 + 40, sunset: 17 * 60 + 30 };

describe("conditions motion comes from real readings", () => {
  it("rain only when it's raining, never for a chance of rain", () => {
    expect(motionFor({ ...day, sky: "Clouds", cloud: 80 }, "overcast").rain).toBe(0);
    expect(motionFor({ ...day, sky: "Rain", rainMm: 0 }, "rain").rain).toBeCloseTo(0.5);
    expect(motionFor({ ...day, sky: "Clouds", rainMm: 6 }, "rain").rain).toBeGreaterThan(0.8);
    expect(motionFor({ ...day, sky: "Thunderstorm" }, "storm").rain).toBe(0.9);
  });
  it("mist from fog or low visibility; wind as given; warm path at sunset; night dims", () => {
    expect(motionFor({ ...day, sky: "Mist" }, "fog").mist).toBeCloseTo(0.7);
    expect(motionFor({ ...day, sky: "Clear", visibilityMi: 1.5 }, "clear_day").mist).toBeCloseTo(0.5);
    expect(motionFor({ ...day, sky: "Clear", visibilityMi: 10 }, "clear_day").mist).toBe(0);
    expect(motionFor({ ...day, wind: 14 }, "windy").wind).toBe(14);
    expect(motionFor({ ...day }, "sunset").warm).toBe(true);
    const n = motionFor({ ...day, nowMin: 22 * 60 }, "clear_night");
    expect([n.night, n.glint]).toEqual([true, 0.35]);
  });
  it("hour scenes for Play day", () => {
    expect(hourMinutes({ time: "3 PM", temp: 50, wind: 5, pop: 0 }, 0)).toBe(900);
    expect(hourMinutes({ t: 1766941200, time: "x", temp: 50, wind: 5, pop: 0 }, -18000)).toBe(12 * 60);
    expect(hourScene({ time: "10 PM", temp: 44, wind: 4, pop: 10, description: "clear sky" }, 0, day.sunrise, day.sunset).scene).toBe("clear_night");
    expect(hourScene({ time: "1 PM", temp: 50, wind: 6, pop: 80, rain_mm: 2, description: "moderate rain" }, 0, day.sunrise, day.sunset).motion.rain).toBeGreaterThan(0.4);
  });
  it("moon disc and week range bars", () => {
    expect(moonLitPath(0)).toBe("");
    expect(moonLitPath(0.5)).toMatch(/^M /);
    expect(rangeBar(40, 60, 30, 70)).toEqual({ left: 0.25, width: 0.5 });
  });
});
