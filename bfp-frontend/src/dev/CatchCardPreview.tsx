// src/dev/CatchCardPreview.tsx — development only: one demo catch and its share card (?case=…).
// A test photo can be put in localStorage "dev-card-photo" (a data URL); else a stand-in from the app.
import { useMemo, useState } from "react";
import { CatchDetailView, type CatchEntry } from "@/components/CatchLog";
import { setAccount } from "@/lib/account-scope";

const BASE = {
  id: "offline-card", clientId: "card", lakeId: null, lakeType: "known", lakeName: "Hard Labor Creek Reservoir", lakeKey: "cat:hl", lakeLat: null, lakeLng: null,
  catchLat: 33.66, catchLng: -83.6, lure: "mid_crankbait", color: "crawfish", species: "largemouth", weight: 6.8, caughtAt: "2026-08-30T07:42:00", createdAt: "", source: "camera",
  temp: 68, windDir: "NNE", windSpeed: 5, pressure: 30.03 / 0.02953, skyCondition: "Clear", notes: "Secret brush pile",
};
const NONE = { temp: undefined, windDir: undefined, windSpeed: undefined, pressure: undefined, skyCondition: undefined };
const CASES: Record<string, Record<string, unknown>> = {
  approved: {}, both: { length: 22.25 }, length: { weight: undefined, length: 21.5 }, neither: { weight: undefined },
  nowx: NONE, partwx: { pressure: undefined, windDir: undefined, windSpeed: 0, temp: 0 }, nophoto: { photoUrl: undefined }, bare: { ...NONE, photoUrl: undefined, lure: "", color: undefined, weight: undefined },
  exact: { lure: "shallow_crankbait", color: "red craw" }, notpb: { weight: 3.1 },
  long: { lakeName: "Lake Chatuge and the Upper Hiwassee River Arm Conservation Reservoir", lure: "flat_sided_crankbait", color: "green pumpkin orange", length: 24.75, weight: 12.45, skyCondition: "Partly cloudy", windSpeed: 15, windDir: "WNW", temp: 102 },
};

export default function CatchCardPreview() {
  useState(() => { setAccount("preview@example.com"); return true; });
  const which = new URLSearchParams(window.location.search).get("case") || "approved";
  const entry = useMemo(() => ({ ...BASE, photoUrl: localStorage.getItem("dev-card-photo") || "/images/targets/docks.webp", ...CASES[which] }) as unknown as CatchEntry, [which]);
  const other = { ...BASE, id: "x2", clientId: "x2", weight: 4.1, length: 19, photoUrl: undefined, caughtAt: "2026-06-02T08:00:00" } as unknown as CatchEntry;
  return <div style={{ height: "100vh", overflowY: "auto" }} id="detail"><CatchDetailView entry={entry} allEntries={[entry, other]} onBack={() => {}} onEdit={() => {}} /></div>;
}
