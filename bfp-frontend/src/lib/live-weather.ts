// src/lib/live-weather.ts
//
// One cache for GET /weather/current, shared by the map's Finder/overview panel,
// the Finder instrument tiles and the plan page's live refresh.
//
// Cells match the server's (~1 km: lat/lng rounded to 2 decimals) and live 10
// minutes. The last snapshot per cell is also kept on the device, so with no
// reception the UI can show the last known conditions with their age instead
// of nothing. Callers never get an exception: null means "no data at all".

import { useCallback, useEffect, useRef, useState } from "react";
import { getApiBaseUrl } from "@/lib/platform";

export const WEATHER_TTL_MS = 10 * 60 * 1000;
const LS_PREFIX = "bc_wx_";
const LS_MAX_AGE_MS = 24 * 3600 * 1000;

export type LiveWeather = {
  data: any;            // the /weather/current snapshot (see WeatherSection's types)
  fetchedAt: number;    // ms epoch
  stale: boolean;       // from the device copy because the network failed
};

const mem = new Map<string, LiveWeather>();
const inflight = new Map<string, Promise<LiveWeather | null>>();

export function weatherCell(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

function lsRead(key: string): LiveWeather | null {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw) as LiveWeather;
    return Date.now() - v.fetchedAt < LS_MAX_AGE_MS ? v : null;
  } catch {
    return null;
  }
}
function lsWrite(key: string, v: LiveWeather) {
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(v));
  } catch {
    /* storage full / private: optional */
  }
}

/** Snapshot for a point: cached if fresh, else fetched; offline -> last known (stale). */
export async function getLiveWeather(lat: number, lng: number, opts: { force?: boolean } = {}): Promise<LiveWeather | null> {
  const key = weatherCell(lat, lng);
  const hit = mem.get(key);
  if (!opts.force && hit && !hit.stale && Date.now() - hit.fetchedAt < WEATHER_TTL_MS) return hit;
  const running = inflight.get(key);
  if (running) return running;
  const p = (async () => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/weather/current?lat=${lat}&lon=${lng}`);
      if (!res.ok) throw new Error(String(res.status));
      const v: LiveWeather = { data: await res.json(), fetchedAt: Date.now(), stale: false };
      mem.set(key, v);
      lsWrite(key, v);
      return v;
    } catch {
      const last = hit || lsRead(key);
      return last ? { ...last, stale: true } : null;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/** Current wind for live displays: true current reading, falling back to older fields. */
export function currentWind(d: any): { mph: number | null; gust: number | null; dir: string | null; deg: number | null } {
  if (!d) return { mph: null, gust: null, dir: null, deg: null };
  const mph = d.wind_now_mph ?? d.wind_mph ?? d.wind_speed ?? null;
  return {
    mph: typeof mph === "number" ? mph : null,
    gust: d.wind_now_gust_mph ?? d.wind_gust_mph ?? null,
    dir: d.wind_now_direction ?? d.wind_direction ?? null,
    deg: d.wind_now_degrees ?? d.wind_degrees ?? null,
  };
}

/** Hook: weather for a point, refreshed every 10 min while mounted and enabled. */
export function useLiveWeather(lat: number | null | undefined, lng: number | null | undefined, enabled = true) {
  const [state, setState] = useState<LiveWeather | null>(null);
  const [loading, setLoading] = useState(false);
  const key = lat != null && lng != null ? weatherCell(lat, lng) : null;
  const pos = useRef<{ lat: number; lng: number } | null>(null);
  pos.current = lat != null && lng != null ? { lat, lng } : null;

  const refresh = useCallback(async (force = false) => {
    const p = pos.current;
    if (!p) return;
    setLoading(true);
    const v = await getLiveWeather(p.lat, p.lng, { force });
    setLoading(false);
    if (v) setState(v);
  }, []);

  useEffect(() => {
    if (!enabled || !key) return;
    void refresh();
    const t = window.setInterval(() => void refresh(), WEATHER_TTL_MS);
    return () => window.clearInterval(t);
  }, [enabled, key, refresh]);

  return { weather: state, loading, refresh };
}
