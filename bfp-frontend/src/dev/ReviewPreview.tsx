// src/dev/ReviewPreview.tsx — development only: Review passes for a scan in the LOCAL dev API.
import { useState } from "react";
import { setAccount } from "@/lib/account-scope";
import { ScanReview } from "@/features/depth/ScanReview";

export default function ReviewPreview() {
  useState(() => { try { localStorage.setItem("bc_mapbox_style", new URLSearchParams(window.location.search).get("style") || "mapbox://styles/mapbox/satellite-streets-v12"); } catch { /* */ } setAccount(new URLSearchParams(window.location.search).get("as") || "discovery.demo@example.com"); return 1; });
  return <ScanReview />;
}
