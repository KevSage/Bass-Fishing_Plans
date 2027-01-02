// src/features/highlights/Highlights.tsx
//
// Catch Highlights around the editor: Add video (Pro, iOS app), clip thumbnails with
// duration and upload state, the full-screen player, a catch's Highlights section, and the
// Lake Home tile (one muted inline clip, Wi-Fi only; poster and tap to play otherwise).

import { lbOz } from "@/lib/weight";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { Overlay } from "@/design/Overlay";
import { Close, More, Plus } from "@/design/icons";
import { VideoHighlight, canAddClips, mayAutoplay, type PickedVideo } from "@/lib/highlights/native";
import { deleteClip, featureClip, lakeClip, listClips, type ClipItem } from "@/lib/highlights/api";
import { dropClip, enqueueClip, onClipUploaded, useHighlightQueue, type QueuedClip } from "@/lib/highlights/queue";
import { clock } from "@/lib/highlights/trim";
import { ClipEditor, editableClip, forgetEditable, type EditedClip } from "./ClipEditor";

const cap = (s?: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

/** "Largemouth · 3 lb 3 oz · Dec 20" */
export function catchLine(c?: { species?: string | null; weight?: number | null; lure?: string | null; date?: string | null } | null): string {
  if (!c) return "";
  const day = c.date ? new Date(`${String(c.date).slice(0, 10)}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" }) : null;
  return [cap(c.species), c.weight ? lbOz(Number(c.weight)) : null, c.lure ? cap(c.lure) : null, day].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------- Add video
/** "Add video": Pro and the iOS app. Picks a video, opens the editor, hands back the saved clip. */
export function AddVideoButton({ context, photoTime, onClip, className = "c2-btn c2-btn--outline", label, onUpgrade }: {
  context?: string | null; photoTime?: string | null; onClip: (clip: EditedClip) => void; className?: string;
  /** Custom content for the button (pro: whether the angler can add video). */
  label?: (o: { pro: boolean; busy: boolean }) => ReactNode;
  /** Free users: instead of going to the upgrade page. */
  onUpgrade?: () => void;
}) {
  const navigate = useNavigate();
  const { status } = useMemberStatus();
  const [picked, setPicked] = useState<PickedVideo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!canAddClips()) return null;
  const pro = !!status?.is_member;
  const pick = async () => {
    if (!pro) { if (onUpgrade) onUpgrade(); else navigate("/upgrade"); return; }
    setErr(null);
    setBusy(true);
    try {
      const r = await VideoHighlight.pickVideo();
      if (!("cancelled" in r)) setPicked(r);
    } catch (e: any) {
      setErr(e?.message || "That video couldn't be opened.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className={className} onClick={pick} disabled={busy}>
        {label ? label({ pro, busy }) : <><Plus size={18} /> {busy ? "Opening video…" : pro ? "Add video" : "Add video · Pro"}</>}
      </button>
      {err && <p className="c2-caption" style={{ color: "var(--amber)" }}>{err}</p>}
      {picked && (
        <ClipEditor picked={picked} context={context} photoTime={photoTime}
          onCancel={() => setPicked(null)}
          onDone={(clip) => { setPicked(null); onClip(clip); }} />
      )}
    </>
  );
}

/** Queue a saved clip for upload to a catch (server id, or the client id of a catch saved offline). */
export function queueClip(clip: EditedClip, target: { catchId?: string | null; catchClientId?: string | null }, replaces?: string | null) {
  enqueueClip({
    replaces: replaces ?? null,
    mediaId: clip.mediaId, catchId: target.catchId ?? null, catchClientId: target.catchClientId ?? null,
    clipPath: clip.exported.path, posterPath: clip.exported.posterPath ?? null, posterWebPath: clip.exported.posterWebPath ?? null,
    meta: clip.meta,
  });
}

/** Delete a trimmed clip that never got queued (the form was cancelled, or it was removed). */
export function discardClip(clip: EditedClip) {
  void VideoHighlight.remove({ paths: [clip.exported.path, clip.exported.posterPath].filter(Boolean) as string[] }).catch(() => {});
}

/** Re-trim a clip from its source video (still on the phone until another video is picked). */
export function ReEdit({ mediaId, context, photoTime, onCancel, onDone }: {
  mediaId: string; context?: string | null; photoTime?: string | null; onCancel: () => void; onDone: (clip: EditedClip) => void;
}) {
  const e = editableClip(mediaId);
  if (!e) return null;
  return <ClipEditor picked={e.source} initial={e.edit} context={context} photoTime={photoTime} onCancel={onCancel} onDone={onDone} />;
}

// ---------------------------------------------------------------- catch form
/** The catch form's Videos: clips trimmed here wait in the form and are queued when the
 *  catch is saved (so cancelling the form never leaves a clip waiting for a catch). */
export function FormClips({ clips, onAdd, onRemove, onReplace, context, photoTime }: {
  clips: EditedClip[]; onAdd: (c: EditedClip) => void; onRemove: (c: EditedClip) => void;
  /** A clip trimmed again: swap it in (the old export is discarded by the caller). */
  onReplace?: (old: EditedClip, next: EditedClip) => void;
  context?: string | null; photoTime?: string | null;
}) {
  const [editing, setEditing] = useState<EditedClip | null>(null);
  if (!canAddClips()) return null;
  return (
    <div className="c2 c2-hl-form">
      {clips.length > 0 && (
        <div className="c2-cliprow">
          {clips.map((c) => (
            <div key={c.mediaId} className="c2-clipthumb-wrap">
              <ClipThumb poster={c.exported.posterWebPath} duration={c.meta.duration} label={`${clock(c.meta.duration)} clip. Trim again`}
                onClick={onReplace && editableClip(c.mediaId) ? () => setEditing(c) : undefined} />
              <button type="button" className="c2-link" onClick={() => onRemove(c)}>Remove</button>
            </div>
          ))}
        </div>
      )}
      <AddVideoButton context={context} photoTime={photoTime} onClip={onAdd} />
      {clips.length > 0 && <p className="c2-caption">Tap a clip to trim it again. Uploads after you save the catch, when you have signal.</p>}
      {editing && (
        <ReEdit mediaId={editing.mediaId} context={context} photoTime={photoTime} onCancel={() => setEditing(null)}
          onDone={(next) => { const old = editing; setEditing(null); forgetEditable(old.mediaId); onReplace?.(old, next); }} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- thumbs + player
export function ClipThumb({ poster, duration, state, note, progress, onClick, label }: {
  poster?: string | null; duration?: number | null; state?: QueuedClip["state"] | "ready"; note?: string | null;
  progress?: number; onClick?: () => void; label: string;
}) {
  return (
    <button className="c2-clipthumb" onClick={onClick} aria-label={label} disabled={!onClick}>
      {poster ? <img src={poster} alt="" /> : <span className="c2-clipthumb__blank" />}
      {duration != null && <span className="c2-clipthumb__dur">▶ {clock(duration)}</span>}
      {state && state !== "ready" && (
        <span className={`c2-clipthumb__state${state === "failed" ? " is-failed" : ""}`}>
          {state === "uploading" ? `Uploading ${Math.round((progress || 0) * 100)}%` : state === "failed" ? "Not uploaded" : "Waiting to upload"}
        </span>
      )}
      {note && state === "failed" && <span className="c2-visually-hidden">{note}</span>}
    </button>
  );
}

export function ClipPlayer({ item, onClose, onChanged, onOpenCatch, onTrimAgain, onCover }: {
  item: ClipItem; onClose: () => void; onChanged?: () => void; onOpenCatch?: (catchId: string) => void;
  /** Shown when this clip's source video is still on the phone. */
  onTrimAgain?: () => void;
  /** Make this clip's still lead the catch. */
  onCover?: () => Promise<unknown>;
}) {
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); onChanged?.(); } finally { setBusy(false); setMenu(false); }
  };
  return (
    <Overlay>
      <div className="c2 c2-clipplayer" role="dialog" aria-label="Highlight">
        <div className="c2-clipplayer__bar">
          <button className="c2-icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
          <span className="c2-clipplayer__title">{catchLine(item.catch) || "Highlight"}</span>
          <button className="c2-icon-btn" onClick={() => setMenu((m) => !m)} aria-label="Clip options"><More /></button>
        </div>
        {item.url
          ? <video className="c2-clipplayer__video" src={item.url} poster={item.poster_url || undefined} controls autoPlay playsInline />
          : <p className="c2-muted" style={{ padding: 24 }}>This clip isn't available right now.</p>}
        {onOpenCatch && <button className="c2-btn c2-btn--outline c2-clipplayer__catch" onClick={() => onOpenCatch(item.catch_id)}>View catch</button>}
        {menu && (
          <div className="c2-clipplayer__menu">
            {onTrimAgain && (
              <button className="c2-list-row" disabled={busy} onClick={() => { setMenu(false); onTrimAgain(); }}>
                <span className="c2-list-row__body"><span className="c2-list-row__title">Trim again</span>
                  <span className="c2-list-row__sub">Change the start, end, cover or sound</span></span>
              </button>
            )}
            {onCover && !item.cover && (
              <button className="c2-list-row" disabled={busy} onClick={() => run(onCover)}>
                <span className="c2-list-row__body"><span className="c2-list-row__title">Use as catch cover</span>
                  <span className="c2-list-row__sub">Its still leads this catch in your log and on the map</span></span>
              </button>
            )}
            <button className="c2-list-row" disabled={busy} onClick={() => run(() => featureClip(item.id, !item.featured))}>
              <span className="c2-list-row__body"><span className="c2-list-row__title">{item.featured ? "Stop featuring on this lake" : "Feature on this lake"}</span>
                <span className="c2-list-row__sub">Shown first on Lake Home</span></span>
            </button>
            <button className="c2-list-row" disabled={busy} onClick={() => run(async () => { await deleteClip(item.id); onClose(); })}>
              <span className="c2-list-row__body"><span className="c2-list-row__title" style={{ color: "#f87171" }}>Delete clip</span>
                <span className="c2-list-row__sub">The catch and its photo stay</span></span>
            </button>
          </div>
        )}
      </div>
    </Overlay>
  );
}

// ---------------------------------------------------------------- catch detail
/** A catch's Highlights: uploaded clips, clips still uploading, and Add video. */
export function CatchHighlights({ catchId, clientId, context, photoTime, manageOnly = false }: {
  catchId: string | null; clientId?: string | null; context?: string | null; photoTime?: string | null;
  /** The catch card shows ready clips in its media viewer; here only uploads in progress and Add video. */
  manageOnly?: boolean;
}) {
  const queue = useHighlightQueue();
  const [items, setItems] = useState<ClipItem[]>([]);
  const [open, setOpen] = useState<ClipItem | null>(null);
  const [reedit, setReedit] = useState<{ mediaId: string; uploaded: boolean } | null>(null);
  const realId = catchId && !catchId.startsWith("offline-") ? catchId : null;
  const load = useCallback(async () => {
    if (!realId) return;
    try { setItems((await listClips({ catch_ids: [realId] })).items); } catch { /* offline: show queued only */ }
  }, [realId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onClipUploaded((_item, q) => { if (q.catchId === realId || (clientId && q.catchClientId === clientId)) void load(); }), [load, realId, clientId]);
  const mine = queue.filter((q) => q.kind !== "photo" && ((realId && q.catchId === realId) || (clientId && q.catchClientId === clientId)));
  if (!canAddClips() && (manageOnly || !items.length)) return null;
  const shown = manageOnly ? [] : items.filter((i) => i.kind === "video");
  return (
    <div className="c2 c2-hl-section">
      <div className="c2-micro">{manageOnly ? "Videos" : "Highlights"}</div>
      {(shown.length > 0 || mine.length > 0) && (
        <div className="c2-cliprow">
          {shown.map((i) => (
            <ClipThumb key={i.id} poster={i.poster_url} duration={i.duration_s} state="ready" label={`Play ${clock(i.duration_s || 0)} clip`}
              onClick={() => setOpen(i)} />
          ))}
          {mine.map((q) => (
            <div key={q.mediaId} className="c2-clipthumb-wrap">
              <ClipThumb poster={q.posterWebPath} duration={q.meta.duration} state={q.state} note={q.note} progress={q.progress}
                label={q.state === "failed" ? `Clip not uploaded: ${q.note || ""}` : "Clip waiting to upload. Trim again"}
                onClick={q.state !== "uploading" && editableClip(q.mediaId) ? () => setReedit({ mediaId: q.mediaId, uploaded: false }) : undefined} />
              {q.state === "failed" && <button className="c2-link" onClick={() => void dropClip(q.mediaId)}>Remove</button>}
            </div>
          ))}
        </div>
      )}
      {mine.some((q) => q.state === "failed") && (
        <p className="c2-caption" style={{ color: "var(--amber)" }}>{mine.find((q) => q.state === "failed")?.note}</p>
      )}
      <AddVideoButton context={context} photoTime={photoTime}
        onClip={(clip) => queueClip(clip, { catchId: realId, catchClientId: clientId })} />
      {open && <ClipPlayer item={open} onClose={() => setOpen(null)} onChanged={load}
        onTrimAgain={editableClip(open.id) ? () => { const id = open.id; setOpen(null); setReedit({ mediaId: id, uploaded: true }); } : undefined} />}
      {reedit && (
        <ReEdit mediaId={reedit.mediaId} context={context} photoTime={photoTime} onCancel={() => setReedit(null)}
          onDone={(next) => {
            const { mediaId: oldId, uploaded } = reedit;
            setReedit(null);
            forgetEditable(oldId);
            if (uploaded) queueClip(next, { catchId: realId, catchClientId: clientId }, oldId);   // old clip deleted once this is up
            else { void dropClip(oldId); queueClip(next, { catchId: realId, catchClientId: clientId }); }
          }} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Lake Home tile
/** Lake Home: the featured (else newest) clip for this lake. One clip plays, muted, only when
 *  on screen, the app is in front and the phone is on Wi-Fi; otherwise a poster and tap to play.
 *  Keyed by lake, so a previous lake's clip never plays under a new lake's name. */
export function HighlightsTile({ lakeKey, onSeeAll }: { lakeKey: string | null; onSeeAll?: (items: ClipItem[]) => void }) {
  const [items, setItems] = useState<ClipItem[] | null>(null);
  const [auto, setAuto] = useState(false);
  const [open, setOpen] = useState<ClipItem | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);

  const load = useCallback(async () => {
    if (!lakeKey) return;
    try { setItems((await listClips({ lake_key: lakeKey })).items); } catch { setItems([]); }
  }, [lakeKey]);
  useEffect(() => { setItems(null); void load(); }, [load]);
  useEffect(() => onClipUploaded(() => void load()), [load]);
  useEffect(() => { void mayAutoplay().then(setAuto); }, []);

  const clip = useMemo(() => (items ? lakeClip(items) : null), [items]);

  // Play only while visible and in front; pause otherwise
  useEffect(() => {
    const v = vid.current, el = box.current;
    if (!v || !el || !auto || !clip) return;
    let visible = false;
    const sync = () => { if (visible && document.visibilityState === "visible") void v.play().catch(() => {}); else v.pause(); };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting && e.intersectionRatio > 0.6; sync(); }, { threshold: [0, 0.6, 1] });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    return () => { io.disconnect(); document.removeEventListener("visibilitychange", sync); v.pause(); };
  }, [auto, clip?.id]);

  if (!clip) return null;
  const c = clip.catch;
  return (
    <div className="c2-hltile" ref={box} key={lakeKey || ""}>
      <div className="c2-row-between" style={{ marginBottom: 6 }}>
        <div className="c2-micro">Catch Highlights</div>
        {onSeeAll && items && items.length > 1 && <button className="c2-link" onClick={() => onSeeAll(items)}>See all</button>}
      </div>
      <button className={`c2-hltile__media${clip.height && clip.width && clip.height > clip.width ? " is-portrait" : ""}`} onClick={() => setOpen(clip)} aria-label={`Play highlight: ${catchLine(c)}`}>
        {auto
          ? <video ref={vid} src={clip.url!} poster={clip.poster_url || undefined} muted playsInline loop preload="metadata" />
          : clip.poster_url ? <img src={clip.poster_url} alt="" /> : <span className="c2-clipthumb__blank" />}
        {!auto && <span className="c2-hltile__play" aria-hidden>▶</span>}
        <span className="c2-clipthumb__dur">{clock(clip.duration_s || 0)}</span>
      </button>
      <div className="c2-caption" style={{ marginTop: 6 }}>{catchLine(c)}</div>
      {open && <ClipPlayer item={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

/** All of a lake's clips (See all). */
export function HighlightsGallery({ items, title, onClose }: { items: ClipItem[]; title: string; onClose: () => void }) {
  const [open, setOpen] = useState<ClipItem | null>(null);
  return (
    <Overlay>
      <div role="dialog" aria-label="Catch Highlights" className="c2 c2-sheet-backdrop" onClick={onClose}>
        <div className="c2-sheet c2-sheet--tall" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between" style={{ marginBottom: 8 }}>
            <div className="c2-sheet__title" style={{ margin: 0 }}>{title}</div>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
          </div>
          <div className="c2-clipgrid">
            {items.map((i) => (
              <div key={i.id}>
                <ClipThumb poster={i.poster_url} duration={i.duration_s} state="ready" label={`Play: ${catchLine(i.catch)}`} onClick={() => setOpen(i)} />
                <div className="c2-caption" style={{ marginTop: 4 }}>{catchLine(i.catch)}</div>
              </div>
            ))}
          </div>
          {open && <ClipPlayer item={open} onClose={() => setOpen(null)} />}
        </div>
      </div>
    </Overlay>
  );
}
