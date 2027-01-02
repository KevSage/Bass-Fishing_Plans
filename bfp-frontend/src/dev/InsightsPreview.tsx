// src/dev/InsightsPreview.tsx — development only: Insights with demo catches (?n=0|3|20|60|91, &free for a free account, &many for more lures).
// Photos are stand-ins from the app's own images; nothing here reaches production.
import { useMemo, useState } from "react";
import TabBar from "@/components/shell/TabBar";
import { InsightsHome } from "@/pages/InsightsHome";
import { setAccount } from "@/lib/account-scope";
import type { CatchEntry } from "@/components/CatchLog";

const PHOTOS = ["/images/targets/depth_breaks.webp", "/images/targets/docks.webp", "/images/targets/laydowns.webp", ""];
const LURES = ["jerkbait", "jerkbait", "jerkbait", "ned_rig", "chatterbait", "texas_rig", "jerkbait", "dropshot"];
const MORE_LURES = ["popper", "spinnerbait", "crankbait", "swim_jig", "football_jig", "buzzbait"];
const COLORS = ["pro blue", "pro blue", "green pumpkin", "red craw"];

export default function InsightsPreview() {
  useState(() => {
    setAccount("preview@example.com");
    document.documentElement.classList.add("has-tabbar");
    document.body.classList.add("has-tabbar");
    return true;
  });
  const n = Number(new URLSearchParams(window.location.search).get("n") ?? 20);
  const many = new URLSearchParams(window.location.search).has("many");
  const data = useMemo(() => {
    const entries: CatchEntry[] = Array.from({ length: n }, (_, i) => {
      const day = 1 + Math.floor(i / 3);
      const lake = i % 5 === 4 ? "Lake Oconee" : "Bull Sluice Lake";
      return {
        id: `d${i}`, lakeId: null, lakeType: "known", lakeName: lake, lakeKey: lake.toLowerCase(), lakeLat: null, lakeLng: null,
        catchLat: null, catchLng: null, lure: i % 9 === 8 && many ? MORE_LURES[Math.floor(i / 9) % MORE_LURES.length] : LURES[i % LURES.length], color: COLORS[i % COLORS.length], species: "largemouth" as any,
        weight: Math.round((1.4 + ((i * 37) % 40) / 10) * 100) / 100, length: i % 2 ? Math.round((12 + ((i * 37) % 40) / 4) * 4) / 4 : undefined,
        caughtAt: `2026-03-${String(day).padStart(2, "0")}T${String(6 + (i % 4) * 3).padStart(2, "0")}:15:00`,
        createdAt: "", source: "camera", photoUrl: PHOTOS[i % PHOTOS.length] || undefined,
        waterTemp: i % 6 === 5 ? undefined : i % 7 < 4 ? 54 + (i % 3) : i % 2 ? 48 : 61,
        session: i < 6 ? { session_id: `s${Math.floor(i / 3)}` } : undefined,
        temp: 48 + ((i * 7) % 30), windSpeed: (i * 3) % 14, windDir: "NW", pressure: 1008 + ((i * 5) % 20),
        skyCondition: ["Clouds", "Clear", "Rain", "Clouds"][i % 4],
      } as CatchEntry;
    });
    const sessions = [
      { id: "s0", started_at: "2026-03-01T06:00:00", ended_at: "2026-03-01T11:00:00", recorded_s: 5 * 3600, lake_name: "Bull Sluice Lake", lake_key: "bull sluice lake" },
      { id: "s1", started_at: "2026-03-02T06:00:00", ended_at: "2026-03-02T10:00:00", recorded_s: 4 * 3600, lake_name: "Bull Sluice Lake", lake_key: "bull sluice lake" },
      { id: "s2", started_at: "2026-03-20T07:00:00", ended_at: "2026-03-20T09:00:00", recorded_s: 2 * 3600, lake_name: "Bull Sluice Lake", lake_key: "bull sluice lake" },
    ];
    return { entries, sessions: n ? sessions : [] };
  }, [n, many]);
  return (<div><InsightsHome dev={{ ...data, free: new URLSearchParams(window.location.search).has("free") }} /><TabBar /></div>);
}
