// src/features/explore/MapLakeCard.tsx
//
// Explore map: compact glass card for the selected water (Clarity 2.0, Slice 2).
// Identity first, then compact conditions (air · water, measured or estimated ·
// wind, with their age). Actions: View lake (opens it in Explore beside the
// current page), save/unsave, close. No Quick Picks or plan generation here.
// Setup mode (first run): the action is "Set as home water".
//
// Weather failing never blocks choosing the lake. Late answers for a previous
// selection are ignored.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { fetchOfficialWater } from "@/lib/official-water";
import { currentWind, useLiveWeather } from "@/lib/live-weather";
import { selectionToWater, type Official } from "@/lib/map-selection";
import { getLakesSync } from "@/hooks/useLakes";
import { getMyWatersState, loadMyWaters, saveWater, scout, setHome, unsaveWater, useMyWaters, waterKey, type Water } from "@/lib/my-waters";
import { markLakeSubpage } from "@/lib/explore-return";

const BLUE = "#328BDC";
const MUTED = "rgba(238,242,247,0.65)";

type Props = {
  name: string | null;
  lat: number;
  lng: number;
  city?: string | null;
  state?: string | null;
  favoriteId?: string | null;
  setupMode?: boolean;
  onClose: () => void;
  onSetupDone?: () => void;
};

