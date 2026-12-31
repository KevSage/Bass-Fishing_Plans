// src/features/highlights/CatchMedia.tsx
//
// A catch's photos and clips (ChatGPT catch media boards 01–27, Dec 31 2026).
//
//   CatchMediaViewer  the card's viewer: one pager (photo or clip per slide), "2 / 3", a controls row
//                     under a clip (never over it), a thumbnail strip with + Add, and the active item's
//                     upload state. Portrait clips get a taller stage with soft blurred sides, never a crop.
//   AddFirstMedia     a saved catch with nothing attached yet.
//   AddMediaSheet     Add photo (free, six photos in all) · Add video (Pro).
//   ManageMedia       every item with its own state; cover, trim again, feature, remove.
//   MediaBadge        ▶ when a catch has video, else a photo count for two or more photos.
//
// Media never changes the catch: time, place, weather, weight and the fish count stay as they are.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Overlay } from "@/design/Overlay";
import { Camera, Chevron, Close, Frame, Plus } from "@/design/icons";
import { FishSheetFrame } from "@/features/fish/FishSheets";
import { deleteClip, featureClip, listClips, setCover, type ClipItem } from "@/lib/highlights/api";
import { VideoHighlight, canAddClips, canAddPhotos } from "@/lib/highlights/native";
import { dropClip, enqueuePhotos, onClipUploaded, retryItem, useHighlightQueue, type QueuedClip } from "@/lib/highlights/queue";
import { refreshCatchMedia } from "@/lib/highlights/catch-videos";
import { isPortrait, orderMedia, photoRoom, type MediaSlide } from "@/lib/highlights/media-order";
import { clock } from "@/lib/highlights/trim";
import { AddVideoButton, ClipPlayer, ReEdit, queueClip } from "./Highlights";
import { editableClip, forgetEditable } from "./ClipEditor";

const realIdOf = (id: string | null) => (id && !id.startsWith("offline-") ? id : null);

/** A catch's media (server items + what's still on the phone), refreshed when an upload lands. */
export function useCatchMedia(catchId: string | null, clientId?: string | null, primary?: string | null) {
  const queue = useHighlightQueue();
  const [items, setItems] = useState<ClipItem[]>([]);
  const realId = realIdOf(catchId);
  const load = useCallback(async () => {
    if (!realId) return;
    try { setItems((await listClips({ catch_ids: [realId] })).items); } catch { /* offline: show what's on the phone */ }
  }, [realId]);
  useEffect(() => { setItems([]); void load(); }, [load]);
  useEffect(() => onClipUploaded((_i, q) => { if (q.catchId === realId || (clientId && q.catchClientId === clientId)) void load(); }), [load, realId, clientId]);
  const queued = useMemo(() => queue.filter((q) => (realId && q.catchId === realId) || (clientId && q.catchClientId === clientId)), [queue, realId, clientId]);
  const slides = useMemo(() => orderMedia(primary || null, items, queued), [primary, items, queued]);
  const reload = useCallback(async () => { await load(); refreshCatchMedia(); }, [load]);
  return { items, queued, slides, reload, realId };
}
type Media = ReturnType<typeof useCatchMedia>;

const stateText = (q: QueuedClip) =>
  q.state === "uploading" ? `Uploading ${Math.round((q.progress || 0) * 100)}%` : q.state === "failed" ? "Not uploaded" : "Waiting to upload";

