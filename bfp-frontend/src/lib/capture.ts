// src/lib/capture.ts
/**
 * One shared "log a catch" action for every tab (Clarity 2.0 camera tab).
 * The tab bar asks; components/shell/CaptureHost answers. No plan, session or lake
 * selection is required, and the catch's lake is never taken from the visible map:
 * the form resolves it from the catch's own position when it's saved.
 */

/** camera: take a photo now (the camera tab). library: import photos already on the phone. */
export type CaptureMode = "camera" | "library";
type Listener = (mode: CaptureMode) => void;
const listeners = new Set<Listener>();

export function openCapture(mode: CaptureMode = "camera"): void {
  listeners.forEach((l) => l(mode));
}

export function onCaptureRequest(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** What the camera hands the catch form. Unknown stays unknown: no invented position. */
export type CaptureDraft = {
  caughtAt: string;
  imageData: string;
  /** A video filmed from the Camera tab: the form opens the trimmer with it (Pro, iOS). */
  pendingVideo?: import("@/lib/highlights/native").PickedVideo;
  source: "camera";
  catchLat?: number;
  catchLng?: number;
  locationSource?: "gps";
  lakeName: string;
  weight: number;
};

export function captureDraft(imageData: string, at: Date, pos: { lat: number; lng: number } | null): CaptureDraft {
  return {
    caughtAt: at.toISOString(),
    imageData,
    source: "camera",
    lakeName: "",
    weight: 0,
    ...(pos ? { catchLat: pos.lat, catchLng: pos.lng, locationSource: "gps" as const } : {}),
  };
}