function age(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export default function MapLakeCard({ name, lat, lng, city, state, favoriteId, setupMode, onClose, onSetupDone }: Props) {
  const navigate = useNavigate();
  const mw = useMyWaters();
  const [official, setOfficial] = useState<Official | null>(null);
  // Water we can't simply save (unnamed official water, or nothing official): name and outline it first
  const needsBuilder = (w: Water | null) => !w || (w.lake_type === "usgs" && !official?.name);
  const [lookup, setLookup] = useState<"looking" | "done">("looking");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { weather, loading: weatherLoading } = useLiveWeather(lat, lng);

  // Official shoreline under the selection (cached by the map's own focus fetch)
  useEffect(() => {
    let live = true;
    setOfficial(null);
    setLookup("looking");
    void fetchOfficialWater(lat, lng).then((w) => {
      if (!live) return;
      if (w) setOfficial({ usgsId: w.usgsId, name: w.name, acres: w.acres, bbox: w.bbox });
      setLookup("done");
    });
    return () => { live = false; };
  }, [lat, lng]);

  const water: Water | null = useMemo(
    () => selectionToWater({ name, lat, lng, city, state, favoriteId }, mw.saved, getLakesSync() as any, official),
    [name, lat, lng, city, state, favoriteId, mw.saved, official],
  );
  const isSaved = !!water && mw.saved.some((w) => waterKey(w) === waterKey(water));
  const title = (water && !(water.lake_type === "usgs" && !official?.name) ? water.name : null)
    || (name && !/^pinned location$/i.test(name) ? name : null) || "Unnamed water";
  const place = [water?.city ?? city, water?.state ?? state].filter(Boolean).join(", ");

  const d = weather?.data;
  const wind = d ? currentWind(d) : null;
  const waterTemp = d ? (d.water_temp_f ?? d.estimated_water_temp_f) : null;
  const measured = d?.water_temp_source?.type === "usgs";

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

  const addInBuilder = () => {
    markLakeSubpage();
    navigate("/lake-builder", { state: {
      mode: "add", lat, lng, city, state,
      suggestedName: name && !/^unnamed|pinned location$/i.test(name) ? name : "",
      returnTo: "/explore", setHome: !!setupMode,
    } });
  };

  const view = () => {
    if (!water) return;
    scout(water);
    navigate("/explore");
  };

  const makeHome = () => run(async () => {
    if (!water) return;
    if (!isSaved) await saveWater(water);
    await loadMyWaters();
    const savedNow = savedRecord(water);
    if (!savedNow) throw new Error("not saved");
    await setHome(savedNow);
    onSetupDone?.();
    navigate("/explore");
  }, "Couldn't set your home water. Your selection is kept — try again.");

  return (
    <div role="dialog" aria-label={`${title} preview`} style={{
      position: "fixed", left: 12, right: 12, zIndex: 1600,
      bottom: "calc(var(--shell-tabbar, 0px) + 96px)",
      maxWidth: 520, margin: "0 auto",
      background: "rgba(16,26,36,0.72)", backdropFilter: "blur(18px) saturate(140%)",
      WebkitBackdropFilter: "blur(18px) saturate(140%)",
      border: "1px solid rgba(238,242,247,0.14)", borderRadius: 18, padding: "14px 14px 12px", color: "#eef2f7",
      boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
    }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.2, overflowWrap: "anywhere" }}>{title}</div>
          {place && <div style={{ color: MUTED, fontSize: 13, marginTop: 2 }}>{place}</div>}
        </div>
        {!setupMode && water && !needsBuilder(water) && (
          <button aria-label={isSaved ? `Remove ${title} from saved` : `Save ${title}`} disabled={busy}
            onClick={() => run(() => (isSaved ? unsaveWater(water) : saveWater(water)), "Couldn't update your saved waters.")}
            style={iconBtn}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill={isSaved ? BLUE : "none"} stroke={isSaved ? BLUE : "#eef2f7"} strokeWidth="2">
              <path d="M12 21s-7-4.4-9.5-9A5.5 5.5 0 0112 6a5.5 5.5 0 019.5 6c-2.5 4.6-9.5 9-9.5 9z" />
            </svg>
          </button>
        )}
        <button aria-label="Close" onClick={onClose} style={iconBtn}>×</button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginTop: 10, fontSize: 13, color: "#eef2f7" }}>
        {d ? (
          <>
            {d.temp_f != null && <span>Air {Math.round(d.temp_f)}°F</span>}
            {waterTemp != null && <span>Water {measured ? "" : "~"}{Math.round(waterTemp)}°F{measured ? " (gauge)" : " (est.)"}</span>}
            {wind?.mph != null && <span>Wind {Math.round(wind.mph)} mph{wind.dir ? ` ${wind.dir}` : ""}</span>}
            <span style={{ color: MUTED }}>{weather!.stale ? "Saved " : "Updated "}{age(weather!.fetchedAt)}</span>
          </>
        ) : (
          <span style={{ color: MUTED }}>{weatherLoading ? "Conditions loading…" : "Conditions unavailable right now"}</span>
        )}
      </div>

      {notice && <div role="status" style={{ color: "#fbbf24", fontSize: 13, marginTop: 8 }}>{notice}</div>}

      {lookup === "done" && official && !official.name && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10,
          padding: "10px 12px", borderRadius: 12, border: "1px solid rgba(238,242,247,0.14)", fontSize: 15 }}>
          <span style={{ fontWeight: 600 }}>USGS outline available</span>
          {official.acres ? <span style={{ color: MUTED }}>{official.acres.toLocaleString()} ac</span> : null}
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        {lookup === "done" && needsBuilder(water) ? (
          <button onClick={addInBuilder} style={primaryBtn(false)}>
            {setupMode ? "Name it and set as home" : "Add to My Waters"}
          </button>
        ) : setupMode ? (
          <button onClick={makeHome} disabled={busy || !water} style={primaryBtn(!water)}>
            {busy ? "Saving…" : water ? "Set as home water" : lookup === "looking" ? "Finding this water…" : "Choose a named lake"}
          </button>
        ) : (
          <button onClick={view} disabled={!water} style={primaryBtn(!water)}>
            {water ? "View lake" : lookup === "looking" ? "Finding this water…"
              : name ? "Not in our lake list yet" : "Unnamed water · outline it in Lake Builder"}
          </button>
        )}
      </div>
    </div>
  );
}

/** The saved record for a water after a reload (home must be set on a saved water). */
function savedRecord(w: Water): Water | null {
  return getMyWatersState().saved.find((x) => waterKey(x) === waterKey(w) ||
    (x.lake_type === w.lake_type && x.lake_id === w.lake_id)) || null;
}

const iconBtn: CSSProperties = {
  width: 40, height: 40, borderRadius: 20, flex: "0 0 auto", border: "1px solid rgba(238,242,247,0.18)",
  background: "rgba(8,15,23,0.4)", color: "#eef2f7", fontSize: 20, cursor: "pointer",
  display: "flex", alignItems: "center", justifyContent: "center",
};

function primaryBtn(disabled: boolean): CSSProperties {
  return { width: "100%", minHeight: 46, borderRadius: 12, border: "none", cursor: disabled ? "default" : "pointer",
    background: disabled ? "rgba(238,242,247,0.12)" : BLUE, color: disabled ? MUTED : "#fff", fontWeight: 600, fontSize: 15 };
}
