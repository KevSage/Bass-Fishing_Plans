// src/dev/HighlightsPreview.tsx — development only: Catch Highlights screens at /dev/highlights.
// ?view=editor  the trim editor on /dev-sample.mp4 (no native frames on the web)
// default       Lake Home tile + gallery + player (list mocked by the test harness), and
//               the upload states of queued clips.
import { useEffect, useState } from "react";
import { ClipEditor } from "@/features/highlights/ClipEditor";
import { ClipThumb, HighlightsGallery, HighlightsTile } from "@/features/highlights/Highlights";
import type { ClipItem } from "@/lib/highlights/api";

export default function HighlightsPreview() {
  const view = new URLSearchParams(window.location.search).get("view");
  const [dur, setDur] = useState<number | null>(null);
  const [gallery, setGallery] = useState<ClipItem[] | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (view !== "editor") return;
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => setDur(v.duration);
    v.src = "/dev-sample.mp4";
  }, [view]);

  if (view === "editor") {
    if (!dur) return <div className="c2" style={{ padding: 20 }}>Loading…</div>;
    return saved ? <div className="c2" style={{ padding: 20 }}>saved</div> : (
      <ClipEditor picked={{ path: "/dev-sample.mp4", webPath: "/dev-sample.mp4", duration: dur, width: 1920, height: 1080,
        capturedAt: "2026-12-20T15:00:00Z" }}
        context="Largemouth · 3 lb 3 oz · Chatterbait · Dec 20" photoTime="2026-12-20T15:00:06Z"
        onCancel={() => setSaved(true)} onDone={() => setSaved(true)} />
    );
  }
  return (
    <div className="c2" style={{ minHeight: "100vh", background: "var(--ink)", padding: 16, maxWidth: 430 }}>
      <HighlightsTile lakeKey="usgs:hard-labor" onSeeAll={setGallery} />
      <div className="c2-micro" style={{ margin: "20px 0 8px" }}>Upload states</div>
      <div className="c2-cliprow">
        <ClipThumb poster="/dev-poster.jpg" duration={14} state="waiting" label="waiting" />
        <ClipThumb poster="/dev-poster.jpg" duration={22} state="uploading" progress={0.42} label="uploading" />
        <ClipThumb duration={31} state="failed" label="failed" />
        <ClipThumb poster="/dev-poster.jpg" duration={9} state="ready" label="ready" onClick={() => {}} />
      </div>
      {gallery && <HighlightsGallery items={gallery} title="Hard Labor Creek highlights" onClose={() => setGallery(null)} />}
    </div>
  );
}
