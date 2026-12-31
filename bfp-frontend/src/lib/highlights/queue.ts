// src/lib/highlights/queue.ts
//
// Clips and extra photos waiting to upload, kept on the phone per account so no signal on the
// water never loses one: the catch saves right away, its media follows when it can. Each item
// has an app-made media id, so a retry never makes a second one on the server.
//
// waiting    not sent yet (or the catch itself hasn't reached Clarity yet)
// uploading  sending now
// failed     the server refused it (too long, not Pro): shown with the reason, removable

import { useSyncExternalStore } from "react";
import { readScoped, writeScoped, onAccountChange } from "@/lib/account-scope";
import { VideoHighlight, canAddClips } from "./native";
import { MediaError, deleteClip, mediaPost, type ClipItem } from "./api";
import { newMediaId } from "./trim";

export type QueuedClip = {
  mediaId: string;
  /** "photo": an extra photo (free; Dec 31 2026). Older entries have no kind: video. */
  kind?: "video" | "photo";
  catchId?: string | null;          // server id, when the catch is already saved
  catchClientId?: string | null;    // a catch saved offline: matched by the server later
  clipPath: string;
  posterPath?: string | null;
  posterWebPath?: string | null;
  meta: { bytes: number; width: number; height: number; duration?: number; trim_start_s?: number; trim_end_s?: number;
    cover_s?: number; audio?: boolean; source_capture_at?: string | null };
  /** A re-trimmed clip replacing one already uploaded: the old one is deleted once this one is up. */
  replaces?: string | null;
  state: "waiting" | "uploading" | "failed";
  note?: string | null;
  progress?: number;
  createdAt: number;
};

const KEY = "bc_highlight_queue";
let items: QueuedClip[] = load();
const listeners = new Set<() => void>();
const doneListeners = new Set<(item: ClipItem, q: QueuedClip) => void>();
let running = false;
let rerun = false;

function load(): QueuedClip[] {
  try {
    const v = JSON.parse(readScoped(KEY) || "[]");
    // An upload cut off by the app closing goes back to waiting
    return Array.isArray(v) ? v.map((x) => (x.state === "uploading" ? { ...x, state: "waiting" } : x)) : [];
  } catch {
    return [];
  }
}
function save(next: QueuedClip[]) {
  items = next;
  writeScoped(KEY, JSON.stringify(items.map(({ progress, ...x }) => x)));
  listeners.forEach((l) => l());
}
function patch(id: string, p: Partial<QueuedClip>) {
  save(items.map((x) => (x.mediaId === id ? { ...x, ...p } : x)));
}

export function getQueue(): QueuedClip[] {
  return items;
}
export function useHighlightQueue(): QueuedClip[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getQueue, getQueue);
}
/** Called with the server's item when a clip finishes uploading. */
export function onClipUploaded(fn: (item: ClipItem, q: QueuedClip) => void): () => void {
  doneListeners.add(fn);
  return () => doneListeners.delete(fn);
}

export function enqueueClip(c: Omit<QueuedClip, "state" | "createdAt">) {
  save([...items.filter((x) => x.mediaId !== c.mediaId), { ...c, state: "waiting", createdAt: Date.now() }]);
  void processQueue();
}

/** Queue picked extra photos for a catch (server id, or the client id of a catch saved offline). */
export function enqueuePhotos(photos: { path: string; webPath: string; width: number; height: number; bytes: number }[],
  target: { catchId?: string | null; catchClientId?: string | null }) {
  const now = Date.now();
  const add: QueuedClip[] = photos.map((p, i) => ({
    mediaId: newMediaId(), kind: "photo", catchId: target.catchId ?? null, catchClientId: target.catchClientId ?? null,
    clipPath: p.path, posterWebPath: p.webPath, posterPath: null,
    meta: { bytes: p.bytes, width: p.width, height: p.height }, state: "waiting", createdAt: now + i,
  }));
  if (!add.length) return;
  save([...items, ...add]);
  void processQueue();
}

/** Send a failed or waiting item again now. */
export function retryItem(id: string) {
  if (!items.some((x) => x.mediaId === id)) return;
  patch(id, { state: "waiting", note: null });
  void processQueue();
}

