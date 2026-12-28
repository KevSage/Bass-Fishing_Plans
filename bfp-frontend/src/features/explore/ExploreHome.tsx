// src/features/explore/ExploreHome.tsx
//
// Explore tab root (Clarity 2.0, Slice 2): one page per water — home first, then
// saved waters, plus temporary pages for waters opened from the map. Swipe
// between them (or use the lake picker / arrows). The Map button opens the
// interactive map at that water; Back from the map returns here.
//
// Each page: hero (home / save chip, activity badge), conditions strip, Tie This On,
// Build a plan / Start fishing, the angler's history on that water, Map the bottom.
// Conditions load for the visible page and its neighbours only. Browsing never
// changes the home water, the map selection or a running session.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  carousel, currentItem, dismissTemporary, loadMyWaters, saveWater, setCurrent, setHome,
  useMyWaters, type CarouselItem,
} from "@/lib/my-waters";
import { fishAction, MAP_RETURN_KEY } from "@/lib/shell-nav";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import { useDiscovery } from "@/hooks/useDiscovery";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { useCatchLog, type CatchEntry } from "@/components/CatchLog";
import { useLakeHome } from "@/lib/lake-home-api";
import { heroImageUrl } from "@/lib/static-map";
import { fetchOfficialWaterById } from "@/lib/official-water";
import { useHomePreset, type Preset } from "@/lib/home-preset";
import { Arrow, Chevron, ChevronDown, Close, MapIcon, Plus, Sonar, Star } from "@/design/icons";
import { catchesForWater, ConditionsStrip, HistoryBlock, TieThisOnBlock, TodaySheet } from "@/features/explore/LakeModules";
import { ActivityBadge } from "@/design/ActivityBadge";


function place(w: CarouselItem): string {
  return [w.city, w.state].filter(Boolean).join(", ");
}

/** The hero for a look. Immersive: satellite framed on the water. Technical: the same
 *  with its verified shoreline (none is invented). Personal: the angler's best catch
 *  photo from this water, else the satellite view with a nudge. */
function useHero(w: CarouselItem, preset: Preset, mine: CatchEntry[]) {
  const [usgsOutline, setUsgsOutline] = useState<number[][] | null>(null);
  const gnis = w.lake_key?.startsWith("gnis:") ? w.lake_key.slice(5) : null;
  useEffect(() => {
    if (preset !== "technical" || w.outline || !gnis) return;
    let live = true;
    void fetchOfficialWaterById(gnis).then((o) => {
      if (live && o?.anchors?.length) {
        const step = Math.max(1, Math.ceil(o.anchors.length / 80));
        setUsgsOutline(o.anchors.filter((_, i) => i % step === 0).map((a) => [a.lng, a.lat]));
      }
    });
    return () => { live = false; };
  }, [preset, w.outline, gnis]);
  const best = useMemo(() => {
    const withPhoto = mine.filter((c) => c.photoUrl);
    return [...withPhoto].sort((a, b) => (b.weight || 0) - (a.weight || 0) || (b.caughtAt || "").localeCompare(a.caughtAt || ""))[0] || null;
  }, [mine]);
  if (preset === "personal" && best) return { kind: "photo" as const, src: best.photoUrl!, catch: best };
  const outline = preset === "technical" ? (w.outline || usgsOutline) : null;
  // Tall hero: keep the water clear of the header (top) and the title (bottom)
  return { kind: "map" as const, src: heroImageUrl({ bbox: w.bbox, lat: w.lat, lng: w.lng, outline,
      size: "600x640@2x", padding: "90,28,210,28" }),
    noOutline: preset === "technical" && !outline, nudge: preset === "personal" };
}

/** Open the interactive map at this water; the header's Back returns to Explore. */
export function openMapAt(w: CarouselItem, navigate: ReturnType<typeof useNavigate>, state?: Record<string, unknown>) {
  try {
    sessionStorage.setItem(MAP_RETURN_KEY, "/explore");
  } catch {
    /* ignore */
  }
  const saved = w.kind !== "temporary" && (w.lake_type === "known" || w.lake_type === "custom");
  if (saved) {
    try {
      sessionStorage.setItem("aiq_active_lake_id", w.lake_id);   // the map restores this saved lake
    } catch {
      /* ignore */
    }
    navigate("/members", { state });
  } else if (w.lat != null && w.lng != null) {
    navigate(`/members?lat=${w.lat}&lng=${w.lng}&lake=${encodeURIComponent(w.name)}`, { state });
  } else {
    navigate("/members", { state });
  }
}

