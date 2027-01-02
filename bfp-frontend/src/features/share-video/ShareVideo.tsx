// src/features/share-video/ShareVideo.tsx
//
// Share video (ChatGPT social v2 boards 01–21, Dec 31 2026; Kevin: Lure reveal and caption in for March).
// Makes a separate MP4 for sharing from one saved clip; the saved clip, the catch cover and the lake
// feature are never changed. One recipe (lib/share-video/recipe.ts) drives the preview and the
// export; the overlays are drawn once (overlays.ts) and the phone composites them (ShareRenderer.swift).
//
// Screens: choose a clip (02, skipped for one clip) → Share video (03) → Format (04–07) /
// Appearance (08, 19) → Review (14) → Creating (15) → Ready + iOS share sheet (16–17) → Caption (21).
// More space / no connection (18) keep the edits for a retry.
//
// Privacy: lake name is off on every new share and resets when the clip changes; the copy holds only
// the picture, the overlays and (optionally) the original sound. No coordinates, map, time or notes.

import { lbOz } from "@/lib/weight";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { Overlay } from "@/design/Overlay";
import { Chevron } from "@/design/icons";
import { listClips } from "@/lib/highlights/api";
import type { MediaSlide } from "@/lib/highlights/media-order";
import { VideoHighlight, type ShareCopy } from "@/lib/highlights/native";
import { buildOverlays, pngBase64, type BuiltOverlays } from "@/lib/share-video/overlays";
import {
  CENTER, alphaAt, canLureReveal, caption, clampCrop, effectiveStyle, formatLabel, formatSeconds, needsBackground, newSettings,
  openerSeconds, outputSize, pictureRect, shapeChanges, totalSeconds, type ShareFacts, type ShareFormat, type ShareSettings,
  type ShareStyle, type Size,
} from "@/lib/share-video/recipe";

type Screen = "choose" | "edit" | "format" | "appearance" | "review" | "render" | "ready" | "error" | "caption";
type Failure = { title: string; body: string; retry: "render" | "download" };

/** The clips a catch can share: ready ones (fetched when the copy is made) and ones still on the phone. */
export function shareableClips(slides: MediaSlide[]): MediaSlide[] {
  return slides.filter((s) => s.kind === "video" && ((s.state === "ready" && !!s.video) || (!!s.queued && !!s.queued.clipPath)));
}

const playable = (s: MediaSlide) => (s.queued?.clipPath ? Capacitor.convertFileSrc(s.queued.clipPath) : s.video || "");
const clipSound = (s: MediaSlide) => (s.queued ? s.queued.meta.audio !== false : s.item ? s.item.audio !== false : true);
const shapeWord = (s: MediaSlide) => {
  const w = s.width || 0, h = s.height || 0;
  return !w || !h ? "" : w > h * 1.15 ? "Landscape" : h > w * 1.15 ? "Portrait" : "Square";
};

