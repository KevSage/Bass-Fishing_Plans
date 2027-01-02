// src/features/highlights/ClipEditor.tsx
//
// Trim a video into a Catch Highlight (brief §8; Kevin: up to 30 s at 1080p). Playback,
// a frame timeline with two handles, a playhead, a cover frame, the original sound on or
// off, and one Save. A photo time inside the video shows as a labelled marker; it's when
// the photo was taken, never a verified strike. Saving makes a trimmed copy on the phone;
// the original video is untouched.

import { useEffect, useMemo, useRef, useState } from "react";
import { Overlay } from "@/design/Overlay";
import { VideoHighlight, type ExportedClip, type PickedVideo } from "@/lib/highlights/native";
import { MAX_CLIP_S, clock, defaultTrim, markerSeconds, moveHandle, newMediaId, slide, type Trim } from "@/lib/highlights/trim";

export type EditedClip = {
  mediaId: string;
  exported: ExportedClip;
  meta: { bytes: number; width: number; height: number; duration: number; trim_start_s: number; trim_end_s: number;
    cover_s: number; audio: boolean; source_capture_at?: string | null };
  /** The source video and the choices made, so the clip can be opened again and re-trimmed while the
   *  source is still on the phone (the next pick replaces it). Also its time and place. */
  source?: PickedVideo;
  edit?: { trim: Trim; cover: number; audio: boolean };
};

/** Clips that can be re-trimmed this session, by media id (survives the form/queue hand-off). */
const editable = new Map<string, { source: PickedVideo; edit: { trim: Trim; cover: number; audio: boolean } }>();
export const editableClip = (mediaId: string) => editable.get(mediaId) || null;
export const forgetEditable = (mediaId: string) => { editable.delete(mediaId); };

type Drag = { kind: "start" | "end" | "slide" | "seek" | "tap"; x0: number; t0: Trim; wasPlaying: boolean } | null;

