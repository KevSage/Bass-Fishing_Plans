// src/features/conditions/conditions-view.ts
/**
 * Conditions Pro (Clarity 2.0), the pure parts: which illustrated scene to show, the graph
 * series, the water-temperature trend, the moon's name and the sun's arc. Tested.
 *
 * Scenes are illustrations, never a view of the named lake. Order (agreed Dec 28): day or
 * night first, then actual precipitation, visibility, cloud and wind. A chance of rain alone
 * never shows rain. Night uses a neutral sky (moon visibility isn't known).
 */

export type Scene =
  | "clear_day" | "partly_cloudy" | "overcast" | "overcast_cold" | "windy" | "rain" | "storm" | "snow" | "fog"
  | "sunrise" | "sunset" | "twilight" | "clear_night" | "night_rain";

export const sceneUrl = (s: Scene) => `/images/scenes/${s}.jpg`;

export type SceneInput = {
  nowMin: number;                 // lake-local minutes since midnight
  sunrise: number | null;
  sunset: number | null;
  sky?: string | null;            // provider's main description ("Rain", "Clouds", "Thunderstorm"...)
  cloud?: number | null;          // %
  wind?: number | null;           // mph
  rainMm?: number | null;         // actual amount over the last hour
  visibilityMi?: number | null;
  tempF?: number | null;
};

export function sceneFor(x: SceneInput): Scene {
  const sky = (x.sky || "").toLowerCase();
  const storm = /thunder|storm/.test(sky);
  const raining = storm || /rain|drizzle|shower/.test(sky) || (x.rainMm ?? 0) >= 0.2;
  const snowing = /snow|sleet/.test(sky);
  const foggy = /fog|mist|haze|smoke/.test(sky) || (x.visibilityMi != null && x.visibilityMi < 2);
  const cloud = x.cloud ?? 50;

  if (x.sunrise != null && x.sunset != null) {
    const m = x.nowMin, r = x.sunrise, s = x.sunset;
    const night = m < r - 45 || m > s + 45;
    if (night) return raining ? "night_rain" : "clear_night";
    if (!raining && !snowing && !foggy) {
      if (Math.abs(m - r) <= 30) return "sunrise";
      if (Math.abs(m - s) <= 30) return "sunset";
      if (m < r - 30 || m > s + 30) return "twilight";
    }
  }
  if (storm) return "storm";
  if (snowing) return "snow";
  if (raining) return "rain";
  if (foggy) return "fog";
  if ((x.wind ?? 0) >= 18 && cloud < 70) return "windy";
  if (cloud >= 85) return (x.tempF ?? 60) < 40 ? "overcast_cold" : "overcast";
  if (cloud >= 30) return "partly_cloudy";
  return "clear_day";
}

/** The provider's 0–1 moon phase as a name (0 and 1 new, 0.25 first quarter, 0.5 full, 0.75 last quarter). */
export function moonName(phase: number | string | null | undefined): string | null {
  const p = typeof phase === "string" ? parseFloat(phase) : phase;
  if (p == null || Number.isNaN(p)) return null;
  const x = ((p % 1) + 1) % 1;
  if (x < 0.03 || x > 0.97) return "New moon";
  if (x < 0.22) return "Waxing crescent";
  if (x < 0.28) return "First quarter";
  if (x < 0.47) return "Waxing gibbous";
  if (x < 0.53) return "Full moon";
  if (x < 0.72) return "Waning gibbous";
  if (x < 0.78) return "Last quarter";
  return "Waning crescent";
}

export type Hour = { t?: number; time: string; temp: number; wind: number; gust?: number | null; pop: number;
  rain_mm?: number | null; pressure_mb?: number | null; description?: string };
export type Metric = "air" | "wind" | "rain" | "pressure";
export type Point = { t: number | null; label: string; value: number | null; extra?: string | null };

export const inHg = (mb: number) => Math.round(mb * 0.02953 * 100) / 100;

/** The next `hours` samples for one metric. Missing values stay missing (gaps, not zeros). */
export function series(hourly: Hour[], metric: Metric, hours = 24): Point[] {
  return hourly.slice(0, hours).map((h) => {
    switch (metric) {
      case "air": return { t: h.t ?? null, label: h.time, value: h.temp ?? null };
      case "wind": return { t: h.t ?? null, label: h.time, value: h.wind ?? null, extra: h.gust != null ? `gusts ${h.gust}` : null };
      case "rain": return { t: h.t ?? null, label: h.time, value: h.pop ?? null,
        extra: h.rain_mm ? `${Math.round(h.rain_mm * 0.03937 * 100) / 100} in` : null };
      case "pressure": return { t: h.t ?? null, label: h.time, value: h.pressure_mb != null ? inHg(h.pressure_mb) : null };
    }
  });
}

export const UNIT: Record<Metric, string> = { air: "°F", wind: "mph", rain: "%", pressure: "inHg" };

/** "Down 0.7°F in 4 hours" from the gauge's readings (oldest first). Null under 2 readings. */
export function waterTrend(readings: { at: string; water_temp_f: number }[]): { delta: number; hours: number; text: string } | null {
  if (!readings || readings.length < 2) return null;
  const a = readings[0], b = readings[readings.length - 1];
  const hours = Math.max(1, Math.round((new Date(b.at).getTime() - new Date(a.at).getTime()) / 3600000));
  const delta = Math.round((b.water_temp_f - a.water_temp_f) * 10) / 10;
  const text = Math.abs(delta) < 0.3 ? `Steady over ${hours} hours`
    : `${delta > 0 ? "Up" : "Down"} ${Math.abs(delta)}°F in ${hours} hour${hours === 1 ? "" : "s"}`;
  return { delta, hours, text };
}

/** What a water-temperature trend means for bass, plainly. */
export function waterMeaning(tempF: number | null | undefined, delta: number | null): string {
  if (tempF == null) return "Water temperature isn't known here.";
  const cold = tempF < 55;
  if (delta != null && delta <= -1) return cold ? "Cooling cold water can shorten feeding windows. Try longer pauses and slower baits." : "Cooling water can push bass a little deeper or tighter to cover.";
  if (delta != null && delta >= 1) return cold ? "Warming water, even a degree or two, can wake bass up. Shallow, sunny banks warm first." : "Warming water usually helps activity.";
  return cold ? "Cold water slows bass down: slower baits and longer pauses tend to work better." : "Comfortable water for bass to roam and feed.";
}

/** Where the sun is along today's arc (0 at sunrise, 1 at sunset); null at night or unknown. */
export function sunProgress(nowMin: number, sunrise: number | null, sunset: number | null): number | null {
  if (sunrise == null || sunset == null || nowMin < sunrise || nowMin > sunset) return null;
  return (nowMin - sunrise) / (sunset - sunrise);
}

export function compass(deg: number | null | undefined): string | null {
  if (deg == null) return null;
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
