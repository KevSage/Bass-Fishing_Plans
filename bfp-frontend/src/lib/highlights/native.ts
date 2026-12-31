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

interface VideoHighlightPlugin {
  pickVideo(): Promise<PickedVideo | { cancelled: true }>;
  thumbnails(o: { path: string; count: number; height: number }): Promise<{ webPaths: string[] }>;
  exportClip(o: { id: string; path: string; start: number; end: number; audio: boolean; cover: number }): Promise<ExportedClip>;
  cancelExport(o: { id: string }): Promise<void>;
  upload(o: { id: string; path: string; url: string; contentType: string }): Promise<{ status: number }>;
  remove(o: { paths: string[] }): Promise<void>;
  network(): Promise<{ expensive: boolean; constrained: boolean; online: boolean }>;
  addListener(event: "exportProgress" | "uploadProgress", fn: (d: { id: string; progress: number }) => void): Promise<PluginListenerHandle>;
}

export const VideoHighlight = registerPlugin<VideoHighlightPlugin>("VideoHighlight");

/** Adding clips needs the native trimmer (iOS app). The web plays clips only. */
export function canAddClips(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios" && Capacitor.isPluginAvailable("VideoHighlight");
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
