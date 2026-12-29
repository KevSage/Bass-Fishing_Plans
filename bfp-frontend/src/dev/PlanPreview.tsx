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
    const token = new URLSearchParams(window.location.search).get("token");
    if (token) void fetch(`${getApiBaseUrl()}/plan/view/${token}`).then((r) => r.json()).then(setData);
  }, []);
  if (!data?.plan) return <div className="c2" style={{ padding: 20 }}>Loading…</div>;
  return (<><PlanResult plan={data.plan} planUrl={data.plan_url} /><TabBar /></>);
}