function LakePage({ w, index, total, onSelect, onPicker, onMap, onPlan, onFish, fishing, onSave, onClose, onSetHome, onDepth, busy, near,
  catches, pro, onHistory, preset, notice, offline }: {
  w: CarouselItem; index: number; total: number; onSelect: (i: number) => void; onPicker: () => void;
  onMap: () => void; onPlan: () => void; onFish: () => void; fishing: boolean; onSave: () => void; onClose: () => void;
  onSetHome: () => void; onDepth?: () => void; busy: boolean;
  near: boolean;            // this page or a neighbour is on screen: load its conditions
  catches: CatchEntry[]; pro: boolean; onHistory: () => void; preset: Preset; notice: string | null; offline: boolean;
}) {
  const home = useLakeHome(w.key, w.name, w.lat, w.lng, near);
  const mine = useMemo(() => catchesForWater(catches, w.lake_key, w.name), [catches, w.lake_key, w.name]);
  const hero = useHero(w, preset, mine);
  const [todayOpen, setTodayOpen] = useState(false);
  const subtitle = [w.kind === "temporary" ? "Exploring" : null, place(w)].filter(Boolean).join(" · ");
  return (
    <section aria-label={w.name} className="c2-lake-page">
      <div className="c2-hero">
        {hero.src && <img className="c2-hero__img" src={hero.src} alt={hero.kind === "photo" ? "Your catch on this water" : ""} />}
        <div className="c2-hero__shade" />
        <div className="c2-hero__top">
          <span style={{ display: "grid", gap: 8, justifyItems: "start" }}>
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {w.kind === "temporary" && (
                <button className="c2-icon-btn" onClick={onClose} aria-label={`Close ${w.name}`}><Close /></button>
              )}
              {w.kind === "home" ? (
                <span className="c2-chip c2-chip--home"><Star filled size={15} /> Home water</span>
              ) : w.kind === "saved" ? (
                <button className="c2-chip c2-chip--action" onClick={onSetHome} disabled={busy}><Star size={15} /> {busy ? "Saving…" : "Set as home"}</button>
              ) : (
                <button className="c2-chip c2-chip--action" onClick={onSave} disabled={busy}><Plus size={15} /> {busy ? "Saving…" : "Save water"}</button>
              )}
            </span>
            {hero.kind === "map" && hero.noOutline && <span className="c2-chip c2-muted">No shoreline outline yet</span>}
          </span>
          {home.data && <ActivityBadge label={home.data.activity.label} onClick={() => setTodayOpen(true)} />}
        </div>
        <div className="c2-hero__body">
          <div className="c2-row-between" style={{ alignItems: "flex-end" }}>
            <button className="c2-hero__name" onClick={onPicker} aria-haspopup="dialog" aria-label={`${w.name}. Choose another water`}>
              {w.name}<ChevronDown size={22} />
            </button>
            <button className="c2-chip" onClick={onMap} style={{ minHeight: 40, padding: "0 14px", flex: "0 0 auto" }}>
              <MapIcon size={16} /> Map
            </button>
          </div>
          {subtitle && <div className="c2-hero__place">{subtitle}</div>}
          {hero.kind === "photo" && hero.catch && (
            <div className="c2-hero__place" style={{ color: "var(--text)" }}>
              {[hero.catch.weight ? `${hero.catch.weight} lb` : null,
                hero.catch.caughtAt ? new Date(hero.catch.caughtAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null,
                hero.catch.lure || null].filter(Boolean).join(" · ")}
            </div>
          )}
          {hero.kind === "map" && hero.nudge && <div className="c2-hero__place">Log a catch with a photo here to make this yours.</div>}
        </div>
      </div>

      {total > 1 && (
        <div className="c2-dots" role="tablist" aria-label="Your waters">
          {Array.from({ length: total }, (_, i) => (
            <button key={i} role="tab" aria-current={i === index} aria-label={`Water ${i + 1} of ${total}`} onClick={() => onSelect(i)} />
          ))}
        </div>
      )}

      <div className="c2-page c2-stack" style={{ paddingTop: total > 1 ? 6 : 14 }}>
        {offline && <div className="c2-caption" style={{ color: "var(--amber)" }}>Offline · showing your saved list</div>}
        {notice && <div role="status" className="c2-caption" style={{ color: "var(--amber)" }}>{notice}</div>}
        <ConditionsStrip data={home.data} loading={home.loading} error={home.error} onMore={() => setTodayOpen(true)} />
        <TieThisOnBlock data={home.data} />
        <div style={{ display: "flex", gap: 10 }}>
          <button className="c2-btn c2-btn--outline" onClick={onPlan}>Build a plan</button>
          <button className="c2-btn c2-btn--primary" onClick={onFish}>{fishing ? "Back to fishing" : "Start fishing"} <Arrow /></button>
        </div>
        <HistoryBlock catches={mine} pro={pro} onViewAll={onHistory} />
        {onDepth && w.kind !== "temporary" && (
          <button className="c2-list-row" onClick={onDepth}>
            <Sonar />
            <span className="c2-list-row__body">
              <span className="c2-list-row__title" style={{ display: "block" }}>Map the bottom</span>
              <span className="c2-list-row__sub">Add fishfinder data · review your scans</span>
            </span>
            <Chevron color="var(--muted)" />
          </button>
        )}
      </div>
      {todayOpen && home.data && <TodaySheet data={home.data} onClose={() => setTodayOpen(false)} />}
    </section>
  );
}

export function ExploreHome() {
  const navigate = useNavigate();
  const discovery = useDiscovery();
  const { entries: catches } = useCatchLog(null, { disableListView: true });
  const { status } = useMemberStatus();
  const pro = !!status?.is_member;
  const session = useSession();
  const fishing = sessionRunning(session) && !session.preview;
  const preset = useHomePreset();
  const s = useMyWaters();
  const items = useMemo(() => carousel(s), [s]);
  const current = useMemo(() => currentItem(s), [s]);
  const index = Math.max(0, items.findIndex((i) => i.key === current?.key));
  const pager = useRef<HTMLDivElement>(null);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { void loadMyWaters(); }, []);

  // Keep the pager on the current water (after picker choice, scouting, or dismiss)
  useEffect(() => {
    const el = pager.current;
    if (!el) return;
    const target = index * el.clientWidth;
    if (Math.abs(el.scrollLeft - target) > 2) el.scrollTo({ left: target, behavior: "auto" });
  }, [index, items.length]);

  const onScroll = useCallback(() => {
    const el = pager.current;
    if (!el || !items.length) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    const item = items[Math.min(items.length - 1, Math.max(0, i))];
    if (item && item.key !== current?.key) setCurrent(item.key);
  }, [items, current?.key]);

  const run = async (fn: () => Promise<void>, fail: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (e: any) {
      setNotice(e?.code === "limit" ? "Free accounts can save one water. Upgrade to Pro to save more." : fail);
    } finally {
      setBusy(false);
    }
  };

  if (!items.length) {
    return (
      <div className="c2 c2-page" style={{ paddingTop: 28 }}>
        <div style={{ maxWidth: 520, margin: "0 auto" }} className="c2-stack">
          <h1 className="c2-display">Find your home water</h1>
          <p className="c2-muted" style={{ lineHeight: 1.5 }}>
            {s.loaded || s.offline
              ? "Search or tap a lake on the map, then set it as your home water."
              : "Loading your waters…"}
          </p>
          <button className="c2-btn c2-btn--primary" onClick={() => { try { sessionStorage.setItem(MAP_RETURN_KEY, "/explore"); } catch { /* */ }
            navigate("/members", { state: { setupHome: Date.now() } }); }}>
            Open the map
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="c2 c2-explore">
      <div ref={pager} onScroll={onScroll} className="c2-pager">
        {items.map((w, i) => (
          <LakePage key={w.key} w={w} index={i} total={items.length} busy={busy} near={Math.abs(i - index) <= 1}
            onSelect={(j) => items[j] && setCurrent(items[j].key)} onPicker={() => setPicker(true)}
            catches={catches} pro={pro} onHistory={() => navigate("/insights")} preset={preset}
            notice={i === index ? notice : null} offline={s.offline}
            onMap={() => openMapAt(w, navigate)}
            onPlan={() => openMapAt(w, navigate, { openLakePanel: Date.now() })}
            fishing={fishing}
            onFish={() => { const a = fishAction(fishing); if (fishing) navigate(a.path, { state: a.state }); else openMapAt(w, navigate, a.state); }}
            onClose={() => dismissTemporary(w.key)}
            onSave={() => run(() => saveWater(w), "Couldn't save this water. Try again.")}
            onSetHome={() => run(() => setHome(w), "Couldn't change your home water. Try again.")}
            onDepth={discovery ? () => navigate(`/depth/import?lake=${encodeURIComponent(w.key)}`) : undefined}
          />
        ))}
      </div>

      {picker && (
        <div role="dialog" aria-label="My Waters" className="c2-sheet-backdrop" onClick={() => setPicker(false)}>
          <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="c2-sheet__title">My Waters</div>
            {items.map((w) => (
              <button key={w.key} className="c2-sheet__row c2-row-between" onClick={() => { setCurrent(w.key); setPicker(false); }}>
                <span>
                  <span style={{ fontWeight: w.key === current?.key ? 800 : 600, display: "block" }}>{w.name}</span>
                  <span className="c2-caption">{place(w)}</span>
                </span>
                <span className="c2-micro" style={{ color: w.kind === "home" ? "var(--blue)" : undefined }}>
                  {w.kind === "home" ? "Home" : w.kind === "temporary" ? "Exploring" : ""}
                </span>
              </button>
            ))}
            <button className="c2-btn c2-btn--secondary" style={{ marginTop: 14 }} onClick={() => {
              setPicker(false); try { sessionStorage.setItem(MAP_RETURN_KEY, "/explore"); } catch { /* */ }
              navigate("/members"); }}>
              Explore the map
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
