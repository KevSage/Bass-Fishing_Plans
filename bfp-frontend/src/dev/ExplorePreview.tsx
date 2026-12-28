// src/dev/ExplorePreview.tsx — development only: Explore (map first; ?pager=1 = the old pager) with sample waters.
import { useState } from "react";
import TabBar from "@/components/shell/TabBar";
import CaptureHost from "@/components/shell/CaptureHost";
import FishSheet from "@/components/shell/FishSheet";
import { ExploreHome } from "@/features/explore/ExploreHome";
import { ExploreMap } from "@/features/explore/ExploreMap";
import { __resetMyWatersForTests, scout } from "@/lib/my-waters";
import { setAccount } from "@/lib/account-scope";
import { setPreset } from "@/lib/home-preset";

const SAMPLE = [
  { lake_type: "known", lake_id: "Hard Labor Creek Reservoir", lake_key: "cat:hard-labor-creek-reservoir-ga",
    name: "Hard Labor Creek Reservoir", city: "Rutledge", state: "GA", bbox: [-83.6205, 33.6475, -83.5905, 33.6805], lat: 33.66, lng: -83.60,
    catch_count: 62, is_home: true },
  { lake_type: "known", lake_id: "Fox Lake", lake_key: "cat:fox-lake-ga", name: "Fox Lake", city: "Mansfield",
    state: "GA", bbox: [-83.7395, 33.4495, -83.7295, 33.4575], catch_count: 9 },
  { lake_type: "custom", lake_id: "c1", lake_key: "custom:c1", name: "Bull Sluice Lake", city: "Roswell", state: "GA",
    lat: 34.0045, lng: -84.3475, catch_count: 3 },
] as any[];

export default function ExplorePreview() {
  useState(() => {
    setAccount("preview@example.com");
    document.documentElement.classList.add("has-tabbar");   // as App does when the tab bar shows
    document.body.classList.add("has-tabbar");
    const look = new URLSearchParams(window.location.search).get("look");
    if (look === "technical" || look === "personal" || look === "immersive") setPreset(look);
    __resetMyWatersForTests({ saved: SAMPLE, loaded: true });
    if (new URLSearchParams(window.location.search).get("scout")) {
      scout({ lake_type: "usgs", lake_id: "00320229", lake_key: "gnis:00320229", name: "Randy Poynter Lake",
        city: "Rockdale", state: "GA", bbox: [-84.012, 33.682, -83.99, 33.701] } as any);
    }
    return true;
  });
  return (
    <div style={{ paddingBottom: 70 }}>
      {new URLSearchParams(window.location.search).get("pager") ? <ExploreHome /> : <ExploreMap initialDetent={(new URLSearchParams(window.location.search).get("detent") as any) || "collapsed"} />}
      <TabBar />
      <CaptureHost />
      <FishSheet />
    </div>
  );
}