export function ShareVideo({ clips, facts, onClose }: { clips: MediaSlide[]; facts: ShareFacts; onClose: () => void }) {
  const [clipKey, setClipKey] = useState(clips[0]?.key);
  const clip = clips.find((c) => c.key === clipKey) || clips[0];
  const clipNo = Math.max(1, clips.indexOf(clip) + 1);
  const [screen, setScreen] = useState<Screen>(clips.length > 1 ? "choose" : "edit");
  const [settings, setSettings] = useState<ShareSettings>(() => newSettings(clip ? clipSound(clip) : false));
  const [meta, setMeta] = useState<{ duration: number; size: Size } | null>(null);
  const [overlays, setOverlays] = useState<BuiltOverlays | null>(null);
  const [guide, setGuide] = useState(false);
  const [progress, setProgress] = useState<{ stage: "fetch" | "render"; p: number }>({ stage: "render", p: 0 });
  const [copy, setCopy] = useState<ShareCopy | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const localPath = useRef<string | null>(null);
  const cancelled = useRef(false);
  const sheetOpened = useRef(false);

  const size: Size = meta?.size || { w: clip?.width || 1080, h: clip?.height || 1920 };
  const duration = meta?.duration || clip?.duration || 0;
  const hasSound = clip ? clipSound(clip) : false;
  const style = effectiveStyle(settings, size, facts);
  const set = (p: Partial<ShareSettings>) => setSettings((s) => ({ ...s, ...p }));

  // A new clip is a new share: lake back off, sound from that clip's saved choice
  const chooseClip = (key: string) => {
    if (key === clipKey) return;
    const next = clips.find((c) => c.key === key);
    setClipKey(key);
    setMeta(null);
    localPath.current = null;
    setSettings((s) => ({ ...s, lake: false, sound: next ? clipSound(next) : false, crops: {} }));
  };

  // Overlays for the current look (crop changes don't redraw them)
  useEffect(() => {
    if (!clip) return;
    let live = true;
    void buildOverlays(settings, size, style, facts, duration).then((o) => { if (live) setOverlays(o); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.format, settings.lake, settings.closing, settings.fit, style, size.w, size.h, duration, facts, clip?.key]);

  // Files made for this share go when the flow closes
  useEffect(() => () => { void VideoHighlight.clearShare().catch(() => {}); }, []);

  const fetchSource = useCallback(async (): Promise<string> => {
    if (clip.queued?.clipPath) return clip.queued.clipPath;
    if (localPath.current) return localPath.current;
    let url = clip.video!;
    try {
      const r = await VideoHighlight.downloadClip({ url });
      localPath.current = r.path;
      return r.path;
    } catch (e: any) {
      if (e?.code !== "expired" || !clip.item) throw e;
      // The private address ran out: ask for a fresh one once
      const fresh = (await listClips({ catch_ids: [clip.item.catch_id] })).items.find((i) => i.id === clip.item!.id);
      if (!fresh?.url) throw e;
      url = fresh.url;
      const r = await VideoHighlight.downloadClip({ url });
      localPath.current = r.path;
      return r.path;
    }
  }, [clip]);

  const render = useCallback(async () => {
    if (!overlays) return;
    cancelled.current = false;
    sheetOpened.current = false;
    setFailure(null);
    setCopy(null);
    setScreen("render");
    let sub: { remove: () => Promise<void> } | null = null;
    try {
      sub = await VideoHighlight.addListener("shareProgress", (d) => setProgress({ stage: "render", p: d.progress }));
      setProgress({ stage: clip.queued?.clipPath || localPath.current ? "render" : "fetch", p: 0 });
      const path = await fetchSource();
      if (cancelled.current) return;
      setProgress({ stage: "render", p: 0 });
      const pic = pictureRect(settings, size, style);
      const made = await VideoHighlight.renderShare({
        path, width: overlays.size.w, height: overlays.size.h,
        fg: { x: pic.x, y: pic.y, w: pic.w, h: pic.h },
        blur: needsBackground(settings, size, style),
        audio: settings.sound && hasSound,
        closing: overlays.closing ? 1.5 : 0,
        layers: overlays.layers.map((l) => ({ png: pngBase64(l.url), start: l.start, end: l.end, fadeIn: l.fadeIn, fadeOut: l.fadeOut })),
        closingPng: overlays.closing ? pngBase64(overlays.closing) : undefined,
      });
      if (cancelled.current) return;
      setCopy(made);
      setScreen("ready");
    } catch (e: any) {
      if (cancelled.current || e?.code === "cancelled") { setScreen("review"); return; }
      setFailure(
        e?.code === "disk_full" ? { title: "More space needed", body: "Free up space on your iPhone and try again. Your clip and export settings are still here.", retry: "render" }
        : e?.code === "offline" ? { title: "No connection", body: "This clip is saved online. Connect and try again. Your export settings are still here.", retry: "download" }
        : { title: "The video couldn't be made", body: `${e?.message || "Something went wrong."} Your clip and export settings are still here.`, retry: "render" });
      setScreen("error");
    } finally {
      void sub?.remove();
    }
  }, [overlays, fetchSource, settings, size, style, hasSound, clip]);

  const cancelRender = () => {
    cancelled.current = true;
    void VideoHighlight.cancelShare().catch(() => {});
    setScreen("review");
  };

  const openSheet = useCallback(async () => {
    if (!copy) return;
    try { await VideoHighlight.shareFile({ path: copy.path }); } catch { /* closing the sheet isn't an error */ }
  }, [copy]);

  // Open the share sheet once when the copy is ready (Share copy stays for another go)
  useEffect(() => {
    if (screen === "ready" && copy && !sheetOpened.current) { sheetOpened.current = true; void openSheet(); }
  }, [screen, copy, openSheet]);

  if (!clip) return null;
  const nav = (back: string, title: string, onBack: () => void) => (
    <header className="c2-shv__nav">
      <button className="c2-detail__back" onClick={onBack}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />{back}</button>
      <h1>{title}</h1>
    </header>
  );
  const preview = (o?: { interactive?: boolean; showPhase?: boolean; paused?: boolean }) => (
    <SharePreview key={`${clip.key}`} src={playable(clip)} poster={clip.image} settings={settings} setSettings={setSettings}
      size={size} style={style} overlays={overlays} duration={duration} guide={guide && settings.format === "vertical"}
      onMeta={(m) => setMeta((cur) => (cur && cur.duration === m.duration && cur.size.w === m.size.w && cur.size.h === m.size.h ? cur : m))}
      interactive={o?.interactive} showPhase={o?.showPhase} paused={o?.paused} facts={facts} />
  );
  const formats: [ShareFormat, string][] = [["original", "Original"], ["vertical", "9:16 vertical"], ["feed", "4:5 feed"]];
  const formatSeg = (
    <div className="c2-shv__seg" role="radiogroup" aria-label="Format">
      {formats.map(([f, label]) => (
        <button key={f} role="radio" aria-checked={settings.format === f} className={settings.format === f ? "is-on" : ""}
          onClick={() => set({ format: f, style: settings.style === "lure" && !canLureReveal(f, size, facts) ? "line" : settings.style })}>{label}</button>
      ))}
    </div>
  );
  const styleName = (s: ShareStyle) => (s === "lure" ? "Lure reveal" : s === "line" ? "Signature + details" : "Signature");
  const lakeState = [settings.lake ? null : "Lake", settings.closing ? null : "closing card"].filter(Boolean);
  const total = totalSeconds(duration, !!overlays?.closing);

  let body: JSX.Element;
  if (screen === "choose") {
    body = (
      <>
        {nav("Catch", "Share video", onClose)}
        <div className="c2-shv__pad">
          <p className="c2-shv__kicker">{[facts.weight ? lbOz(facts.weight) : null, facts.species].filter(Boolean).join(" · ").toUpperCase()}</p>
          <h2 className="c2-shv__h1">Choose a clip</h2>
          <div className="c2-shv__clips" role="radiogroup" aria-label="Clips">
            {clips.map((c, i) => (
              <button key={c.key} role="radio" aria-checked={c.key === clip.key} className="c2-shv__clip" onClick={() => chooseClip(c.key)}>
                <span className="c2-shv__clipthumb">{c.image && <img src={c.image} alt="" />}<i aria-hidden>▶</i></span>
                <span className="c2-shv__cliptext">
                  <strong>Clip {i + 1}{c.duration ? ` · ${formatSeconds(c.duration)}` : ""}</strong>
                  <span>{[c.queued ? "On this phone" : null, shapeWord(c)].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={`c2-shv__radio${c.key === clip.key ? " is-on" : ""}`} aria-hidden />
              </button>
            ))}
          </div>
          <div className="c2-cmm__note"><span>Private original</span>Clarity makes a separate video for sharing. Your saved clips stay unchanged.</div>
        </div>
        <div className="c2-shv__foot"><button className="c2-btn c2-ins__primary" onClick={() => setScreen("edit")}>Continue with clip {clipNo}</button></div>
      </>
    );
  } else if (screen === "edit") {
    body = (
      <>
        {nav("Catch", "Share video", clips.length > 1 ? () => setScreen("choose") : onClose)}
        {preview()}
        <div className="c2-shv__pad">
          {formatSeg}
          {shapeChanges(settings.format, size) && (
            <Row label="Framing" value={settings.fit === "fill" ? "Fill frame" : "Fit full video"} onClick={() => setScreen("format")} />
          )}
          <Row label="Appearance" value={`${styleName(style)}${settings.closing ? " · closing card" : ""}`} onClick={() => setScreen("appearance")} />
          {facts.lake && (
            <Toggle label="Lake name" sub={settings.lake ? `${facts.lake} · First ${Math.round(openerSeconds(duration) * 10) / 10} seconds` : "Hidden on every new export"}
              on={settings.lake} onChange={(v) => set({ lake: v })} />
          )}
          {settings.lake && <p className="c2-shv__warn">This copy will name your lake. Check for recognizable banks, signs and voices too.</p>}
          <Toggle label="Original sound" sub={hasSound ? `From clip ${clipNo}` : "This clip was saved without sound"} on={settings.sound && hasSound}
            disabled={!hasSound} onChange={(v) => set({ sound: v })} />
          {clips.length > 1 && <Row label="Change clip" value={`Clip ${clipNo}${duration ? ` · ${formatSeconds(duration)}` : ""}`} onClick={() => setScreen("choose")} />}
          <p className="c2-shv__note">No map, coordinates, capture time or notes.</p>
        </div>
        <div className="c2-shv__foot"><button className="c2-btn c2-ins__primary" disabled={!overlays} onClick={() => setScreen("review")}>Review video</button></div>
      </>
    );
  } else if (screen === "format") {
    const fill = settings.fit === "fill";
    body = (
      <>
        {nav("Share", "Format", () => setScreen("edit"))}
        <div className="c2-shv__pad">{formatSeg}</div>
        {preview({ interactive: fill && shapeChanges(settings.format, size) })}
        <div className="c2-shv__pad">
          {settings.format === "original" || !shapeChanges(settings.format, size) ? (
            <>
              <h2 className="c2-shv__h2">Keep original framing</h2>
              <p className="c2-shv__note">Use the full recorded image without changing its proportions.</p>
            </>
          ) : (
            <>
              <div className="c2-shv__seg" role="radiogroup" aria-label="Framing">
                <button role="radio" aria-checked={!fill} className={!fill ? "is-on" : ""} onClick={() => set({ fit: "fit" })}>Fit full video</button>
                <button role="radio" aria-checked={fill} className={fill ? "is-on" : ""} onClick={() => set({ fit: "fill" })}>Fill frame</button>
              </div>
              {fill ? (
                <>
                  <p className="c2-shv__note">Drag to reposition. Pinch to zoom. Check that the fish stays in frame through the whole clip.</p>
                  <button className="c2-cdx__link" onClick={() => set({ crops: { ...settings.crops, [settings.format]: CENTER } })}>Reset crop</button>
                </>
              ) : <p className="c2-shv__note">Soft edges keep the entire shot visible. Choose Fill frame to crop.</p>}
            </>
          )}
        </div>
        <div className="c2-shv__foot"><button className="c2-btn c2-ins__primary" onClick={() => setScreen("edit")}>Use this format</button></div>
      </>
    );
  } else if (screen === "appearance") {
    const lureOk = canLureReveal(settings.format, size, facts);
    body = (
      <>
        {nav("Share", "Appearance", () => setScreen("edit"))}
        {preview()}
        <div className="c2-shv__pad">
          <div className="c2-shv__seg" role="radiogroup" aria-label="Appearance">
            {(["signature", "line", "lure"] as ShareStyle[]).map((s) => (
              <button key={s} role="radio" aria-checked={style === s} className={style === s ? "is-on" : ""}
                disabled={s === "lure" && !lureOk} onClick={() => set({ style: s })}>{s === "signature" ? "Signature" : s === "line" ? "Catch line" : "Lure reveal"}</button>
            ))}
          </div>
          <p className="c2-shv__note">
            {style === "lure" ? "Your lure shows for 3 seconds under the full shot."
              : style === "line" ? "First 3 seconds · weight, species and lure."
              : "Just the small Clarity. signature."}
            {!lureOk && " Lure reveal is for landscape clips in the 9:16 vertical format"}
            {!lureOk && (facts.lure && !facts.lureArt ? ", with a picture of the lure you logged." : ".")}
          </p>
          <Toggle label="Closing card" sub="Adds 1.5 seconds" on={settings.closing} onChange={(v) => set({ closing: v })} />
          {settings.format === "vertical" && <Toggle label="Show placement guide" sub="Preview only. Helps avoid app buttons." on={guide} onChange={setGuide} />}
          <p className="c2-shv__note">The small Clarity. signature stays throughout.</p>
        </div>
        <div className="c2-shv__foot"><button className="c2-btn c2-ins__secondary" onClick={() => setScreen("edit")}>Done</button></div>
      </>
    );
  } else if (screen === "review") {
    body = (
      <>
        {nav("Edit", "Review video", () => setScreen("edit"))}
        {preview({ showPhase: true })}
        <div className="c2-shv__pad">
          <div className="c2-shv__reviewhead"><strong>{formatLabel(settings.format)} · {formatSeconds(total)}</strong><span className="c2-shv__chip">MP4</span></div>
          <div className="c2-shv__reviewrow">
            <span>{lakeState.length === 2 ? "Lake and closing card off" : lakeState.length ? `${lakeState[0] === "Lake" ? "Lake off" : "Closing card off"}` : "Lake and closing card on"}</span>
            <span className={settings.sound && hasSound ? "is-on" : ""}>{settings.sound && hasSound ? "Sound on" : "No sound"}</span>
          </div>
          <p className="c2-shv__note">No coordinates, map, time or notes. Listen for spoken place names and check for landmarks.</p>
          <button className="c2-cdx__link" onClick={() => setScreen("edit")}>Edit video</button>
        </div>
        <div className="c2-shv__foot"><button className="c2-btn c2-ins__primary" disabled={!overlays} onClick={() => void render()}>Create share copy</button></div>
      </>
    );
  } else if (screen === "render") {
    const pct = Math.round(progress.p * 100);
    body = (
      <>
        {nav("Edit", "Share video", cancelRender)}
        {preview({ paused: true })}
        <div className="c2-shv__pad">
          <h2 className="c2-shv__h2">{progress.stage === "fetch" ? "Getting your clip…" : "Creating video…"}</h2>
          {progress.stage === "render" && (
            <>
              <div className="c2-shv__progresshead"><strong>{pct}%</strong><span>Rendering on this phone</span></div>
              <div className="c2-shv__bar"><span style={{ width: `${pct}%` }} /></div>
            </>
          )}
          <p className="c2-shv__note">Keep Clarity open. Your original is safe.</p>
        </div>
        <div className="c2-shv__foot"><button className="c2-btn c2-ins__secondary" onClick={cancelRender}>Cancel export</button></div>
      </>
    );
  } else if (screen === "ready" && copy) {
    body = (
      <>
        {nav("Edit", "Share video", () => setScreen("edit"))}
        <div className="c2-shv__stagewrap">
          <video className="c2-shv__made" src={copy.webPath} poster={clip.image || undefined} controls playsInline
            style={{ aspectRatio: `${copy.width} / ${copy.height}` }} />
        </div>
        <div className="c2-shv__pad">
          <h2 className="c2-shv__h2">Video ready</h2>
          <p className="c2-shv__meta">MP4 · {formatSeconds(copy.duration)} · {formatLabel(settings.format)} · {settings.lake ? "Lake shown" : "Lake hidden"}{copy.audio ? "" : " · No sound"}</p>
          <p className="c2-shv__note">Choose where to send your copy.</p>
          <button className="c2-cdx__link" onClick={() => setScreen("caption")}>Copy a caption</button>
        </div>
        <div className="c2-shv__foot">
          <button className="c2-btn c2-ins__primary" onClick={() => void openSheet()}>Share copy</button>
          <button className="c2-btn c2-ins__secondary" onClick={onClose}>Done</button>
        </div>
      </>
    );
  } else if (screen === "caption") {
    body = <CaptionScreen facts={facts} picture={clip.image} onBack={() => setScreen(copy ? "ready" : "edit")} nav={nav} />;
  } else {
    const f = failure || { title: "The video couldn't be made", body: "Your clip and export settings are still here.", retry: "render" as const };
    body = (
      <>
        {nav("Edit", "Share video", () => setScreen("edit"))}
        {preview({ paused: true })}
        <div className="c2-shv__pad">
          <h2 className="c2-shv__h2">{f.title}</h2>
          <p className="c2-shv__note">{f.body}</p>
        </div>
        <div className="c2-shv__foot">
          <button className="c2-btn c2-ins__primary" onClick={() => void render()}>Retry export</button>
          <button className="c2-btn c2-ins__secondary" onClick={() => setScreen("edit")}>Back to editing</button>
        </div>
      </>
    );
  }

  return (
    <Overlay>
      <div className="c2 c2-shv" role="dialog" aria-label="Share video">{body}</div>
    </Overlay>
  );
}

// ---------------------------------------------------------------- preview

/** The clip with the share copy's framing and overlays. Plays the real sound choice; Fill can be dragged and pinched. */
function SharePreview({ src, poster, settings, setSettings, size, style, overlays, duration, guide, onMeta, interactive, showPhase, paused, facts }: {
  src: string; poster: string | null; settings: ShareSettings; setSettings: (fn: (s: ShareSettings) => ShareSettings) => void;
  size: Size; style: ShareStyle; overlays: BuiltOverlays | null; duration: number; guide: boolean;
  onMeta: (m: { duration: number; size: Size }) => void; interactive?: boolean; showPhase?: boolean; paused?: boolean; facts: ShareFacts;
}) {
  const fg = useRef<HTMLVideoElement>(null);
  const bg = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const closingStart = useRef<number | null>(null);
  const out = outputSize(settings.format, size);
  const pic = pictureRect(settings, size, style);
  const showBg = needsBackground(settings, size, style);
  const hasClosing = !!overlays?.closing;
  const total = totalSeconds(duration, hasClosing);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / out.w));
    ro.observe(el);
    setScale(el.clientWidth / out.w);
    return () => ro.disconnect();
  }, [out.w, out.h]);

  useEffect(() => { if (fg.current) fg.current.muted = !settings.sound; }, [settings.sound]);
  useEffect(() => { if (paused) { fg.current?.pause(); bg.current?.pause(); setPlaying(false); } }, [paused]);

  // One clock for the clip and the closing card
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = fg.current;
      if (v) {
        if (closingStart.current != null) {
          const ct = duration + (performance.now() - closingStart.current) / 1000;
          if (ct >= total) { closingStart.current = null; setPlaying(false); setT(0); v.currentTime = 0; if (bg.current) bg.current.currentTime = 0; return; }
          setT(ct);
        } else {
          setT(v.currentTime);
          const b = bg.current;
          if (b && Math.abs(b.currentTime - v.currentTime) > 0.25) b.currentTime = v.currentTime;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, total]);

  const play = () => {
    const v = fg.current;
    if (!v) return;
    if (playing) { v.pause(); bg.current?.pause(); closingStart.current = null; setPlaying(false); return; }
    if (t >= duration - 0.05 && hasClosing && t < total) {
      closingStart.current = performance.now() - (t - duration) * 1000;
    } else {
      if (t >= duration - 0.05) { v.currentTime = 0; setT(0); }
      v.muted = !settings.sound;
      void v.play().catch(() => {});
      void bg.current?.play().catch(() => {});
    }
    setPlaying(true);
  };
  const seek = (to: number) => {
    const v = fg.current;
    closingStart.current = null;
    if (playing) { v?.pause(); bg.current?.pause(); setPlaying(false); }
    setT(to);
    const vt = Math.min(to, Math.max(0, duration - 0.05));
    if (v) v.currentTime = vt;
    if (bg.current) bg.current.currentTime = vt;
  };

  // Fill: drag to move, pinch to zoom (crop kept per format)
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const moveCrop = (dx: number, dy: number, zoomBy = 1) => {
    setSettings((s) => {
      const c = s.crops[s.format] || CENTER;
      const r = pictureRect(s, size, style);
      const next = clampCrop({ x: c.x - dx / (r.w * scale || 1), y: c.y - dy / (r.h * scale || 1), zoom: c.zoom * zoomBy }, outputSize(s.format, size), size);
      return { ...s, crops: { ...s.crops, [s.format]: next } };
    });
  };
  const onDown = (e: RPointerEvent) => {
    if (!interactive) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onMove = (e: RPointerEvent) => {
    if (!interactive || !pointers.current.has(e.pointerId)) return;
    const prev = pointers.current.get(e.pointerId)!;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      moveCrop(0, 0, d / pinch.current);
      pinch.current = d;
    } else if (pointers.current.size === 1) {
      moveCrop(e.clientX - prev.x, e.clientY - prev.y);
    }
  };
  const onUp = (e: RPointerEvent) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; };
  const onKey = (e: React.KeyboardEvent) => {
    if (!interactive) return;
    const step = 12;
    const k: Record<string, [number, number, number]> = {
      ArrowLeft: [step, 0, 1], ArrowRight: [-step, 0, 1], ArrowUp: [0, step, 1], ArrowDown: [0, -step, 1], "+": [0, 0, 1.1], "=": [0, 0, 1.1], "-": [0, 0, 1 / 1.1],
    };
    const m = k[e.key];
    if (m) { e.preventDefault(); moveCrop(...m); }
  };

  const closingAlpha = hasClosing && duration > 0 && t > duration ? Math.min(1, (t - duration) / 0.25) : 0;
  const open = openerSeconds(duration);
  const phase = closingAlpha > 0 ? "Closing card on · 1.5 sec"
    : t < open && (style !== "signature" || (settings.lake && facts.lake)) ? (style === "lure" ? `${[facts.lure, facts.finish].filter(Boolean).join(" · ")}` : style === "line" ? "Catch details · First 3 seconds" : "Lake name · First 3 seconds")
    : "Signature only";
  const px = (v: number) => `${v * scale}px`;

  return (
    <div className="c2-shv__stagewrap">
      <div ref={stage} className={`c2-shv__stage${interactive ? " is-interactive" : ""}`} style={{ aspectRatio: `${out.w} / ${out.h}`, maxWidth: `calc(min(46vh, 520px) * ${out.w / out.h})` }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
        tabIndex={interactive ? 0 : -1} aria-label={interactive ? "Crop: drag or use arrow keys to move, plus and minus to zoom" : undefined}>
        {showBg && <video ref={bg} className="c2-shv__bg" src={src} muted playsInline preload="metadata" aria-hidden />}
        <video ref={fg} className="c2-shv__fg" src={src} poster={poster || undefined} playsInline preload="metadata"
          style={{ left: px(pic.x), top: px(pic.y), width: px(pic.w), height: px(pic.h) }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (v.videoWidth && v.videoHeight && isFinite(v.duration)) onMeta({ duration: v.duration, size: { w: v.videoWidth, h: v.videoHeight } });
          }}
          onEnded={() => {
            bg.current?.pause();
            if (hasClosing) closingStart.current = performance.now();
            else { setPlaying(false); setT(duration); }
          }} />
        {overlays?.layers.map((l, i) => (
          <img key={`${l.name}${i}`} className="c2-shv__layer" src={l.url} alt="" style={{ opacity: alphaAt(l, Math.min(t, duration - 0.001)) }} />
        ))}
        {overlays?.closing && <img className="c2-shv__layer" src={overlays.closing} alt="" style={{ opacity: closingAlpha }} />}
        {guide && <div className="c2-shv__guide" aria-hidden />}
        {!playing && !interactive && <button className="c2-shv__bigplay" onClick={play} aria-label="Play preview">▶</button>}
      </div>
      <div className="c2-shv__controls">
        <button onClick={play} aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚" : "▶"}</button>
        <span>{formatSeconds(Math.min(t, total))}</span>
        <input type="range" min={0} max={total || 1} step={0.05} value={Math.min(t, total)} onChange={(e) => seek(Number(e.target.value))} aria-label="Preview time" />
        <span>{formatSeconds(total)}</span>
      </div>
      {showPhase && <p className="c2-shv__phase">{phase}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- caption

function CaptionScreen({ facts, picture, onBack, nav }: {
  facts: ShareFacts; picture: string | null; onBack: () => void; nav: (back: string, title: string, onBack: () => void) => JSX.Element;
}) {
  const [lure, setLure] = useState(!!facts.lure);
  const [lake, setLake] = useState(false);
  const auto = useMemo(() => caption(facts, { lure, lake }), [facts, lure, lake]);
  const [text, setText] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const value = text ?? auto;
  const copyIt = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setEditing(true); }
  };
  return (
    <>
      {nav("Share", "Caption", onBack)}
      {picture && <div className="c2-shv__capimg"><img src={picture} alt="" /></div>}
      <div className="c2-shv__pad">
        <h2 className="c2-shv__h2">Take the story with you</h2>
        <p className="c2-shv__note" style={{ marginTop: 4 }}>Copy a caption to paste alongside your video.</p>
        <div className="c2-shv__capcard">
          {editing
            ? <textarea value={value} onChange={(e) => setText(e.target.value)} rows={3} aria-label="Caption" autoFocus />
            : <p>{value}</p>}
          <div><span>{lake && facts.lake ? "Lake name included" : "No lake name"}</span>
            <button className="c2-cdx__link" onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit"}</button></div>
        </div>
        {facts.lure && <Toggle label="Include lure" on={lure} onChange={(v) => { setLure(v); setText(null); }} />}
        {facts.lake && <Toggle label="Include lake name" on={lake} onChange={(v) => { setLake(v); setText(null); }} />}
        <p className="c2-shv__note">Your private notes are never added.</p>
      </div>
      <div className="c2-shv__foot">
        <button className="c2-btn c2-ins__primary" onClick={() => void copyIt()}>{copied ? "Copied" : "Copy caption"}</button>
        <button className="c2-btn c2-ins__secondary" onClick={onBack}>Back to video</button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- rows

function Row({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <button className="c2-shv__row" onClick={onClick}>
      <span className="c2-shv__rowlabel">{label}</span>
      <span className="c2-shv__rowvalue">{value}</span>
      <Chevron size={18} color="var(--muted)" />
    </button>
  );
}

function Toggle({ label, sub, on, onChange, disabled }: { label: string; sub?: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button className="c2-shv__row" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}>
      <span className="c2-shv__rowtext"><strong>{label}</strong>{sub && <span>{sub}</span>}</span>
      <span className={`c2-switch${on ? " is-on" : ""}`} aria-hidden><span /></span>
    </button>
  );
}