export function ClipEditor({ picked, context, photoTime, onCancel, onDone, initial }: {
  picked: PickedVideo;
  /** Re-editing: start from the clip's current trim, cover and sound. */
  initial?: { trim: Trim; cover: number; audio: boolean } | null;
  context?: string | null;          // "Largemouth · 3 lb 3 oz · Dec 20"
  photoTime?: string | null;        // ISO time the catch photo was taken
  onCancel: () => void;
  onDone: (clip: EditedClip) => void;
}) {
  const dur = picked.duration;
  const marker = useMemo(() => markerSeconds(picked.capturedAt, photoTime, dur), [picked.capturedAt, photoTime, dur]);
  const [trim, setTrim] = useState<Trim>(() => initial?.trim ?? defaultTrim(dur, marker));
  const [cover, setCover] = useState<number>(() => initial?.cover ?? defaultTrim(dur, marker).start + 0.5);
  const [audio, setAudio] = useState(initial?.audio ?? true);
  const [now, setNow] = useState(trim.start);
  const [playing, setPlaying] = useState(false);
  const [thumbs, setThumbs] = useState<string[]>([]);
  // Stills for the stage: iPhone web views don't paint a paused video's frame until it has played,
  // so the nearest still shows while paused; a silent play/pause primes real frames.
  const [stills, setStills] = useState<string[]>([]);
  const [primed, setPrimed] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(null);
  const mediaId = useRef(newMediaId());

  useEffect(() => {
    let live = true;
    VideoHighlight.thumbnails({ path: picked.path, count: 10, height: 64 })
      .then((r) => { if (live) setThumbs(r.webPaths); })
      .catch(() => { /* the timeline works without frames */ });
    VideoHighlight.thumbnails({ path: picked.path, count: 24, height: 480 })
      .then((r) => { if (live) setStills(r.webPaths); })
      .catch(() => { /* the video still plays */ });
    return () => { live = false; };
  }, [picked.path]);

  useEffect(() => {
    const sub = VideoHighlight.addListener("exportProgress", (d) => { if (d.id === mediaId.current) setSaving(d.progress); });
    return () => { void sub.then((h) => h.remove()); };
  }, []);

  // Keep playback inside the selection (paused, you can look anywhere to choose a new start)
  const onTime = () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused && (v.currentTime >= trim.end || v.currentTime < trim.start - 0.25)) v.currentTime = trim.start;
    if (drag.current?.kind !== "seek") setNow(v.currentTime);
  };
  const seek = (t: number) => {
    const v = video.current;
    const c = Math.min(dur, Math.max(0, t));
    if (v) { setSeeking(true); v.currentTime = c; }
    setNow(c);
  };
  const prime = () => {
    const v = video.current;
    if (!v || primed) return;
    const wasMuted = v.muted;
    v.muted = true;
    v.play().then(() => {
      v.pause();
      v.muted = wasMuted;
      v.currentTime = now;
      setPrimed(true);
    }).catch(() => { v.muted = wasMuted; });
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < trim.start || v.currentTime >= trim.end) v.currentTime = trim.start;
      void v.play();
    } else v.pause();
  };

  const secAt = (clientX: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    return ((clientX - r.left) / r.width) * dur;
  };
  const down = (kind: "start" | "end" | "slide" | "seek") => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const v = video.current;
    const wasPlaying = !!v && !v.paused;
    // A touch inside the selection moves the playhead; it slides the selection only once it drags
    const k = kind === "slide" ? "tap" : kind;
    if (k !== "seek" && k !== "tap") v?.pause();
    drag.current = { kind: k, x0: e.clientX, t0: trim, wasPlaying };
    if (k === "seek") seek(secAt(e.clientX));
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const r = track.current?.getBoundingClientRect();
    const delta = r && r.width > 0 ? ((e.clientX - d.x0) / r.width) * dur : 0;
    if (d.kind === "tap") {
      if (Math.abs(e.clientX - d.x0) < 6) return;
      d.kind = "slide";
      video.current?.pause();
    }
    if (d.kind === "seek") { seek(secAt(e.clientX)); return; }
    let next: Trim;
    if (d.kind === "slide") next = slide(d.t0, delta, dur);
    else next = moveHandle(d.t0, d.kind, (d.kind === "start" ? d.t0.start : d.t0.end) + delta, dur);
    setTrim(next);
    seek(d.kind === "end" ? next.end : next.start);
  };
  const up = (e?: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "tap" && e) seek(secAt(e.clientX));
    if (d && d.kind !== "seek" && d.kind !== "tap") setCover((c) => (c < trim.start || c > trim.end ? trim.start + 0.5 : c));
  };
  const key = (which: "start" | "end") => (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.5 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.5 : 0;
    if (!step) return;
    e.preventDefault();
    const next = moveHandle(trim, which, trim[which] + step, dur);
    setTrim(next);
    seek(next[which]);
  };

  const save = async () => {
    setErr(null);
    setSaving(0);
    video.current?.pause();
    try {
      const c = Math.min(Math.max(cover, trim.start), trim.end);
      const out = await VideoHighlight.exportClip({ id: mediaId.current, path: picked.path, start: trim.start, end: trim.end, audio, cover: c });
      const edit = { trim, cover: c, audio };
      editable.set(mediaId.current, { source: picked, edit });
      onDone({
        mediaId: mediaId.current, exported: out,
        meta: { bytes: out.bytes, width: out.width, height: out.height, duration: out.duration,
          trim_start_s: trim.start, trim_end_s: trim.end, cover_s: c - trim.start, audio, source_capture_at: picked.capturedAt ?? null },
        source: picked, edit,
      });
    } catch (e: any) {
      setSaving(null);
      const m = e?.message || "";
      if (/not found/i.test(m)) setErr("The original video isn't on hand any more (another video was opened since). Remove this clip and add the video again.");
      else if (!/cancel/i.test(m)) setErr(m || "The clip couldn't be saved.");
    }
  };
  const cancel = () => {
    if (saving != null) { void VideoHighlight.cancelExport({ id: mediaId.current }); return; }
    video.current?.pause();
    onCancel();
  };

  const pct = (t: number) => `${(t / dur) * 100}%`;
  const len = trim.end - trim.start;
  return (
    <Overlay>
      <div className="c2 c2-clipedit" role="dialog" aria-label="Trim clip">
        <header className="c2-clipedit__head">
          <button className="c2-link" onClick={cancel}>{saving != null ? "Stop" : "Cancel"}</button>
          <strong>Trim clip</strong>
          <button className="c2-link c2-link--strong" onClick={save} disabled={saving != null}>Save</button>
        </header>
        {context && <p className="c2-caption c2-clipedit__context">{context}</p>}

        <div className="c2-clipedit__stage" onClick={toggle}>
          <video ref={video} src={picked.webPath} playsInline muted={!audio} preload="auto"
            onTimeUpdate={onTime} onPlay={() => { setPlaying(true); setPrimed(true); }} onPause={() => setPlaying(false)}
            onSeeked={() => setSeeking(false)}
            onLoadedMetadata={() => { seek(trim.start); prime(); }} aria-label="Video preview" />
          {!playing && (!primed || seeking) && stills.length > 0 && (
            <img className="c2-clipedit__still" alt="" aria-hidden
              src={stills[Math.min(stills.length - 1, Math.max(0, Math.floor((now / Math.max(dur, 0.01)) * stills.length)))]} />
          )}
          {!playing && saving == null && <span className="c2-clipedit__play" aria-hidden>▶</span>}
        </div>

        <div className="c2-clipedit__meta">
          <span><strong>{clock(len)}</strong> selected · up to {clock(MAX_CLIP_S)}</span>
          <span className="c2-muted">{clock(now)} / {clock(dur)}</span>
        </div>

        <div className="c2-clipedit__track" ref={track} onPointerDown={down("seek")} onPointerMove={move} onPointerUp={(e) => up(e)} onPointerCancel={() => up()}>
          <div className="c2-clipedit__frames">{thumbs.map((t, i) => <img key={i} src={t} alt="" />)}</div>
          <div className="c2-clipedit__dim" style={{ left: 0, width: pct(trim.start) }} />
          <div className="c2-clipedit__dim" style={{ left: pct(trim.end), right: 0 }} />
          <div className="c2-clipedit__sel" style={{ left: pct(trim.start), width: pct(len) }} onPointerDown={down("slide")}>
            <span className="c2-clipedit__handle c2-clipedit__handle--l" role="slider" tabIndex={0} aria-label="Clip start"
              aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(trim.start)} aria-valuetext={clock(trim.start)}
              onPointerDown={down("start")} onKeyDown={key("start")} />
            <span className="c2-clipedit__handle c2-clipedit__handle--r" role="slider" tabIndex={0} aria-label="Clip end"
              aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(trim.end)} aria-valuetext={clock(trim.end)}
              onPointerDown={down("end")} onKeyDown={key("end")} />
          </div>
          {marker != null && (
            <div className="c2-clipedit__marker" style={{ left: pct(marker) }} title="Photo time"><span>Photo time</span></div>
          )}
          <div className="c2-clipedit__cover" style={{ left: pct(cover) }} aria-hidden />
          <div className="c2-clipedit__head-line" style={{ left: pct(now) }} role="slider" aria-label="Playhead"
            aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(now)} aria-valuetext={clock(now)}
            onPointerDown={down("seek")}><span /></div>
        </div>

        <div className="c2-clipedit__controls">
          <button className="c2-btn c2-btn--outline" onClick={toggle} disabled={saving != null}>{playing ? "Pause" : "Play"}</button>
          <button className="c2-btn c2-btn--outline" disabled={saving != null || now < trim.start || now > trim.end}
            onClick={() => setCover(now)}>Use this frame as cover</button>
          <button className="c2-list-row" role="switch" aria-checked={audio} onClick={() => setAudio((a) => !a)} disabled={saving != null}>
            <span className="c2-list-row__body"><span className="c2-list-row__title">Original sound</span></span>
            <span className={`c2-switch${audio ? " is-on" : ""}`} aria-hidden><span /></span>
          </button>
        </div>

        {saving != null && (
          <div className="c2-clipedit__saving" role="status">
            Saving clip… {Math.round(saving * 100)}%
            <div className="c2-progress"><span style={{ width: `${Math.round(saving * 100)}%` }} /></div>
          </div>
        )}
        {err && <p className="c2-caption" style={{ color: "var(--amber)", padding: "0 16px" }}>{err}</p>}
        <p className="c2-caption c2-clipedit__note">Saves a copy up to 30 seconds. Your original video isn't changed.</p>
      </div>
    </Overlay>
  );
}
