// src/features/highlights/CatchMedia.tsx
//
// The catch card's media (Dec 31 2026, Kevin: "we need a catch card display capable of supporting
// videos"). One swipeable viewer at the top of the card: the photo first, then every clip, each
// clip playing in place (tap to play or pause, sound toggle, full screen for trim/feature/delete).
// Swiping away pauses a playing clip. The catch's facts sit over the bottom of every slide.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { listClips, type ClipItem } from "@/lib/highlights/api";
import { onClipUploaded } from "@/lib/highlights/queue";
import { clock } from "@/lib/highlights/trim";
import { ClipPlayer } from "./Highlights";

type Slide = { kind: "photo"; src: string } | { kind: "video"; clip: ClipItem } | { kind: "poster"; src: string };

/** The catch's ready clips (refreshed when one of its clips finishes uploading). */
export function useCatchClips(catchId: string | null, clientId?: string | null) {
  const [items, setItems] = useState<ClipItem[]>([]);
  const realId = catchId && !catchId.startsWith("offline-") ? catchId : null;
  const load = useCallback(async () => {
    if (!realId) return;
    try { setItems((await listClips({ catch_ids: [realId] })).items.filter((i) => i.kind === "video" && i.status === "ready")); } catch { /* offline */ }
  }, [realId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onClipUploaded((_i, q) => { if (q.catchId === realId || (clientId && q.catchClientId === clientId)) void load(); }), [load, realId, clientId]);
  return { items, reload: load };
}

export function CatchMediaHero({ catchId, clientId, photo, poster, overlay, onTrimAgain }: {
  catchId: string | null; clientId?: string | null;
  photo: string | null;            // the catch's own photo
  poster?: string | null;          // a clip's still, shown until clips load
  overlay?: ReactNode;             // weight / species line over the bottom
  onTrimAgain?: (clip: ClipItem) => (() => void) | undefined;
}) {
  const { items, reload } = useCatchClips(catchId, clientId);
  const slides: Slide[] = [
    ...(photo ? [{ kind: "photo", src: photo } as Slide] : []),
    ...items.map((clip) => ({ kind: "video", clip }) as Slide),
  ];
  if (!slides.length && poster) slides.push({ kind: "poster", src: poster });
  const pager = useRef<HTMLDivElement>(null);
  const vids = useRef<Map<string, HTMLVideoElement>>(new Map());
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState<ClipItem | null>(null);

  const onScroll = () => {
    const el = pager.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
    if (i !== index) {
      setIndex(i);
      vids.current.forEach((v) => v.pause());     // swiping away stops the clip
    }
  };
  const toggle = (id: string) => {
    const v = vids.current.get(id);
    if (!v) return;
    if (v.paused) { vids.current.forEach((o) => o !== v && o.pause()); void v.play(); } else v.pause();
  };
  const go = (i: number) => pager.current?.scrollTo({ left: i * pager.current.clientWidth, behavior: "smooth" });

  if (!slides.length) return null;
  return (
    <div className="c2-cmedia">
      <div className="c2-cmedia__pager" ref={pager} onScroll={onScroll}>
        {slides.map((s, i) => (
          <div key={s.kind === "video" ? s.clip.id : `${s.kind}${i}`} className="c2-cmedia__slide">
            {s.kind !== "video" ? <img src={s.src} alt="" /> : (
              <>
                <video ref={(el) => { if (el) vids.current.set(s.clip.id, el); else vids.current.delete(s.clip.id); }}
                  src={s.clip.url || undefined} poster={s.clip.poster_url || undefined} playsInline preload="metadata" muted={muted}
                  onPlay={() => setPlaying(s.clip.id)} onPause={() => setPlaying((p) => (p === s.clip.id ? null : p))} onEnded={() => setPlaying(null)}
                  onClick={() => toggle(s.clip.id)} aria-label={`Video, ${clock(s.clip.duration_s || 0)}`} />
                {playing !== s.clip.id && (
                  <button className="c2-cmedia__play" onClick={() => toggle(s.clip.id)} aria-label="Play video">▶</button>
                )}
                <span className="c2-cmedia__dur">▶ {clock(s.clip.duration_s || 0)}</span>
                <div className="c2-cmedia__tools">
                  {s.clip.audio && <button onClick={() => setMuted((m) => !m)} aria-label={muted ? "Sound on" : "Sound off"}>{muted ? "Sound off" : "Sound on"}</button>}
                  <button onClick={() => { vids.current.get(s.clip.id)?.pause(); setFull(s.clip); }} aria-label="Full screen and options">⤢</button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      {overlay && <div className="c2-cmedia__overlay">{overlay}</div>}
      {slides.length > 1 && (
        <div className="c2-cmedia__dots" role="tablist" aria-label="Photos and videos">
          {slides.map((s, i) => (
            <button key={i} role="tab" aria-selected={i === index} className={i === index ? "is-on" : ""} onClick={() => go(i)}
              aria-label={`${s.kind === "video" ? "Video" : "Photo"} ${i + 1} of ${slides.length}`} />
          ))}
          <span>{index + 1} / {slides.length}</span>
        </div>
      )}
      {full && <ClipPlayer item={full} onClose={() => setFull(null)} onChanged={reload} onTrimAgain={onTrimAgain?.(full)} />}
    </div>
  );
}
