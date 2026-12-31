// src/lib/highlights/catch-videos.ts
//
// What each catch has beyond its own photo (Dec 31 2026): its clips (count and first still), its
// extra photos, and the picture that leads it when the angler chose a cover. One list call for the
// account, cached for the session and refreshed when an upload finishes or media changes. Lists
// show the cover (else the catch's photo, else a clip's still), ▶ when a catch has video, and a
// photo count when it has two or more photos. Never changes the catch itself.

import { useEffect, useSyncExternalStore } from "react";
import { listClips } from "./api";
import { onClipUploaded } from "./queue";

export type CatchVideo = {
  poster: string | null;     // the first clip's still
  count: number;             // clips
  photos: number;            // extra photos (the catch's own photo isn't counted here)
  cover: string | null;      // the chosen cover's picture, when one was chosen
};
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
    for (const i of [...items].sort((a, b) => (a.created_at || 0) - (b.created_at || 0))) {
      if (i.status !== "ready") continue;
      const cur = m.get(i.catch_id) || { poster: null, count: 0, photos: 0, cover: null };
      if (i.kind === "video") { cur.count += 1; cur.poster = cur.poster || i.poster_url; }
      else cur.photos += 1;
      if (i.cover) cur.cover = i.kind === "video" ? i.poster_url : i.url;
      m.set(i.catch_id, cur);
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

/** Media changed (cover chosen, item removed): reload the summary. */
export function refreshCatchMedia() {
  void load();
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
