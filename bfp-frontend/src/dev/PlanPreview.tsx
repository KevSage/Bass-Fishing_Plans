// src/dev/PlanPreview.tsx — development only: the Clarity 2.0 plan result for /dev/plan?token=…
import { useEffect, useState } from "react";
import TabBar from "@/components/shell/TabBar";
import { PlanResult } from "@/features/plans/PlanResult";
import { getApiBaseUrl } from "@/lib/platform";

export default function PlanPreview() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    document.documentElement.classList.add("has-tabbar");
    document.body.classList.add("has-tabbar");
    const q = new URLSearchParams(window.location.search);
    if (q.get("demo") === "old") { setData({ plan: OLD_PLAN }); return; }   // a plan from before windows and lake keys
    const token = q.get("token");
    if (token) void fetch(`${getApiBaseUrl()}/plan/view/${token}`).then((r) => r.json()).then(setData);
  }, []);
  if (!data?.plan) return <div className="c2" style={{ padding: 20 }}>Loading…</div>;
  return (<><PlanResult plan={data.plan} planUrl={data.plan_url} /><TabBar /></>);
}

const OLD_PLAN = {
  primary: { base_lure: "jerkbait", color_recommendations: ["pro blue"], targets: ["offshore points"], work_it: ["Offshore points: twitch twice, pause."] },
  secondary: { base_lure: "dropshot", color_recommendations: ["green pumpkin"], targets: ["depth breaks"] },
  conditions: {
    trip_date: "2025-11-06", location_name: "Lake Acworth", latitude: 34.06, longitude: -84.68,
    temp_f: 58, temp_low: 44, temp_high: 63, sky_condition: "partly cloudy", wind_mph: 7, wind_direction: "NW", wind_gust_mph: 14,
    pressure_mb: 1021, pressure_trend: "rising (+2.1 mb)", estimated_water_temp_f: 61, humidity: 52, uv_index: 4,
    sunriseTime: "6:58 AM", sunsetTime: "5:36 PM", forecast_rating: { score: 62, rating: "Active", explanation: "Stable pressure after a front; fish should feed through midday." },
    hourly_forecast: [7, 8, 9, 10, 11, 12].map((h, i) => ({ time: `${h > 12 ? h - 12 : h} ${h < 12 ? "AM" : "PM"}`, temp: 46 + i * 3, icon: "02d", description: "few clouds", wind: 5 + i, pop: 0 })),
  },
};
