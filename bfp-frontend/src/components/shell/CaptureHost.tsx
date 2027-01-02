// src/components/shell/CaptureHost.tsx
//
// Answers the camera tab on every screen: opens the camera, then the catch form with
// the photo, the time and the phone's position when it has one. Pro on iOS: the camera has Photo and
// Video modes; a video opens the form with the trimmer (Kevin, Jan 1 2027: no video from the Camera tab). Cancel or Save
// returns to the screen underneath, which never changes. The lake is resolved from
// the catch's own position on save (never from the map); last lure/color/species
// prefill from the last catch, editable in one tap.

import { useEffect, useMemo, useRef, useState } from "react";
import { CatchLogModal, useCatchLog, type ActiveLake } from "@/components/CatchLog";
import { capturePhoto, isNativePlatform } from "@/lib/capacitor-camera";
import { compressImage } from "@/lib/image-utils";
import { getCurrentPosition } from "@/lib/platform";
import { captureDraft, onCaptureRequest } from "@/lib/capture";
import { VideoHighlight, canAddClips } from "@/lib/highlights/native";
import { hasAlertHost, raiseAlert } from "@/lib/alerts";
import { useMemberStatus } from "@/hooks/useMemberStatus";

async function readDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

async function phonePosition(): Promise<{ lat: number; lng: number } | null> {
  try {
    const p = await getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    return { lat: p.latitude, lng: p.longitude };
  } catch {
    return null;   // denied or no fix: the form asks where it was
  }
}

export default function CaptureHost() {
  // Same upload context as Insights' add-catch: no lake until the form resolves one
  const upload = useMemo<ActiveLake>(() => ({ id: "upload-session", name: "Photo Upload", lat: 0, lng: 0 }), []);
  const catchLog = useCatchLog(upload, { disableListView: true });
  const file = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const showForm = catchLog.showForm;
  // On a map it's the drawer's alert row; elsewhere a note
  const say = (title: string, sub: string) => (hasAlertHost() ? raiseAlert({ id: "camera", kind: "blocked", title, sub }) : setNotice(`${title}. ${sub}`));
  const { status } = useMemberStatus();
  const videoOk = canAddClips() && !!status?.is_member;

  const openWith = async (blob: Blob) => {
    setBusy(true);
    try {
      const at = new Date();
      const [small, pos] = await Promise.all([
        compressImage(blob as File).catch(() => blob),
        phonePosition(),
      ]);
      showForm(captureDraft(await readDataUrl(small), at, pos) as any);
    } catch {
      say("Couldn't read that photo", "Try again, or pick another one.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => onCaptureRequest(async (mode) => {
    if (busy) return;
    setNotice(null);
    // Import: the form's own photo picker reads each photo's time and place (EXIF), as in Insights
    if (mode === "library") { setLibrary(true); showForm(); return; }
    setLibrary(false);
    if (!isNativePlatform()) { file.current?.click(); return; }
    try {
      if (videoOk) {
        const r = await VideoHighlight.captureMedia({ video: true });
        if ("cancelled" in r) return;
        if (r.kind === "photo") {
          const blob = await fetch(r.webPath).then((x) => x.blob());
          void VideoHighlight.remove({ paths: [r.path] }).catch(() => {});
          await openWith(blob);
          return;
        }
        const { kind: _k, ...video } = r;
        const at = video.capturedAt ? new Date(video.capturedAt) : new Date();
        // The phone's position now, unless the movie carries its own (the form prefers the draft's)
        const pos = video.latitude != null && video.longitude != null ? { lat: video.latitude, lng: video.longitude } : await phonePosition();
        showForm({ ...captureDraft("", at, pos), pendingVideo: video } as any);
        return;
      }
      const shot = await capturePhoto("camera");
      if (shot) await openWith(shot.file);
    } catch (e: any) {
      if (/permission/i.test(e?.message || "")) say("Camera access is off", "Turn it on in Settings, or add the catch from a photo in Insights.");
      else say("The camera didn't open", "Try again.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [busy, showForm, videoOk]);

  return (
    <>
      <input ref={file} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void openWith(f); }} />
      {busy && <div className="c2"><div role="status" className="c2-capture-note">Getting your photo ready…</div></div>}
      {notice && (
        <div className="c2"><button className="c2-capture-note" onClick={() => setNotice(null)}>{notice}</button></div>
      )}
      <CatchLogModal {...catchLog} disableListView galleryOnly={library} onDraftDone={() => catchLog.close()} />
    </>
  );
}
