// src/lib/highlights/native.ts
//
// Catch Highlights on the phone (ios/App/App/VideoHighlightPlugin.swift + ClipExporter.swift).
// Video bytes stay native: the web view gets file paths and capacitor file URLs to play.

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type PickedVideo = {
  path: string; webPath: string; duration: number; width: number; height: number; capturedAt?: string;
  /** Where it was filmed, from the movie's own metadata (when the camera recorded it). */
  latitude?: number; longitude?: number;
};
export type ExportedClip = {
  path: string; webPath: string; posterPath?: string; posterWebPath?: string;
  bytes: number; duration: number; width: number; height: number;
};

/** A finished share copy (Share video): a new MP4 in Caches/highlight-share, checked before it's offered. */
export type ShareCopy = { path: string; webPath: string; bytes: number; duration: number; width: number; height: number; audio: boolean };
export type ShareLayerSpec = { png: string; start: number; end: number; fadeIn: number; fadeOut: number };
export type ShareRenderSpec = {
  path: string; width: number; height: number; fg: { x: number; y: number; w: number; h: number };
  blur: boolean; audio: boolean; closing: number; layers: ShareLayerSpec[]; closingPng?: string;
};

/** An extra photo: a new upright JPEG (≤2048 px) in the app's own folder, without the original's metadata. */
export type PickedPhoto = { path: string; webPath: string; width: number; height: number; bytes: number };

/** The Camera tab: the system camera (Photo and Video modes when `video`). A photo is a JPEG in our
 *  sources folder (read it, then remove it); a video is ready for the trimmer like a picked one. */
export type CapturedMedia =
  | { cancelled: true }
  | { kind: "photo"; path: string; webPath: string }
  | ({ kind: "video" } & PickedVideo);

interface VideoHighlightPlugin {
  pickVideo(): Promise<PickedVideo | { cancelled: true }>;
  captureMedia(o: { video: boolean }): Promise<CapturedMedia>;
  pickPhotos(o: { limit: number }): Promise<{ photos: PickedPhoto[] }>;
  thumbnails(o: { path: string; count: number; height: number }): Promise<{ webPaths: string[] }>;
  exportClip(o: { id: string; path: string; start: number; end: number; audio: boolean; cover: number }): Promise<ExportedClip>;
  cancelExport(o: { id: string }): Promise<void>;
  upload(o: { id: string; path: string; url: string; contentType: string }): Promise<{ status: number }>;
  remove(o: { paths: string[] }): Promise<void>;
  network(): Promise<{ expensive: boolean; constrained: boolean; online: boolean }>;
  /** Share video: fetch an uploaded clip to the phone (rejects with code "offline" / "expired" / "disk_full"). */
  downloadClip(o: { url: string }): Promise<{ path: string; webPath: string }>;
  /** Share video: make the share copy (rejects with code "disk_full" / "cancelled" / "failed"). */
  renderShare(o: ShareRenderSpec): Promise<ShareCopy>;
  cancelShare(): Promise<void>;
  /** The iOS share sheet. completed=false just means the sheet was closed. */
  shareFile(o: { path: string }): Promise<{ completed: boolean; activity: string }>;
  clearShare(): Promise<void>;
  addListener(event: "exportProgress" | "uploadProgress", fn: (d: { id: string; progress: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: "shareProgress", fn: (d: { progress: number }) => void): Promise<PluginListenerHandle>;
}

export const VideoHighlight = registerPlugin<VideoHighlightPlugin>("VideoHighlight");

/** Adding clips needs the native trimmer (iOS app). The web plays clips only. */
export function canAddClips(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios" && Capacitor.isPluginAvailable("VideoHighlight");
}

/** Extra photos need the native picker too (the iOS app; Dec 31 2026). */
export const canAddPhotos = canAddClips;

/** Share video needs the native compositor (iOS app). Development only: localStorage bc_share_dev = "1"
 *  shows the screens in a browser (making the copy still needs the phone). */
export function canShareVideo(): boolean {
  if (import.meta.env.DEV) { try { if (localStorage.getItem("bc_share_dev") === "1") return true; } catch { /* no storage */ } }
  return canAddClips();
}

/** Muted inline autoplay only on Wi-Fi with Low Data Mode off (web: not on cellular or Save-Data). */
export async function mayAutoplay(): Promise<boolean> {
  try {
    if (canAddClips()) {
      const n = await VideoHighlight.network();
      return n.online && !n.expensive && !n.constrained;
    }
    const c = (navigator as any).connection;
    return !(c && (c.saveData || c.type === "cellular"));
  } catch {
    return false;
  }
}
