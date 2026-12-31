// src/lib/highlights/catch-videos.ts
//
// Which catches have video, with the first clip's still (Dec 31 2026, Kevin: "I assumed the still
// image would be used as the thumbnail"). One list call for the account, cached for the session and
// refreshed when a clip finishes uploading. A catch with no photo shows its video's still; any
// catch with video gets a ▶ badge. Never changes the catch itself.

import { useEffect, useSyncExternalStore } from "react";
import { listClips } from "./api";
import { onClipUploaded } from "./queue";

export type CatchVideo = { poster: string | null; count: number };
let map = new Map<string, CatchVideo>();
let loaded = false, loading = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function load() {
  if (loading) return;
  loading = true;
  try {
    const { items } = await listClips({});
    const m = new Map<string, CatchVideo>();
    for (const i of items) {
      if (i.kind !== "video" || i.status !== "ready") continue;
      const cur = m.get(i.catch_id);
      m.set(i.catch_id, { poster: cur?.poster || i.poster_url, count: (cur?.count || 0) + 1 });
    }
    map = m;
    loaded = true;
    emit();
  } catch {
    /* offline or not signed in: catches show as before */
  } finally {
    loading = false;
  }
}

let subscribed = false;
export function useCatchVideos(enabled = true): Map<string, CatchVideo> {
  const m = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => map, () => map);
  useEffect(() => {
    if (!enabled) return;
    if (!loaded) void load();
    if (!subscribed) { subscribed = true; onClipUploaded(() => { void load(); }); }
  }, [enabled]);
  return m;
}