// ---------------------------------------------------------------- viewer
export function CatchMediaViewer({ media, canEdit, onAdd, compact = false, context, photoTime, label }: {
  media: Media;
  canEdit?: boolean;
  /** + in the strip (opens Add media). */
  onAdd?: () => void;
  /** The map pin's card: smaller stage, nothing plays until tapped. */
  compact?: boolean;
  context?: string | null; photoTime?: string | null;
  label?: string;
}) {
  const { slides, reload, realId, queued } = media;
  const pager = useRef<HTMLDivElement>(null);
  const vids = useRef<Map<string, HTMLVideoElement>>(new Map());
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [full, setFull] = useState<ClipItem | null>(null);
  const [reedit, setReedit] = useState<string | null>(null);
  const active = slides[Math.min(index, slides.length - 1)];

  // Keep the selection on the same item when the list changes (an upload lands, a cover moves)
  const activeKey = useRef<string | null>(null);
  useEffect(() => {
    const i = activeKey.current ? slides.findIndex((s) => s.key === activeKey.current) : -1;
    if (i >= 0 && i !== index) { setIndex(i); pager.current?.scrollTo({ left: i * (pager.current.clientWidth || 1) }); }
    else if (index >= slides.length && slides.length) setIndex(slides.length - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides.map((s) => s.key).join("|")]);
  useEffect(() => { activeKey.current = active?.key ?? null; }, [active?.key]);

  const pauseAll = () => vids.current.forEach((v) => v.pause());
  const onScroll = () => {
    const el = pager.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
    if (i !== index) { setIndex(i); pauseAll(); setTime(0); }
  };
  const go = (i: number) => { pauseAll(); pager.current?.scrollTo({ left: i * (pager.current.clientWidth || 1), behavior: "smooth" }); };
  const activeVideo = () => (active ? vids.current.get(active.key) : undefined);
  const toggle = () => {
    const v = activeVideo();
    if (!v) return;
    if (v.paused) { pauseAll(); void v.play(); } else v.pause();
  };

  if (!slides.length) return null;
  const isVideo = active?.kind === "video" && active.state === "ready" && !!active.video;
  const dur = active?.duration || 0;
  const stageClass = active?.kind === "video" ? (isPortrait(active) ? " is-portrait" : " is-wide") : " is-photo";
  const q = active?.queued;

  return (
    <div className={`c2-cmv${compact ? " is-compact" : ""}`} aria-label={label}>
      <div className={`c2-cmv__stage${stageClass}`}>
        <div className="c2-cmv__pager" ref={pager} onScroll={onScroll}>
          {slides.map((s) => (
            <div key={s.key} className={`c2-cmv__slide${s.kind === "video" ? " is-video" : ""}`}>
              {s.kind === "video" && s.image && <img className="c2-cmv__blur" src={s.image} alt="" aria-hidden />}
              {s.kind === "video" && s.state === "ready" && s.video ? (
                <video ref={(el) => { if (el) vids.current.set(s.key, el); else vids.current.delete(s.key); }}
                  src={s.video} poster={s.image || undefined} playsInline preload="metadata" muted={muted}
                  onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
                  onTimeUpdate={(e) => s.key === active?.key && setTime(e.currentTarget.currentTime)}
                  onClick={toggle} aria-label={`Video, ${clock(s.duration || 0)}`} />
              ) : s.image ? (
                <img className={s.kind === "video" ? "c2-cmv__fit" : ""} src={s.image} alt="" />
              ) : <span className="c2-cmv__blank"><Camera size={28} /></span>}
              {s.kind === "video" && s.key === active?.key && !playing && s.state === "ready" && s.video && (
                <button className="c2-cmv__play" onClick={toggle} aria-label="Play video">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>
                </button>
              )}
              {s.state !== "ready" && <span className={`c2-cmv__state${s.state === "failed" ? " is-failed" : ""}`}>{stateText(s.queued!)}</span>}
            </div>
          ))}
        </div>
        <span className="c2-cmv__count">{index + 1} / {slides.length}{active?.kind === "video" && dur ? ` · ${clock(dur)}` : ""}</span>
      </div>

      {isVideo && (
        <div className="c2-cmv__controls">
          <button onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            {playing
              ? <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              : <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>}
          </button>
          <span className="c2-cmv__time">{clock(time)}</span>
          <input type="range" min={0} max={Math.max(0.1, dur)} step={0.05} value={Math.min(time, dur)} aria-label="Seek"
            onChange={(e) => { const v = activeVideo(); const t = Number(e.target.value); if (v) v.currentTime = t; setTime(t); }}
            style={{ ["--p" as any]: `${dur ? (Math.min(time, dur) / dur) * 100 : 0}%` }} />
          <span className="c2-cmv__time">{clock(dur)}</span>
          {active.item?.audio !== false
            ? <button onClick={() => setMuted((m) => !m)} aria-label={muted ? "Turn sound on" : "Turn sound off"}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M11 5L6 9H3v6h3l5 4z" fill="currentColor" />{muted ? <><path d="M22 9l-6 6" /><path d="M16 9l6 6" /></> : <><path d="M15.5 8.5a5 5 0 010 7" /><path d="M18.5 5.5a9 9 0 010 13" /></>}
                </svg>
              </button>
            : <span className="c2-cmv__nosound">No sound</span>}
          <button onClick={() => { pauseAll(); setFull(active.item!); }} aria-label="Full screen and clip options"><Frame size={20} /></button>
        </div>
      )}

      {(slides.length > 1 || (canEdit && onAdd)) && (
        <div className="c2-cmv__strip" role="tablist" aria-label="Photos and videos">
          {slides.map((s, i) => (
            <button key={s.key} role="tab" aria-selected={i === index} className={`c2-cmv__thumb${i === index ? " is-on" : ""}`} onClick={() => go(i)}
              aria-label={`${s.kind === "video" ? "Video" : "Photo"} ${i + 1} of ${slides.length}${s.cover ? ", cover" : ""}`}>
              {s.image ? <img src={s.image} alt="" loading="lazy" /> : <span className="c2-cmv__blank" />}
              {s.kind === "video" && <span className="c2-cmv__tplay" aria-hidden>▶</span>}
              {s.state === "failed" && <span className="c2-cmv__tfail" aria-hidden>!</span>}
            </button>
          ))}
          {canEdit && onAdd && <button className="c2-cmv__add" onClick={onAdd} aria-label="Add photo or video"><Plus size={22} /></button>}
        </div>
      )}

      {q && !compact && (
        <div className={`c2-cmv__upload${q.state === "failed" ? " is-failed" : ""}`}>
          <div className="c2-row-between">
            <strong>{stateText(q)}</strong>
            {q.state === "failed" ? <button className="c2-cdx__link" onClick={() => retryItem(q.mediaId)}>Retry</button>
              : <span>{q.kind === "photo" ? "Photo" : "Clip"}</span>}
          </div>
          {q.state === "uploading" && <div className="c2-cmv__bar"><i style={{ width: `${Math.round((q.progress || 0) * 100)}%` }} /></div>}
          <span>{q.state === "failed" ? (q.note || "Saved on this phone. Check your connection.")
            : q.state === "uploading" ? "You can leave this screen." : q.note || "Saved on this phone. It uploads when you have signal."}</span>
        </div>
      )}

      {full && (
        <ClipPlayer item={full} onClose={() => setFull(null)} onChanged={reload}
          onCover={realId ? async () => { await setCover(realId, full.id); await reload(); } : undefined}
          onTrimAgain={editableClip(full.id) ? () => { const id = full.id; setFull(null); setReedit(id); } : undefined} />
      )}
      {reedit && (
        <ReEdit mediaId={reedit} context={context} photoTime={photoTime} onCancel={() => setReedit(null)}
          onDone={(next) => { const old = reedit; setReedit(null); forgetEditable(old); queueClip(next, { catchId: realId, catchClientId: queued[0]?.catchClientId ?? null }, old); }} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- empty + add
export function AddFirstMedia({ onAdd }: { onAdd: (what: "photo" | "video") => void }) {
  return (
    <div className="c2-cmv__first">
      <Camera size={30} />
      <strong>Add the first photo or clip</strong>
      <span>This catch is already saved.</span>
      <div>
        {canAddPhotos() && <button className="c2-btn c2-btn--outline" onClick={() => onAdd("photo")}>Add photo</button>}
        {canAddClips() && <button className="c2-btn c2-btn--outline" onClick={() => onAdd("video")}>Add video</button>}
      </div>
    </div>
  );
}

/** Pick up to `room` photos and queue them for this catch. */
export async function addPhotos(room: number, target: { catchId?: string | null; catchClientId?: string | null }): Promise<string | null> {
  if (room <= 0) return "This catch has six photos. Remove one to add another.";
  try {
    const { photos } = await VideoHighlight.pickPhotos({ limit: room });
    enqueuePhotos(photos.slice(0, room), target);
    return null;
  } catch (e: any) {
    return e?.message || "Those photos couldn't be opened.";
  }
}

export function AddMediaSheet({ media, clientId, context, photoTime, start, onClose }: {
  media: Media; clientId?: string | null; context?: string | null; photoTime?: string | null;
  /** Open straight into one action (the empty card's buttons). */
  start?: "photo" | "video";
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const room = photoRoom(media.slides);
  const target = { catchId: media.realId, catchClientId: clientId ?? null };
  const [err, setErr] = useState<string | null>(null);
  const videoBtn = useRef<HTMLDivElement>(null);
  const pickPhotos = async () => {
    const e = await addPhotos(room, target);
    if (e) setErr(e); else onClose();
  };
  useEffect(() => {
    if (start === "photo") void pickPhotos();
    if (start === "video") videoBtn.current?.querySelector("button")?.click();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <FishSheetFrame top title="Add media" onClose={onClose}>
      {context && <p className="c2-fsheet__meta">{context}</p>}
      <div className="c2-acct-group">
        {canAddPhotos() && (
          <button className="c2-acct-row" onClick={pickPhotos} disabled={room <= 0}>
            <span className="c2-acct-row__icon"><Camera size={20} /></span>
            <span className="c2-acct-row__label">Add photo</span>
            <span className="c2-acct-row__value">{room > 0 ? `${room} more` : "Six photos"}</span>
            <Chevron size={18} color="var(--muted)" />
          </button>
        )}
        <div ref={videoBtn}>
          <AddVideoButton className="c2-acct-row" context={context} photoTime={photoTime}
            onUpgrade={() => { onClose(); navigate("/upgrade"); }}
            onClip={(clip) => { queueClip(clip, target); onClose(); }}
            label={({ pro, busy }) => (
              <>
                <span className="c2-acct-row__icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3z" /></svg>
                </span>
                <span className="c2-acct-row__label">{busy ? "Opening video…" : "Add video"}</span>
                <span className="c2-acct-row__value">{pro ? "Up to 30 sec" : "Pro"}</span>
                <Chevron size={18} color="var(--muted)" />
              </>
            )} />
        </div>
      </div>
      {room <= 0 && <p className="c2-fsheet__meta">Remove a photo to add another. Videos don't count toward the six.</p>}
      {err && <p className="c2-fsheet__meta" style={{ color: "var(--amber)" }}>{err}</p>}
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- manage
const itemTitle = (s: MediaSlide, slides: MediaSlide[]) => {
  const n = slides.filter((x) => x.kind === s.kind).indexOf(s) + 1;
  return s.kind === "video" ? `Clip ${n}${s.duration ? ` · ${clock(s.duration)}` : ""}` : `Photo ${n}`;
};

export function ManageMedia({ media, clientId, context, photoTime, onEditCatch, onClose }: {
  media: Media; clientId?: string | null; context?: string | null; photoTime?: string | null;
  /** The catch's own photo is changed in Edit catch. */
  onEditCatch?: () => void;
  onClose: () => void;
}) {
  const { slides, reload, realId } = media;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MediaSlide | null>(null);
  const [cover, setCoverOpen] = useState(false);
  const [confirm, setConfirm] = useState<MediaSlide | null>(null);
  const [reedit, setReedit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const coverKey = slides[0]?.key;
  const lead = slides[0];

  const status = (s: MediaSlide) =>
    s.queued ? stateText(s.queued) : s.key === coverKey ? "Catch cover" : s.item?.featured ? "Featured on this lake" : s.primary ? "The catch's photo" : "Uploaded";
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await reload(); } finally { setBusy(false); } };
  const makeCover = (s: MediaSlide) => run(async () => { if (realId) await setCover(realId, s.primary ? null : s.item!.id); });
  const remove = (s: MediaSlide) => run(async () => {
    if (s.queued) await dropClip(s.queued.mediaId);
    else if (s.item) await deleteClip(s.item.id);
  });
  // What leads after removing the cover (board 25): the catch's photo, else the next photo, else a clip's still
  const after = (s: MediaSlide) => {
    const rest = slides.filter((x) => x !== s && x.state !== "failed");
    const next = rest.find((x) => x.primary) || rest.find((x) => x.kind === "photo") || rest.find((x) => x.kind === "video");
    return next ? `${itemTitle(next, slides)}${next.kind === "video" ? "'s still" : ""} will lead this catch in your log and on the map.` : "This catch will have no photo or clip.";
  };

  return (
    <Overlay>
      <div className="c2 c2-lib c2-cmm" role="dialog" aria-label="Manage media">
        <header className="c2-lib__head">
          <div className="c2-row-between" style={{ alignItems: "center" }}>
            <button className="c2-detail__back" onClick={onClose}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Catch</button>
            {(canAddClips() || canAddPhotos()) && <button className="c2-cdx__link" onClick={() => setAdding(true)}>+ Add media</button>}
          </div>
          <h1 className="c2-lib__title">Manage media</h1>
          <p className="c2-lib__kicker" style={{ marginTop: 4 }}>{slides.length} {slides.length === 1 ? "item" : "items"}</p>
        </header>
        <div className="c2-cmm__body">
          {slides.length === 0 ? <p className="c2-detail__p">No photos or clips yet.</p> : (
            <div className="c2-cmm__list">
              {slides.map((s) => (
                <div key={s.key} className="c2-cmm__row">
                  <span className="c2-cmm__thumb">{s.image ? <img src={s.image} alt="" /> : null}{s.kind === "video" && <i aria-hidden>▶</i>}</span>
                  <span className="c2-cmm__text">
                    <strong>{itemTitle(s, slides)}</strong>
                    <span className={s.state === "failed" ? "is-failed" : ""}>{status(s)}</span>
                  </span>
                  {s.state === "failed" ? <button className="c2-cdx__link" onClick={() => retryItem(s.queued!.mediaId)}>Retry</button>
                    : s.state === "ready" ? <button className="c2-cdx__link" onClick={() => setEditing(s)}>Edit</button>
                    : <button className="c2-cdx__link" onClick={() => setConfirm(s)}>Remove</button>}
                </div>
              ))}
            </div>
          )}
          {slides.filter((s) => s.state === "ready").length > 1 && realId && (
            <button className="c2-btn c2-ins__secondary" style={{ marginTop: 16 }} onClick={() => setCoverOpen(true)}>Choose catch cover</button>
          )}
          {slides.some((s) => s.kind === "video") && (
            <div className="c2-cmm__note"><span>Lake video</span>The featured clip leads your private lake feed. Changing the catch cover leaves it in place.</div>
          )}
          {slides.some((s) => s.queued) && (
            <div className="c2-cmm__note"><span>Catch saved</span>Everything is on this phone. Uploads continue when a connection is available.</div>
          )}
        </div>
      </div>

      {adding && <AddMediaSheet media={media} clientId={clientId} context={context} photoTime={photoTime} onClose={() => setAdding(false)} />}

      {editing && (
        <FishSheetFrame top title={itemTitle(editing, slides)} onClose={() => setEditing(null)}>
          <div className="c2-acct-group">
            {editing.key !== coverKey && realId && (
              <button className="c2-acct-row" disabled={busy} onClick={async () => { await makeCover(editing); setEditing(null); }}>
                <span className="c2-acct-row__label">Use as catch cover</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
            {editing.kind === "video" && editing.item && editableClip(editing.item.id) && (
              <button className="c2-acct-row" onClick={() => { const id = editing.item!.id; setEditing(null); setReedit(id); }}>
                <span className="c2-acct-row__label">Trim again</span><span className="c2-acct-row__value">Start, end, cover, sound</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
            {editing.kind === "video" && editing.item && (
              <button className="c2-acct-row" disabled={busy} onClick={async () => { await run(() => featureClip(editing.item!.id, !editing.item!.featured)); setEditing(null); }}>
                <span className="c2-acct-row__label">{editing.item.featured ? "Stop featuring on this lake" : "Feature on this lake"}</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
            {editing.primary && onEditCatch && (
              <button className="c2-acct-row" onClick={() => { setEditing(null); onClose(); onEditCatch(); }}>
                <span className="c2-acct-row__label">Change in Edit catch</span><span className="c2-acct-row__value">The catch's own photo</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
            {!editing.primary && (
              <button className="c2-acct-row" onClick={() => { setConfirm(editing); setEditing(null); }}>
                <span className="c2-acct-row__label is-danger">{editing.kind === "video" ? "Delete clip" : "Remove photo"}</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
          </div>
          {editing.kind === "video" && editing.item && !editableClip(editing.item.id) && (
            <p className="c2-fsheet__meta">To trim this clip differently, add the video again from your library.</p>
          )}
        </FishSheetFrame>
      )}

      {confirm && (
        <FishSheetFrame top title={confirm.kind === "video" ? `Delete ${itemTitle(confirm, slides).split(" ·")[0].toLowerCase()}?` : "Remove this photo?"} onClose={() => setConfirm(null)}>
          <p className="c2-fsheet__meta">
            {confirm.kind === "video" ? "This removes the video from this catch and your lake feed. " : ""}
            {confirm === lead ? after(confirm) : "Your catch and its other photos and clips stay."}
          </p>
          <button className="c2-btn c2-cdx__danger" disabled={busy} onClick={async () => { const c = confirm; setConfirm(null); await remove(c); }}>
            {confirm.kind === "video" ? "Delete clip" : "Remove photo"}
          </button>
          <button className="c2-btn c2-ins__secondary" style={{ marginTop: 8 }} onClick={() => setConfirm(null)}>Cancel</button>
        </FishSheetFrame>
      )}

      {cover && <CoverPicker media={media} onClose={() => setCoverOpen(false)} />}
      {reedit && (
        <ReEdit mediaId={reedit} context={context} photoTime={photoTime} onCancel={() => setReedit(null)}
          onDone={(next) => { const old = reedit; setReedit(null); forgetEditable(old); queueClip(next, { catchId: realId, catchClientId: clientId ?? null }, old); }} />
      )}
    </Overlay>
  );
}

/** Choose what leads the catch in the log and on the map (board 17). */
function CoverPicker({ media, onClose }: { media: Media; onClose: () => void }) {
  const ready = media.slides.filter((s) => s.state === "ready" && s.image);
  const [pick, setPick] = useState<MediaSlide | null>(ready[0] || null);
  const [busy, setBusy] = useState(false);
  if (!pick) return null;
  const title = itemTitle(pick, media.slides);
  return (
    <Overlay>
      <div className="c2 c2-lib c2-cmm" role="dialog" aria-label="Catch cover">
        <header className="c2-lib__head">
          <button className="c2-detail__back" onClick={onClose}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Cancel</button>
          <h1 className="c2-lib__title">Catch cover</h1>
        </header>
        <div className="c2-cmm__cover"><img src={pick.image!} alt="" /><span>{title}{pick.kind === "video" ? " · Cover frame" : ""}</span></div>
        <div className="c2-cmm__body">
          <div className="c2-cmv__strip">
            {ready.map((s) => (
              <button key={s.key} className={`c2-cmv__thumb${s === pick ? " is-on" : ""}`} onClick={() => setPick(s)} aria-label={itemTitle(s, media.slides)}>
                <img src={s.image!} alt="" />{s.kind === "video" && <span className="c2-cmv__tplay" aria-hidden>▶</span>}
              </button>
            ))}
          </div>
          <h2 className="c2-detail__h2" style={{ marginTop: 18 }}>Lead with {title.split(" ·")[0].toLowerCase()}</h2>
          <p className="c2-detail__p">{pick.kind === "video" ? "Its still frame" : "This photo"} will represent this catch in your log and on the map.</p>
          <button className="c2-btn c2-ins__primary" style={{ marginTop: 18 }} disabled={busy || !media.realId}
            onClick={async () => { setBusy(true); try { await setCover(media.realId!, pick.primary ? null : pick.item!.id); await media.reload(); onClose(); } finally { setBusy(false); } }}>
            Use as catch cover
          </button>
        </div>
      </div>
    </Overlay>
  );
}

// ---------------------------------------------------------------- lists
/** ▶ when a catch has video; else a photo count when it has two or more photos (board 12). */
export function MediaBadge({ videos, photos }: { videos?: number; photos?: number }) {
  if (videos) return <span className="c2-vbadge" aria-label={`${videos} video${videos > 1 ? "s" : ""}`}>▶</span>;
  if (photos && photos >= 2) {
    return (
      <span className="c2-vbadge c2-vbadge--photos" aria-label={`${photos} photos`}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><rect x="7" y="3" width="14" height="14" rx="2" /><path d="M3 7v12a2 2 0 002 2h12" /></svg>
        {photos}
      </span>
    );
  }
  return null;
}

/** A compact media card for a catch pin (boards 22–23): media and key facts over the map, Open catch for
 *  the full card. Nothing plays until tapped; switching pins replaces the card. */
export function CatchPinCard({ title, line, catchId, clientId, photo, onOpen, onClose }: {
  title: string; line: string; catchId: string | null; clientId?: string | null; photo: string | null;
  onOpen: () => void; onClose: () => void;
}) {
  const media = useCatchMedia(catchId, clientId, photo);
  return (
    <div className="c2 c2-pincard" role="dialog" aria-label={title}>
      <div className="c2-fsheet__handle" aria-hidden />
      <div className="c2-fsheet__head">
        <h2>{title}</h2>
        <button className="c2-fsheet__x" onClick={onClose} aria-label="Close"><Close size={22} /></button>
      </div>
      <p className="c2-fsheet__meta">{line}</p>
      {media.slides.length > 0 && <CatchMediaViewer key={catchId || clientId || ""} media={media} compact />}
      <button className="c2-btn c2-ins__primary" style={{ marginTop: 12 }} onClick={onOpen}>Open catch</button>
    </div>
  );
}
