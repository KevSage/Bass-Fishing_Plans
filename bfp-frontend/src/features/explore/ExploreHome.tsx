// src/features/explore/ExploreHome.tsx
//
// Explore tab root (Clarity 2.0, Slice 2): one page per water — home first, then
// saved waters, plus temporary pages for waters opened from the map. Swipe
// between them (or use the lake picker / arrows). The Map button opens the
// interactive map at that water; Back from the map returns here.
//
// Each page: hero, conditions + activity outlook, Quick Picks, Create a plan,
// Map the bottom (fishfinder), and the angler's history on that water.
// Conditions load for the visible page and its neighbours only. Browsing never
// changes the home water, the map selection or a running session.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import {
  carousel, currentItem, dismissTemporary, loadMyWaters, saveWater, setCurrent, setHome,
  useMyWaters, type CarouselItem,
} from "@/lib/my-waters";
import { MAP_RETURN_KEY } from "@/lib/shell-nav";
import { useDiscovery } from "@/hooks/useDiscovery";
import { useMemberStatus } from "@/hooks/useMemberStatus";
import { useCatchLog, type CatchEntry } from "@/components/CatchLog";
import { useLakeHome } from "@/lib/lake-home-api";
import { catchesForWater, ConditionsBlock, HistoryBlock, QuickPicksBlock } from "@/features/explore/LakeModules";

const INK = "#080F17";
const SURFACE = "#101A24";
const BLUE = "#328BDC";
const MUTED = "rgba(238,242,247,0.6)";
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

function place(w: CarouselItem): string {
  return [w.city, w.state].filter(Boolean).join(", ");
}

