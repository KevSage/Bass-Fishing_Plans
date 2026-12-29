import { describe, expect, it } from "vitest";
import { compass, moonName, sceneFor, series, sunProgress, waterTrend } from "./conditions-view";

const day = { nowMin: 13 * 60, sunrise: 7 * 60 + 41, sunset: 17 * 60 + 33 };

describe("scene", () => {
  it("daylight first, then real precipitation, visibility, cloud, wind", () => {
    expect(sceneFor({ ...day, sky: "Clear", cloud: 5 })).toBe("clear_day");
    expect(sceneFor({ ...day, sky: "Clouds", cloud: 50 })).toBe("partly_cloudy");
    expect(sceneFor({ ...day, sky: "Clouds", cloud: 95, tempF: 55 })).toBe("overcast");
    expect(sceneFor({ ...day, sky: "Clouds", cloud: 95, tempF: 34 })).toBe("overcast_cold");
    expect(sceneFor({ ...day, sky: "Rain", cloud: 95 })).toBe("rain");
    expect(sceneFor({ ...day, sky: "Thunderstorm" })).toBe("storm");
    expect(sceneFor({ ...day, sky: "Mist" })).toBe("fog");
    expect(sceneFor({ ...day, sky: "Clear", cloud: 10, wind: 22 })).toBe("windy");
    expect(sceneFor({ ...day, nowMin: 7 * 60 + 50, sky: "Clear" })).toBe("sunrise");
    expect(sceneFor({ ...day, nowMin: 17 * 60 + 40, sky: "Clouds", cloud: 40 })).toBe("sunset");
    expect(sceneFor({ ...day, nowMin: 22 * 60, sky: "Clear" })).toBe("clear_night");
    expect(sceneFor({ ...day, nowMin: 22 * 60, sky: "Rain" })).toBe("night_rain");
  });
  it("a chance of rain alone never shows rain", () => {
    expect(sceneFor({ ...day, sky: "Clouds", cloud: 60, rainMm: 0 })).toBe("partly_cloudy");
    expect(sceneFor({ ...day, sky: "Clouds", cloud: 60, rainMm: 0.6 })).toBe("rain");
  });
});

describe("conditions helpers", () => {
  it("moon, sun arc, compass", () => {
    expect(moonName(0.5)).toBe("Full moon");
    expect(moonName("0.86")).toBe("Waning crescent");
    expect(moonName(null)).toBeNull();
    expect(sunProgress(day.nowMin, day.sunrise, day.sunset)).toBeCloseTo((780 - 461) / (1053 - 461));
    expect(sunProgress(23 * 60, day.sunrise, day.sunset)).toBeNull();
    expect(compass(315)).toBe("NW");
  });
  it("graph series keep gaps as gaps", () => {
    const hours = [{ time: "1 PM", temp: 48, wind: 9, gust: 12, pop: 20, pressure_mb: 1017 },
      { time: "2 PM", temp: 49, wind: 10, gust: null, pop: 0, pressure_mb: null }];
    expect(series(hours, "pressure").map((p) => p.value)).toEqual([30.03, null]);
    expect(series(hours, "wind")[0].extra).toBe("gusts 12");
  });
  it("water trend", () => {
    const r = [{ at: "2026-12-28T09:15:00-05:00", water_temp_f: 53 }, { at: "2026-12-28T13:15:00-05:00", water_temp_f: 51 }];
    expect(waterTrend(r)!.text).toBe("Down 2°F in 4 hours");
    expect(waterTrend(r.slice(0, 1))).toBeNull();
  });
});
