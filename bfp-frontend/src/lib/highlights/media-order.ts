// src/lib/highlights/media-order.ts
//
// One catch's media in viewer order (ChatGPT catch media boards 01–06, Dec 31 2026):
// the cover first, then the photos (the catch's own photo, then extras, oldest first), then the
// clips (oldest first). Items still on the phone (waiting, uploading or not uploaded) take their
// place at the end of their group. No cover chosen: the catch's own photo leads, else the first
// clip's still. A catch is always one fish, however many photos and clips it has.

import type { ClipItem } from "./api";
import type { QueuedClip } from "./queue";

export type MediaSlide = {
  key: string;
  kind: "photo" | "video";
  /** The picture to show: the photo, or the clip's still. */
  image: string | null;
  /** A ready clip's video. */
  video?: string | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  /** The catch's own photo (catches.photo_url). */
  primary?: boolean;
  cover?: boolean;
  item?: ClipItem;
  queued?: QueuedClip;
  state: "ready" | "waiting" | "uploading" | "failed";
};

const byCreated = (a: { created_at?: number; createdAt?: number }, b: { created_at?: number; createdAt?: number }) =>
  (a.created_at ?? a.createdAt ?? 0) - (b.created_at ?? b.createdAt ?? 0);

export function orderMedia(primary: string | null, items: ClipItem[], queued: QueuedClip[] = []): MediaSlide[] {
  const ready = items.filter((i) => i.status === "ready" && (i.url || i.poster_url));
  const photos: MediaSlide[] = [];
  const videos: MediaSlide[] = [];
  if (primary) photos.push({ key: "primary", kind: "photo", image: primary, primary: true, state: "ready" });
  for (const i of [...ready].sort(byCreated)) {
    const s: MediaSlide = i.kind === "photo"
      ? { key: i.id, kind: "photo", image: i.url, width: i.width, height: i.height, cover: !!i.cover, item: i, state: "ready" }
      : { key: i.id, kind: "video", image: i.poster_url, video: i.url, duration: i.duration_s, width: i.width, height: i.height,
          cover: !!i.cover, item: i, state: "ready" };
    (i.kind === "photo" ? photos : videos).push(s);
  }
  const seen = new Set(ready.map((i) => i.id));
  for (const q of [...queued].sort(byCreated)) {
    if (seen.has(q.mediaId)) continue;     // uploaded a moment ago: the server's copy is listed
    const photo = q.kind === "photo";
    const s: MediaSlide = {
      key: q.mediaId, kind: photo ? "photo" : "video", image: q.posterWebPath || null, duration: photo ? null : q.meta.duration ?? null,
      width: q.meta.width, height: q.meta.height, queued: q, state: q.state,
    };
    (photo ? photos : videos).push(s);
  }
  const chosen = [...photos, ...videos].find((s) => s.cover);
  if (chosen) return [chosen, ...photos.filter((s) => s !== chosen), ...videos.filter((s) => s !== chosen)];
  // No cover chosen: the catch's own photo leads; without one, the first clip's still
  if (primary || !videos.length) return [...photos, ...videos];
  return [...videos, ...photos];
}

/** How many more photos a catch can take (six in all, counting its own photo). */
export function photoRoom(slides: MediaSlide[]): number {
  const used = slides.filter((s) => s.kind === "photo" && s.state !== "failed").length;
  return Math.max(0, 6 - used);
}

export const isPortrait = (s: { width?: number | null; height?: number | null } | null | undefined) =>
  !!s && !!s.width && !!s.height && s.height > s.width * 1.05;