/** Real satellite imagery framed on the water's bounds (no invented outline). */
function heroUrl(w: CarouselItem): string | null {
  if (!MAPBOX_TOKEN) return null;
  const b = w.bbox;
  if (b && b.length === 4) {
    const box = `[${b.map((n) => Number(n).toFixed(5)).join(",")}]`;
    return `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/${box}/640x400@2x?padding=24&attribution=false&logo=false&access_token=${MAPBOX_TOKEN}`;
  }
  if (w.lat != null && w.lng != null) {
    return `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/${w.lng},${w.lat},13,0/640x400@2x?attribution=false&logo=false&access_token=${MAPBOX_TOKEN}`;
  }
  return null;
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

function LakePage({ w, onMap, onPlan, onSave, onClose, onSetHome, onDepth, busy, near, catches, pro, onHistory }: {
  w: CarouselItem; onMap: () => void; onPlan: () => void; onSave: () => void; onClose: () => void;
  onSetHome: () => void; onDepth?: () => void; busy: boolean;
  near: boolean;            // this page or a neighbour is on screen: load its conditions
  catches: CatchEntry[]; pro: boolean; onHistory: () => void;
}) {
  const img = heroUrl(w);
  const home = useLakeHome(w.key, w.name, w.lat, w.lng, near);
  const mine = useMemo(() => catchesForWater(catches, w.lake_key, w.name), [catches, w.lake_key, w.name]);
  return (
    <section aria-label={w.name} style={{ width: "100%", flex: "0 0 100%", scrollSnapAlign: "start",
      overflowY: "auto", padding: "0 16px 24px", boxSizing: "border-box" }}>
      <div style={{ position: "relative", height: 254, borderRadius: 18, overflow: "hidden", background: SURFACE,
        border: "1px solid rgba(238,242,247,0.08)" }}>
        {img && <img src={img} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, rgba(8,15,23,0.85), rgba(8,15,23,0) 55%)" }} />
        <button onClick={onMap} style={{ position: "absolute", top: 12, right: 12, minHeight: 40, padding: "0 14px",
          borderRadius: 999, border: "1px solid rgba(238,242,247,0.25)", background: "rgba(8,15,23,0.6)",
          color: "#eef2f7", fontWeight: 700, fontSize: 14, cursor: "pointer", backdropFilter: "blur(8px)" }}>
          Map
        </button>
        {w.kind === "temporary" && (
          <button onClick={onClose} aria-label={`Close ${w.name}`} style={{ position: "absolute", top: 12, left: 12,
            width: 40, height: 40, borderRadius: 20, border: "1px solid rgba(238,242,247,0.25)",
            background: "rgba(8,15,23,0.6)", color: "#eef2f7", fontSize: 20, cursor: "pointer" }}>×</button>
        )}
        <div style={{ position: "absolute", left: 16, right: 16, bottom: 14 }}>
          <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.15, letterSpacing: "-0.01em",
            overflowWrap: "anywhere" }}>{w.name}</div>
          <div style={{ color: MUTED, fontSize: 14, marginTop: 2 }}>
            {[w.kind === "home" ? "Home water" : w.kind === "temporary" ? "Exploring" : null, place(w)].filter(Boolean).join(" · ")}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
        <ConditionsBlock data={home.data} loading={home.loading} error={home.error} />
        <QuickPicksBlock data={home.data} />
      </div>

      <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
        <button onClick={onPlan} style={{ flex: 1, minHeight: 48, borderRadius: 12, border: "none", background: BLUE,
          color: "#fff", fontWeight: 700, fontSize: 15, cursor: "pointer" }}>Create a plan</button>
        {w.kind === "temporary" ? (
          <button onClick={onSave} disabled={busy} style={{ flex: 1, minHeight: 48, borderRadius: 12, cursor: "pointer",
            border: `1px solid ${BLUE}`, background: "transparent", color: BLUE, fontWeight: 700, fontSize: 15 }}>
            {busy ? "Saving…" : "Save water"}</button>
        ) : w.kind === "saved" ? (
          <button onClick={onSetHome} disabled={busy} style={{ flex: 1, minHeight: 48, borderRadius: 12, cursor: "pointer",
            border: "1px solid rgba(238,242,247,0.2)", background: "transparent", color: "#eef2f7", fontWeight: 600, fontSize: 15 }}>
            {busy ? "Saving…" : "Set as home"}</button>
        ) : null}
      </div>

      {onDepth && w.kind !== "temporary" && (
        <button onClick={onDepth} style={{ marginTop: 14, width: "100%", display: "flex", alignItems: "center",
          justifyContent: "space-between", gap: 12, minHeight: 60, padding: "10px 14px", borderRadius: 14, cursor: "pointer",
          background: SURFACE, border: "1px solid rgba(238,242,247,0.08)", color: "#eef2f7", textAlign: "left" }}>
          <span>
            <span style={{ display: "block", fontWeight: 800 }}>Map the bottom</span>
            <span style={{ color: MUTED, fontSize: 13.5 }}>Add fishfinder data · review your scans</span>
          </span>
          <span aria-hidden style={{ color: MUTED, fontSize: 20 }}>›</span>
        </button>
      )}

      <div style={{ marginTop: 14 }}>
        <HistoryBlock catches={mine} pro={pro} onViewAll={onHistory} />
      </div>
    </section>
  );
}