/** A catch saved offline got its server id: attach its waiting clips to it. */
export function catchSaved(clientId: string | null | undefined, catchId: string) {
  if (!clientId || !items.some((x) => x.catchClientId === clientId && !x.catchId)) return;
  save(items.map((x) => (x.catchClientId === clientId && !x.catchId ? { ...x, catchId } : x)));
  void processQueue();
}

/** Discard a clip (failed, or the angler removed it before it uploaded). */
export async function dropClip(id: string) {
  const it = items.find((x) => x.mediaId === id);
  save(items.filter((x) => x.mediaId !== id));
  if (it) await VideoHighlight.remove({ paths: [it.clipPath, it.posterPath].filter(Boolean) as string[] }).catch(() => {});
}

async function sendOne(it: QueuedClip): Promise<void> {
  let r: any;
  const photo = it.kind === "photo";
  try {
    r = await mediaPost("/upload", {
      media_id: it.mediaId, catch_id: it.catchId || undefined, catch_client_id: it.catchClientId || undefined,
      kind: photo ? "photo" : "video", ...it.meta,
    });
  } catch (e) {
    if (e instanceof MediaError && e.code === "catch_not_saved") { patch(it.mediaId, { state: "waiting", note: "Waiting for the catch to upload" }); return; }
    if (e instanceof MediaError && e.code === "photo_limit") { patch(it.mediaId, { state: "failed", note: e.message }); return; }
    if (e instanceof MediaError && (e.status === 403 || e.status === 413 || e.status === 400)) {
      patch(it.mediaId, { state: "failed", note: e.message }); return;
    }
    patch(it.mediaId, { state: "waiting", note: "Will upload when you have signal" });
    return;
  }
  if (r.status !== "ready") {
    patch(it.mediaId, { state: "uploading", note: null, progress: 0 });
    try {
      await VideoHighlight.upload({ id: it.mediaId, path: it.clipPath, url: r.upload_url, contentType: photo ? "image/jpeg" : "video/mp4" });
      if (it.posterPath && r.poster_upload_url) {
        await VideoHighlight.upload({ id: it.mediaId + ":poster", path: it.posterPath, url: r.poster_upload_url, contentType: "image/jpeg" }).catch(() => {});
      }
    } catch {
      patch(it.mediaId, { state: "waiting", note: "Will upload when you have signal" });
      return;
    }
  }
  try {
    const done = r.status === "ready" ? r : await mediaPost(`/${it.mediaId}/confirm`);
    const item: ClipItem = done.item;
    save(items.filter((x) => x.mediaId !== it.mediaId));
    await VideoHighlight.remove({ paths: [it.clipPath, it.posterPath].filter(Boolean) as string[] }).catch(() => {});
    if (it.replaces) await deleteClip(it.replaces).catch(() => { /* the old clip stays; the angler can delete it */ });
    doneListeners.forEach((fn) => fn(item, it));
  } catch (e) {
    if (e instanceof MediaError && (e.status === 422 || e.status === 413)) patch(it.mediaId, { state: "failed", note: e.message });
    else patch(it.mediaId, { state: "waiting", note: "Will upload when you have signal" });
  }
}

/** Send whatever is waiting, one clip at a time. Safe to call often. */
export async function processQueue(): Promise<void> {
  if (!canAddClips()) return;
  // A call during a pass (e.g. the catch just saved while its clip was being refused as
  // "catch not saved yet") runs one more pass, so the clip doesn't wait for the next wake-up.
  if (running) { rerun = true; return; }
  running = true;
  try {
    do {
      rerun = false;
      for (const it of [...items]) {
        if (it.state === "failed") continue;
        if (!items.some((x) => x.mediaId === it.mediaId)) continue;
        await sendOne(it);
      }
    } while (rerun);
  } finally {
    running = false;
  }
}

let started = false;
/** Upload progress, retries when the app comes back or the signal returns, and the queue
 *  follows the signed-in account. Call once at startup. */
export function startHighlightQueue() {
  if (started || !canAddClips()) return;
  started = true;
  void VideoHighlight.addListener("uploadProgress", (d) => {
    if (!items.some((x) => x.mediaId === d.id && x.state === "uploading")) return;
    items = items.map((x) => (x.mediaId === d.id ? { ...x, progress: d.progress } : x));   // not persisted
    listeners.forEach((l) => l());
  });
  window.addEventListener("online", () => void processQueue());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void processQueue(); });
  onAccountChange(() => { items = load(); listeners.forEach((l) => l()); void processQueue(); });
  void processQueue();
}
