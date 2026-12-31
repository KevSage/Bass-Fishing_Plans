// src/dev/CatchLogPreview.tsx — development only: the catch log list with demo catches (?empty=1).
import { useState } from "react";
import { CatchListView, type CatchEntry } from "@/components/CatchLog";
import { setAccount } from "@/lib/account-scope";

const day = (d: number, h: number) => { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(h, 15, 0, 0); return x.toISOString(); };

export default function CatchLogPreview() {
  useState(() => { setAccount("preview@example.com"); return true; });
  const empty = window.location.search.includes("empty=1");
  const base = { lakeId: null, lakeType: "known", lakeName: "Bull Sluice Lake", lakeLat: 34, lakeLng: -84, catchLat: null, catchLng: null, createdAt: "", source: "camera" } as const;
  const [entries, setEntries] = useState<CatchEntry[]>(empty ? [] : [
    { ...base, id: "a", lure: "jerkbait", species: "largemouth", caughtAt: day(0, 9), clientId: "c1", isOffline: true } as CatchEntry,
    { ...base, id: "b", lure: "jerkbait", species: "largemouth", weight: 3.5, caughtAt: day(0, 7), photoUrl: "/images/targets/laydowns.webp" } as CatchEntry,
    { ...base, id: "c", lure: "dropshot", species: "spotted", weight: 2.5, caughtAt: day(0, 6), photoUrl: "/images/targets/docks.webp" } as CatchEntry,
    { ...base, id: "d", lure: "jerkbait", species: "largemouth", weight: 5.25, caughtAt: day(5, 8), photoUrl: "/images/targets/depth_breaks.webp" } as CatchEntry,
  ]);
  return (
    <div style={{ height: "100vh" }}>
      <CatchListView catches={entries} allEntries={entries} lakeCatches={entries} hasMore={false}
        activeLake={{ id: "x", name: "Bull Sluice Lake", lat: 34, lng: -84 }}
        onSelectCatch={() => {}} onAddNew={() => {}} onEdit={() => {}} onLoadMore={() => {}} onClose={() => {}}
        onSync={() => new Promise((r) => setTimeout(r, 1500))} hasOffline={entries.some((e) => e.isOffline)}
        onDelete={(id) => setEntries((l) => l.filter((e) => e.id !== id))}
        onQuickAdd={async (d) => { const e = { ...d, id: `q${Date.now()}`, createdAt: "" } as CatchEntry; setEntries((l) => [e, ...l]); return e; }} />
    </div>
  );
}