export function ExploreHome() {
  const navigate = useNavigate();
  const discovery = useDiscovery();
  const { entries: catches } = useCatchLog(null, { disableListView: true });
  const { status } = useMemberStatus();
  const pro = !!status?.is_member;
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

  const step = (d: number) => {
    const next = items[index + d];
    if (next) setCurrent(next.key);
  };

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
      <div style={{ minHeight: "100%", background: INK, color: "#eef2f7", padding: "28px 16px" }}>
        <div style={{ maxWidth: 520, margin: "0 auto" }}>
          <h1 style={{ fontSize: 28, fontWeight: 800, margin: "0 0 8px" }}>Find your home water</h1>
          <p style={{ color: MUTED, margin: "0 0 20px", lineHeight: 1.5 }}>
            {s.loaded || s.offline
              ? "Search or tap a lake on the map, then set it as your home water."
              : "Loading your waters…"}
          </p>
          <button onClick={() => { try { sessionStorage.setItem(MAP_RETURN_KEY, "/explore"); } catch { /* */ }
            navigate("/members", { state: { setupHome: Date.now() } }); }}
            style={{ width: "100%", minHeight: 48, borderRadius: 12, border: "none", background: BLUE, color: "#fff",
              fontWeight: 700, fontSize: 15.5, cursor: "pointer" }}>
            Open the map
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: INK, color: "#eef2f7", minHeight: "100%", paddingTop: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px 10px" }}>
        <button onClick={() => setPicker(true)} aria-haspopup="dialog" style={{ display: "flex", alignItems: "center",
          gap: 6, background: "none", border: "none", color: "#eef2f7", fontSize: 15, fontWeight: 700,
          cursor: "pointer", minHeight: 44, padding: 0 }}>
          My Waters <span aria-hidden style={{ color: BLUE }}>▾</span>
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {s.offline && <span style={{ color: "#fbbf24", fontSize: 12.5, marginRight: 6 }}>Offline</span>}
          <button aria-label="Previous water" disabled={index === 0} onClick={() => step(-1)}
            style={arrowStyle(index === 0)}>‹</button>
          <span aria-live="polite" style={{ color: MUTED, fontSize: 13, minWidth: 36, textAlign: "center" }}>
            {index + 1}/{items.length}</span>
          <button aria-label="Next water" disabled={index >= items.length - 1} onClick={() => step(1)}
            style={arrowStyle(index >= items.length - 1)}>›</button>
        </div>
      </div>

      {notice && <div role="status" style={{ margin: "0 16px 10px", color: "#fbbf24", fontSize: 13.5 }}>{notice}</div>}

      <div ref={pager} onScroll={onScroll} style={{ display: "flex", overflowX: "auto", scrollSnapType: "x mandatory",
        scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}>
        {items.map((w) => (
          <LakePage key={w.key} w={w} busy={busy} near={Math.abs(items.indexOf(w) - index) <= 1}
            catches={catches} pro={pro} onHistory={() => navigate("/insights")}
            onMap={() => openMapAt(w, navigate)}
            onPlan={() => openMapAt(w, navigate, { openLakePanel: Date.now() })}
            onClose={() => dismissTemporary(w.key)}
            onSave={() => run(() => saveWater(w), "Couldn't save this water. Try again.")}
            onSetHome={() => run(() => setHome(w), "Couldn't change your home water. Try again.")}
            onDepth={discovery ? () => navigate(`/depth/import?lake=${encodeURIComponent(w.key)}`) : undefined}
          />
        ))}
      </div>

      {picker && (
        <div role="dialog" aria-label="My Waters" onClick={() => setPicker(false)}
          style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(0,0,0,0.5)", display: "flex",
            alignItems: "flex-end" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxHeight: "70%", overflowY: "auto",
            background: SURFACE, borderRadius: "18px 18px 0 0", padding: "14px 16px calc(env(safe-area-inset-bottom,0px) + 16px)" }}>
            <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 8 }}>My Waters</div>
            {items.map((w) => (
              <button key={w.key} onClick={() => { setCurrent(w.key); setPicker(false); }}
                style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center",
                  minHeight: 52, background: "none", border: "none", borderBottom: "1px solid rgba(238,242,247,0.06)",
                  color: "#eef2f7", textAlign: "left", cursor: "pointer", padding: "6px 0" }}>
                <span>
                  <span style={{ fontWeight: w.key === current?.key ? 800 : 600, display: "block" }}>{w.name}</span>
                  <span style={{ color: MUTED, fontSize: 13 }}>{place(w)}</span>
                </span>
                <span style={{ color: w.kind === "home" ? BLUE : MUTED, fontSize: 12.5, fontWeight: 700 }}>
                  {w.kind === "home" ? "HOME" : w.kind === "temporary" ? "EXPLORING" : ""}
                </span>
              </button>
            ))}
            <button onClick={() => { setPicker(false); try { sessionStorage.setItem(MAP_RETURN_KEY, "/explore"); } catch { /* */ }
              navigate("/members"); }}
              style={{ marginTop: 12, width: "100%", minHeight: 48, borderRadius: 12, border: `1px solid ${BLUE}`,
                background: "transparent", color: BLUE, fontWeight: 700, cursor: "pointer" }}>
              Explore the map
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function arrowStyle(disabled: boolean): CSSProperties {
  return { width: 36, height: 36, borderRadius: 18, border: "1px solid rgba(238,242,247,0.15)", background: "none",
    color: disabled ? "rgba(238,242,247,0.25)" : "#eef2f7", fontSize: 20, cursor: disabled ? "default" : "pointer" };
}
