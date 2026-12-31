// src/pages/Insights.tsx

import { lureDisplayName } from "@/data/lures";
import { hideSharedHeader, mapHome } from "@/lib/shell-nav";
import { useNewShell } from "@/hooks/useNewShell";
import React, { useMemo, useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { InsightsLoadingScreen } from "@/components/InsightsLoadingScreen";
import {
  ArrowLeftIcon,
  TrophyIcon,
  CalendarIcon,
  FishIcon,
  XIcon,
  MapPinIcon,
  ClockIcon,
  PlusIcon,
} from "@/components/UnifiedIcons";

import { useMemberStatus } from "@/hooks/useMemberStatus";
import { localDateKey } from "@/lib/catch-dates";
import { WeatherExplorer, useWeatherFilter } from "@/components/insights/WeatherExplorer";

import {
  useCatchLog,
  CatchEntry,
  LURE_OPTIONS,
  CatchDetailView,
  CatchLogModal,
  apiRecordToEntry,
  type ActiveLake,
  CatchFormView,
} from "@/components/CatchLog";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

// Helper to capitalize each word for display
const capitalize = (str: string) =>
  str.replace(/\b\w/g, (c) => c.toUpperCase());

// =============================================================================
// ICONS & MODALS
// =============================================================================

// FIXED: Added 'style' to props type and passed it to the svg
const LockIcon = ({
  size = 12,
  className = "",
  style = {},
}: {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    style={style}
  >
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
    <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
  </svg>
);

const UploadImageIcon = ({ size = 24 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <polyline points="21 15 16 10 5 21" />
  </svg>
);

function UpgradeModal({
  isOpen,
  onClose,
  message,
}: {
  isOpen: boolean;
  onClose: () => void;
  message: string;
}) {
  const navigate = useNavigate();
  if (!isOpen) return null;

  return (
    <div
      className="stats-modal-overlay"
      onClick={onClose}
      style={{ zIndex: 9999 }}
    >
      <div
        className="stats-modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 320,
          padding: 32,
          textAlign: "center",
          alignItems: "center",
        }}
      >
        <div
          style={{
            width: 60,
            height: 60,
            borderRadius: "50%",
            background: "rgba(74, 144, 226, 0.15)",
            color: "#4A90E2",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 20,
          }}
        >
          <LockIcon size={30} />
        </div>

        <h3
          style={{
            margin: "0 0 10px 0",
            fontSize: 20,
            fontWeight: 700,
            color: "#fff",
          }}
        >
          Pro Feature
        </h3>
        <p
          style={{
            margin: "0 0 24px 0",
            opacity: 0.7,
            lineHeight: 1.45,
            fontSize: 15,
            color: "#fff",
          }}
        >
          {message}
        </p>

        <button
          onClick={() => navigate("/upgrade")}
          style={{
            width: "100%",
            padding: "14px",
            background: "linear-gradient(135deg, #4A90E2 0%, #357ABD 100%)",
            border: "none",
            borderRadius: 16,
            color: "#fff",
            fontWeight: 700,
            fontSize: 16,
            cursor: "pointer",
            boxShadow: "0 8px 20px rgba(74, 144, 226, 0.3)",
          }}
        >
          Upgrade to Unlock
        </button>

        <button
          onClick={onClose}
          style={{
            background: "transparent",
            border: "none",
            color: "rgba(255,255,255,0.4)",
            marginTop: 16,
            fontSize: 15,
            cursor: "pointer",
          }}
        >
          Not Now
        </button>
      </div>
    </div>
  );
}

// =============================================================================
// HELPER: CountUp Animation Hook
// =============================================================================
function useCountUp(end: number, duration: number = 2500, delay: number = 600) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let startTime: number | null = null;
    let animationFrame: number;
    let timeoutId: NodeJS.Timeout;

    const animate = (currentTime: number) => {
      if (!startTime) startTime = currentTime;
      const progress = currentTime - startTime;
      const ease = (t: number) => 1 - Math.pow(1 - t, 4);
      const percentage = Math.min(progress / duration, 1);
      const currentCount = Math.floor(ease(percentage) * end);
      setCount(currentCount);
      if (progress < duration) {
        animationFrame = requestAnimationFrame(animate);
      } else {
        setCount(end);
      }
    };

    if (end > 0) {
      timeoutId = setTimeout(() => {
        animationFrame = requestAnimationFrame(animate);
      }, delay);
    } else {
      setCount(0);
    }

    return () => {
      clearTimeout(timeoutId);
      cancelAnimationFrame(animationFrame);
    };
  }, [end, duration, delay]);

  return count;
}

// =============================================================================
// STATS CALCULATOR
// =============================================================================
type ViewMode =
  | "total"
  | "lakes"
  | "best_day"
  | "pbs"
  | "confidence"
  | "techniques"
  | "distribution"
  | "weather";

type WeightBucket = {
  label: string;
  min: number;
  max: number;
  count: number;
};

type StatCalculation = {
  totalCount: number;
  totalWeight: number;
  lakes: {
    name: string;
    count: number;
    lat: number | null;   // null: none of its catches has a position
    lng: number | null;
    topLures: string[];
  }[];
  pbs: Record<string, CatchEntry | null>;
  bestDay: {
    date: string;
    weight: number;
    count: number;
    displayDate: string;
    lures: string[];
  } | null;
  topTechniques: { category: string; count: number }[];
  topLures: { lure: string; count: number }[];
  weightDistribution: WeightBucket[];
  uniqueLures: string[];
  uniqueTechniques: string[];
};

// Weight distribution buckets
const WEIGHT_BUCKETS = [
  { label: "0 - 1 lb", min: 0, max: 1 },
  { label: "1 - 1.5 lb", min: 1, max: 1.5 },
  { label: "1.5 - 2 lb", min: 1.5, max: 2 },
  { label: "2 - 2.5 lb", min: 2, max: 2.5 },
  { label: "2.5 - 3 lb", min: 2.5, max: 3 },
  { label: "3 - 4 lb", min: 3, max: 4 },
  { label: "4 - 5 lb", min: 4, max: 5 },
  { label: "5+ lb", min: 5, max: Infinity },
];

function calculateWeightDistribution(entries: CatchEntry[]): WeightBucket[] {
  const buckets = WEIGHT_BUCKETS.map(b => ({ ...b, count: 0 }));

  // Bins are [min, max). Only catches with a recorded weight > 0 are binned,
  // so the bars always sum to the "weighed" count shown above them.
  entries.forEach(e => {
    const w = Number(e.weight);
    if (w > 0) {
      const bucket = buckets.find(b => w >= b.min && w < b.max);
      if (bucket) bucket.count++;
    }
  });

  return buckets;
}

// -----------------------------------------------------------------------------
// FACETED FILTERS (Weight Distribution)
// Every facet narrows the same population (AND). Each dropdown lists only the
// values that still have catches given the OTHER active facets, with counts.
// -----------------------------------------------------------------------------
type FacetKey = "lake" | "lure" | "technique";
type FacetSelection = Partial<Record<FacetKey, string>>;
const FACET_KEYS: FacetKey[] = ["lake", "technique", "lure"];
const FACET_LABELS: Record<FacetKey, string> = { lake: "Lake", lure: "Lure", technique: "Technique" };

function techniqueOf(lure: string): string {
  return LURE_OPTIONS.find((o) => o.value === lure)?.category || "Other";
}

function facetValue(e: CatchEntry, key: FacetKey): string {
  if (key === "lake") return e.lakeName || "Unknown Water";
  if (key === "lure") return e.lure || "Unknown";
  return techniqueOf(e.lure);
}

function applyFacets(entries: CatchEntry[], sel: FacetSelection, skip?: FacetKey): CatchEntry[] {
  return entries.filter((e) =>
    FACET_KEYS.every((k) => k === skip || !sel[k] || facetValue(e, k) === sel[k]),
  );
}

function facetOptions(entries: CatchEntry[], sel: FacetSelection, key: FacetKey) {
  const counts: Record<string, number> = {};
  applyFacets(entries, sel, key).forEach((e) => {
    const v = facetValue(e, key);
    counts[v] = (counts[v] || 0) + 1;
  });
  return Object.entries(counts)
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/**
 * Set one facet. The newly changed facet wins: any other selection that no
 * longer has matching catches is cleared (checked in FACET_KEYS order, so a
 * compatible selection is never dropped). Returns the cleared facet labels.
 */
function setFacet(
  entries: CatchEntry[],
  sel: FacetSelection,
  key: FacetKey,
  value: string | undefined,
): { next: FacetSelection; cleared: string[] } {
  const next: FacetSelection = { [key]: value || undefined };
  const cleared: string[] = [];
  FACET_KEYS.forEach((k) => {
    if (k === key || !sel[k]) return;
    const trial = { ...next, [k]: sel[k] };
    if (applyFacets(entries, trial).length > 0) next[k] = sel[k];
    else cleared.push(FACET_LABELS[k]);
  });
  return { next, cleared };
}

function normalizeSpecies(raw?: string | null): string {
  const s = (raw || "largemouth").toLowerCase().replace(/\s*bass$/, "").trim();
  if (s === "spot" || s === "spotted") return "spotted";
  if (s === "smallie" || s === "smallmouth") return "smallmouth";
  if (s === "largemouth" || s === "") return "largemouth";
  return s;
}

function calculateStats(entries: CatchEntry[]): StatCalculation {
  if (!entries.length) {
    return {
      totalCount: 0,
      totalWeight: 0,
      lakes: [],
      pbs: { largemouth: null, smallmouth: null, spotted: null },
      bestDay: null,
      topTechniques: [],
      topLures: [],
      weightDistribution: WEIGHT_BUCKETS.map(b => ({ ...b, count: 0 })),
      uniqueLures: [],
      uniqueTechniques: [],
    };
  }

  const lakeMap: Record<
    string,
    { count: number; lat: number | null; lng: number | null; lures: Record<string, number> }
  > = {};
  const dayMap: Record<
    string,
    { weight: number; count: number; lures: Set<string> }
  > = {};
  const pbMap: Record<string, CatchEntry | null> = {
    largemouth: null,
    smallmouth: null,
    spotted: null,
  };
  const techMap: Record<string, number> = {};
  const lureMap: Record<string, number> = {};

  entries.forEach((e) => {
    // Lakes
    const lName = e.lakeName || "Unknown Water";
    if (!lakeMap[lName]) {
      lakeMap[lName] = {
        count: 0,
        lat: null,
        lng: null,
        lures: {},
      };
    }
    // The first catch with a position places the lake (some are saved without one)
    if (lakeMap[lName].lat == null) {
      const lat = e.lakeLat ?? e.catchLat, lng = e.lakeLng ?? e.catchLng;
      if (lat != null && lng != null && (lat !== 0 || lng !== 0)) { lakeMap[lName].lat = lat; lakeMap[lName].lng = lng; }
    }
    lakeMap[lName].count++;
    lakeMap[lName].lures[e.lure] = (lakeMap[lName].lures[e.lure] || 0) + 1;

    // Days
    const w = Number(e.weight) || 0;
    const date = localDateKey(e.caughtAt);
    if (!dayMap[date]) dayMap[date] = { weight: 0, count: 0, lures: new Set() };
    dayMap[date].weight += w;
    dayMap[date].count++;
    dayMap[date].lures.add(e.lure);

    // PBs
    // Best single fish per species. Species arrive in mixed forms
    // ("largemouth", "Largemouth Bass", "Spotted Bass", "spot"), so
    // normalize before matching or those catches never count.
    const species = normalizeSpecies(e.species);
    if (species in pbMap) {
      const current = pbMap[species];
      if (!current || (w > 0 && w > (Number(current.weight) || 0))) {
        pbMap[species] = e;
      }
    }

    // Techniques/Lures
    lureMap[e.lure] = (lureMap[e.lure] || 0) + 1;
    const opt = LURE_OPTIONS.find((o) => o.value === e.lure);
    const cat = opt?.category || "Other";
    techMap[cat] = (techMap[cat] || 0) + 1;
  });

  // Process Lakes
  const lakes = Object.entries(lakeMap)
    .map(([name, data]) => ({
      name,
      count: data.count,
      lat: data.lat,
      lng: data.lng,
      topLures: Object.entries(data.lures)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map((l) => l[0]),
    }))
    .sort((a, b) => b.count - a.count);

  // Process Best Day
  let bestDay = null;
  if (Object.keys(dayMap).length > 0) {
    const bestDateKey = Object.keys(dayMap).reduce((a, b) => {
      if (dayMap[a].weight === dayMap[b].weight)
        return dayMap[a].count > dayMap[b].count ? a : b;
      return dayMap[a].weight > dayMap[b].weight ? a : b;
    });
    bestDay = {
      date: bestDateKey,
      ...dayMap[bestDateKey],
      lures: Array.from(dayMap[bestDateKey].lures),
      // Parse as local noon: new Date("YYYY-MM-DD") is UTC midnight,
      // which shows the previous day in US time zones.
      displayDate: new Date(`${bestDateKey}T12:00:00`).toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      }),
    };
  }

  // Calculate total weight
  const totalWeight = entries.reduce((sum, e) => sum + (Number(e.weight) || 0), 0);

  // Get unique lures and techniques for filters
  const uniqueLures = Object.keys(lureMap).sort();
  const uniqueTechniques = Object.keys(techMap).sort();

  return {
    totalCount: entries.length,
    totalWeight,
    lakes,
    pbs: pbMap,
    bestDay,
    topTechniques: Object.entries(techMap)
      .map(([c, n]) => ({ category: c, count: n }))
      .sort((a, b) => b.count - a.count),
    topLures: Object.entries(lureMap)
      .map(([l, n]) => ({ lure: l, count: n }))
      .sort((a, b) => b.count - a.count),
    weightDistribution: calculateWeightDistribution(entries),
    uniqueLures,
    uniqueTechniques,
  };
}

// =============================================================================
// SUB-COMPONENTS
// =============================================================================

const EmptyPBCard = ({ species }: { species: string }) => (
  <div className="pb-card-empty">
    <div className="pb-empty-icon">
      <FishIcon size={32} />
    </div>
    <div className="pb-empty-info">
      <span className="pb-empty-title">{species}</span>
      <span className="pb-empty-subtitle">No catches logged yet</span>
    </div>
    <style>{`
      .pb-card-empty {
        background: rgba(255, 255, 255, 0.03);
        border: 1px dashed rgba(255, 255, 255, 0.15);
        border-radius: 20px;
        padding: 24px;
        display: flex;
        align-items: center;
        gap: 20px;
        height: 120px;
      }
      .pb-empty-icon {
        width: 60px; height: 60px;
        background: rgba(255,255,255,0.05);
        border-radius: 50%;
        display: flex; align-items: center; justify-content: center;
        color: rgba(255,255,255,0.3);
      }
      .pb-empty-info { display: flex; flex-direction: column; gap: 4px; }
      .pb-empty-title { font-weight: 700; color: rgba(255,255,255,0.6); text-transform: uppercase; letter-spacing: 0.05em; font-size: 0.9rem; }
      .pb-empty-subtitle { font-size: 0.85rem; color: rgba(255,255,255,0.4); }
    `}</style>
  </div>
);

const FullPBCard = ({
  entry,
  onClick,
}: {
  entry: CatchEntry;
  onClick: () => void;
}) => {
  const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

  return (
    <div className="pb-card-full" onClick={onClick}>
      {/* Background Image Layer */}
      <div className="pb-bg-image">
        {entry.imageData || entry.photoUrl ? (
          <img src={entry.imageData || entry.photoUrl} alt="PB" />
        ) : (
          <div className="pb-no-image-bg">
            <FishIcon size={60} />
          </div>
        )}
      </div>

      {/* Gradient Overlay */}
      <div className="pb-gradient-overlay" />

      {/* Content Layer */}
      <div className="pb-content">
        <div className="pb-header">
          <span className="pb-badge">{entry.species || "Bass"}</span>
          {entry.isOffline && <span className="pb-offline-badge">Offline</span>}
        </div>

        <div className="pb-main-stat">
          <span className="pb-weight-val">{entry.weight}</span>
          <span className="pb-weight-unit">lbs</span>
        </div>

        <div className="pb-details-grid">
          <div className="pb-detail-item">
            <MapPinIcon size={14} />
            <span>{entry.lakeName}</span>
          </div>
          <div className="pb-detail-item">
            <CalendarIcon size={14} />
            <span>{formatDate(entry.caughtAt)}</span>
          </div>
          <div className="pb-detail-item">
            <ClockIcon size={14} />
            <span>{formatTime(entry.caughtAt)}</span>
          </div>
          <div className="pb-detail-item">
            <FishIcon size={14} />
            <span>{lureDisplayName(entry.lure)}</span>
          </div>
        </div>
      </div>

      <style>{`
        .pb-card-full {
          position: relative;
          height: 360px;
          border-radius: 20px;
          overflow: hidden;
          border: 1px solid rgba(255,255,255,0.1);
          cursor: pointer;
          transition: transform 0.2s, box-shadow 0.2s;
        }
        .pb-card-full:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 30px rgba(0,0,0,0.5);
          border-color: rgba(255,255,255,0.2);
        }
        
        .pb-bg-image {
          position: absolute;
          inset: 0;
          z-index: 0;
        }
        .pb-bg-image img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          object-position: center right; 
        }
        .pb-no-image-bg {
          width: 100%; height: 100%;
          background: #1a1a20;
          display: flex; align-items: center; justify-content: center;
          color: rgba(255,255,255,0.1);
        }

        .pb-gradient-overlay {
          position: absolute;
          inset: 0;
          z-index: 1;
          background: linear-gradient(90deg, 
            rgba(10,10,12,0.95) 0%, 
            rgba(10,10,12,0.85) 35%, 
            rgba(10,10,12,0.4) 65%, 
            rgba(10,10,12,0.0) 100%
          );
        }

        .pb-content {
          position: relative;
          z-index: 2;
          height: 100%;
          display: flex;
          flex-direction: column;
          padding: 20px;
          justify-content: space-between;
          max-width: 65%;
        }

        .pb-header { display: flex; gap: 8px; }
        .pb-badge {
          background: rgba(255,255,255,0.15);
          backdrop-filter: blur(4px);
          padding: 4px 10px;
          border-radius: 6px;
          font-size: 0.7rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: rgba(255,255,255,0.9);
          border: 1px solid rgba(255,255,255,0.1);
        }

        .pb-main-stat { display: flex; align-items: baseline; gap: 4px; }
        .pb-weight-val { font-size: 2.8rem; font-weight: 800; color: #FBBF24; line-height: 1; text-shadow: 0 2px 10px rgba(0,0,0,0.5); }
        .pb-weight-unit { font-size: 1.1rem; font-weight: 600; color: rgba(255,255,255,0.6); }

        .pb-details-grid {
          display: grid;
          grid-template-columns: auto;
          gap: 6px;
        }
        .pb-detail-item {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 0.85rem;
          color: rgba(255,255,255,0.8);
          font-weight: 500;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .pb-detail-item svg { color: rgba(255,255,255,0.4); flex-shrink: 0; }
      `}</style>
    </div>
  );
};

const BestDayPBCard = ({
  day,
  onClick,
}: {
  day: NonNullable<StatCalculation["bestDay"]>;
  onClick: () => void;
}) => (
  <div className="pb-card-day" onClick={onClick}>
    <div className="pb-header">
      <span className="pb-badge">Best Day</span>
    </div>
    <div className="pb-main-stat">
      <span className="pb-weight-val">{day.weight.toFixed(1)}</span>
      <span className="pb-weight-unit">lbs total</span>
    </div>
    <div className="pb-details-grid">
      <div className="pb-detail-item">
        <CalendarIcon size={14} />
        <span>{day.displayDate}</span>
      </div>
      <div className="pb-detail-item">
        <FishIcon size={14} />
        <span>
          {day.count} fish
          {day.lures.length > 0 && ` · ${day.lures.slice(0, 3).join(", ")}`}
        </span>
      </div>
    </div>
    <style>{`
      .pb-card-day {
        position: relative;
        display: flex; flex-direction: column; gap: 16px;
        padding: 20px;
        border-radius: 20px;
        border: 1px solid rgba(251,191,36,0.25);
        background: linear-gradient(135deg, rgba(251,191,36,0.10), rgba(10,10,12,0.9));
        cursor: pointer;
        transition: transform 0.2s, box-shadow 0.2s;
      }
      .pb-card-day:hover { transform: translateY(-2px); box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
      .pb-card-day .pb-detail-item span { text-transform: capitalize; white-space: normal; }
    `}</style>
  </div>
);

// =============================================================================
// MAIN COMPONENT
// =============================================================================

export function Insights() {
  const navigate = useNavigate();
  const { isActive } = useMemberStatus(); // PRO CHECK
  const shell = useNewShell();
  const allStats = useLocation().pathname === "/insights/all";
  // "All stats" under the new Insights: no shared header, its own way back (Dec 30 2026)
  useEffect(() => (shell && allStats ? hideSharedHeader() : undefined), [shell, allStats]);

  // VIEWING STATE
  const [activeView, setActiveView] = useState<ViewMode>("total");
  const [selectedLake, setSelectedLake] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<{
    type: string;
    value: string;
  } | null>(null);

  // MODAL STATES
  const [viewingCatch, setViewingCatch] = useState<CatchEntry | null>(null);
  const [isEditing, setIsEditing] = useState(false);

  // UPGRADE MODAL
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [upgradeMessage, setUpgradeMessage] = useState("");

  // DISTRIBUTION FILTER
  const [distFacets, setDistFacets] = useState<FacetSelection>({});
  const [distBucket, setDistBucket] = useState<string | null>(null);
  const [distNotice, setDistNotice] = useState<string | null>(null);
  const hasDistFilter = Object.values(distFacets).some(Boolean) || !!distBucket;
  const clearDistFilters = () => {
    setDistFacets({});
    setDistBucket(null);
    setDistNotice(null);
  };

  const triggerUpgrade = (msg: string) => {
    setUpgradeMessage(msg);
    setShowUpgradeModal(true);
  };

  // Virtual Lake for Uploads
  const virtualActiveLake = useMemo<ActiveLake>(
    () => ({ id: "upload-session", name: "Photo Upload", lat: 0, lng: 0 }),
    [],
  );

  // Use the hook for ALL data fetching.
  const catchLog = useCatchLog(virtualActiveLake, { disableListView: true });

  const {
    entries,
    isLoading,
    updateCatch: hookUpdateCatch,
    deleteCatch: hookDeleteCatch,
  } = catchLog;

  // Handle return from LakeBuilder with catch data
  const routeLocation = useLocation();
  useEffect(() => {
    const navState = routeLocation.state as any;
    if (navState?.fromLakeBuilder) {
      // Open the catch form - it will restore from localStorage draft
      // and merge the coordinates from navigation state
      setTimeout(() => {
        catchLog.showForm();
      }, 100); // Small delay to ensure component is mounted
    }
  }, [routeLocation.state]);

  const stats = useMemo(() => calculateStats(entries), [entries]);
  const weatherFilter = useWeatherFilter(entries);

  // From Lake Home's "View all": open this lake's catches (the Lakes view is Pro; free sees all)
  const lakeFromHome = (routeLocation.state as any)?.lake as string | undefined;
  useEffect(() => {
    if (!lakeFromHome || !isActive || !stats.lakes.length) return;
    const want = lakeFromHome.trim().toLowerCase();
    const hit = stats.lakes.find((l: any) => (l.name || "").trim().toLowerCase() === want);
    setActiveView("lakes");
    setSelectedLake(hit ? hit.name : lakeFromHome);
  }, [lakeFromHome, isActive, stats.lakes]);
  const animatedTotal = useCountUp(stats.totalCount, 2000, 400);

  // Additional summary stats with animations
  const lakeCount = stats.lakes.length;
  const lureCount = stats.topLures.length;
  const tripCount = useMemo(() => {
    const uniqueDates = new Set(entries.map(e => localDateKey(e.caughtAt)));
    return uniqueDates.size;
  }, [entries]);

  const animatedLakes = useCountUp(lakeCount, 1800, 500);
  const animatedTrips = useCountUp(tripCount, 1800, 600);
  const animatedLures = useCountUp(lureCount, 1800, 700);

  // Filtered weight distribution based on selected filter
  const filteredDistribution = useMemo(() => {
    const scoped = applyFacets(entries, distFacets);
    const weighed = scoped.filter((e) => Number(e.weight) > 0);
    const weighedTotal = weighed.reduce((sum, e) => sum + Number(e.weight), 0);
    return {
      entries: scoped,
      buckets: calculateWeightDistribution(scoped),
      totalCount: scoped.length,
      weighedCount: weighed.length,
      totalWeight: weighedTotal,
      avgWeight: weighed.length > 0 ? weighedTotal / weighed.length : 0,
      options: {
        lake: facetOptions(entries, distFacets, "lake"),
        lure: facetOptions(entries, distFacets, "lure"),
        technique: facetOptions(entries, distFacets, "technique"),
      },
    };
  }, [entries, distFacets]);

  const changeDistFacet = (key: FacetKey, value: string) => {
    const { next, cleared } = setFacet(entries, distFacets, key, value);
    setDistFacets(next);
    setDistBucket(null);
    setDistNotice(
      cleared.length
        ? `${cleared.join(" and ")} cleared: no matching catches with ${value}`
        : null,
    );
  };

  // --- ACTIONS ---

  const handleDeleteCatch = async (id: string) => {
    if (
      !confirm(
        "Are you sure you want to delete this catch? This cannot be undone.",
      )
    )
      return;

    await hookDeleteCatch(id);

    setViewingCatch(null);
    setIsEditing(false);
  };

  const handleUpdateCatch = async (data: Partial<CatchEntry>): Promise<CatchEntry | null> => {
    if (viewingCatch?.id) {
      await hookUpdateCatch(viewingCatch.id, data);
      setViewingCatch(null);
      setIsEditing(false);
    }
    return null;
  };

  const handleUploadClick = () => {
    catchLog.showForm();
  };

  const handleTabClick = (view: ViewMode, label: string) => {
    // GATE: Only "Total" is free
    if (!isActive && view !== "total") {
      triggerUpgrade(
        `Analyze your ${label} and unlock pattern intelligence with Pro.`,
      );
      return;
    }

    setActiveView(view);
    setActiveFilter(null);
    // Reset distribution filter when leaving distribution view
    if (view !== "distribution") {
      clearDistFilters();
    }
  };

  // --- FILTER LOGIC ---

  useMemo(() => {
    if (activeView === "lakes" && !selectedLake && stats.lakes.length > 0) {
      setSelectedLake(stats.lakes[0].name);
    }
  }, [activeView, stats.lakes]);

  const filteredEntries = useMemo(() => {
    if (activeView === "pbs") return []; // PBs handled separately

    let data = [...entries];

    if (activeView === "weather") {
      data = [...weatherFilter.scoped];
    } else if (activeView === "distribution") {
      data = [...filteredDistribution.entries];
      const b = WEIGHT_BUCKETS.find((x) => x.label === distBucket);
      if (b) {
        data = data.filter((e) => {
          const w = Number(e.weight);
          return w >= b.min && w < b.max && w > 0;
        });
      }
    } else if (activeView === "lakes" && selectedLake) {
      data = data.filter((e) => e.lakeName === selectedLake);
    } else if (activeView === "best_day" && stats.bestDay) {
      data = data.filter((e) => localDateKey(e.caughtAt) === stats.bestDay!.date);
    }

    if (activeFilter) {
      if (activeFilter.type === "lure") {
        data = data.filter((e) => e.lure === activeFilter.value);
      } else if (activeFilter.type === "tech") {
        const cat = activeFilter.value;
        data = data.filter((e) => {
          const opt = LURE_OPTIONS.find((o) => o.value === e.lure);
          return opt?.category === cat;
        });
      }
    }

    return data.sort(
      (a, b) => new Date(b.caughtAt).getTime() - new Date(a.caughtAt).getTime(),
    );
  }, [entries, activeView, selectedLake, activeFilter, stats, filteredDistribution, distBucket, weatherFilter.scoped]);

  const getLakeImage = (lakeName: string) => {
    const lake = stats.lakes.find((l) => l.name === lakeName);
    if (!lake || lake.lat == null || lake.lng == null || !MAPBOX_TOKEN) return "";
    return `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/${lake.lng},${lake.lat},13,0/800x400@2x?access_token=${MAPBOX_TOKEN}&attribution=false&logo=false`;
  };

  // 1. "Analyst-Grade" messages focused on Data & Patterns
  const INSIGHT_MESSAGES = [
    "Querying Historical Database...",
    "Correlating Weather Variables...",
    "Detecting Seasonal Trends...",
    "Compiling Performance Metrics...",
    "Analyzing Lure Effectiveness...",
    "Synthesizing Catch Patterns...",
  ];

  // 2. Cycle the text
  const [loadingMsg, setLoadingMsg] = React.useState(INSIGHT_MESSAGES[0]);

  React.useEffect(() => {
    if (!isLoading) return;

    let index = Math.floor(Math.random() * INSIGHT_MESSAGES.length);
    setLoadingMsg(INSIGHT_MESSAGES[index]);

    const interval = setInterval(() => {
      index = (index + 1) % INSIGHT_MESSAGES.length;
      setLoadingMsg(INSIGHT_MESSAGES[index]);
    }, 1800);

    return () => clearInterval(interval);
  }, [isLoading]);

  if (isLoading) {
    return <InsightsLoadingScreen />;
  }

  return (
    <div className="insights-container" style={{ paddingBottom: "80px" }}>

      {/* UPGRADE MODAL */}
      <UpgradeModal
        isOpen={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
        message={upgradeMessage}
      />

      {/* Reached from the new Insights' "All stats" (Dec 30 2026 redesign): a way back */}
      {allStats && (
        <button onClick={() => navigate("/insights")} className="c2"
          style={{ display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44, padding: "0 4px",
            margin: shell ? "calc(-1 * (env(safe-area-inset-top, 0px) + 56px) + env(safe-area-inset-top, 0px) + 8px) 0 6px" : "0 0 6px",
            color: "#39BFFF", fontSize: 17, fontWeight: 600, background: "none", border: 0 }}>
          ‹ Insights
        </button>
      )}

      {/* PILLS */}
      <div className="pills-scroll">
        {[
          { id: "total", label: "Total Logged" },
          { id: "distribution", label: "Weight Distribution" },
          { id: "weather", label: "Weather" },
          { id: "lakes", label: "Productive Lakes" },
          { id: "best_day", label: "Best Day" },
          { id: "pbs", label: "Personal Bests" },
          { id: "confidence", label: "Confidence" },
          { id: "techniques", label: "Techniques" },
        ].map((pill) => {
          const isLocked = !isActive && pill.id !== "total";
          return (
            <button
              key={pill.id}
              onClick={() => handleTabClick(pill.id as ViewMode, pill.label)}
              className={`pill ${activeView === pill.id ? "active" : ""}`}
              style={{ display: "flex", alignItems: "center", gap: 6 }}
            >
              {pill.label}
              {isLocked && <LockIcon size={10} style={{ opacity: 0.7 }} />}
            </button>
          );
        })}
      </div>

      {/* HERO SECTION */}
      <div
        className={`stats-hero ${activeView === "pbs" ? "hero-no-border" : ""}`}
      >
        {/* TOTAL - Centered stats */}
        {activeView === "total" && (
          <div className="hero-total-centered">
            <div className="hero-total-primary">
              <div className="hero-total-number">{animatedTotal}</div>
              <div className="hero-total-label">Catches</div>
            </div>
            <div className="hero-total-weight">
              <span className="weight-value">{stats.totalWeight.toFixed(1)}</span>
              <span className="weight-unit">lbs total</span>
            </div>
            <div className="hero-total-secondary">
              <span>{animatedLakes} Lakes</span>
              <span className="stat-divider">•</span>
              <span>{animatedTrips} Trips</span>
              <span className="stat-divider">•</span>
              <span>{animatedLures} Lures</span>
            </div>
          </div>
        )}

        {/* LAKES */}
        {activeView === "lakes" && (
          <div className="hero-split">
            <div className="hero-list">
              {stats.lakes.map((lake) => (
                <button
                  key={lake.name}
                  className={`hero-list-item ${selectedLake === lake.name ? "active" : ""}`}
                  onClick={() => {
                    setSelectedLake(lake.name);
                    setActiveFilter(null);
                  }}
                >
                  <span className="lake-name">{lake.name}</span>
                  <span className="lake-count">{lake.count}</span>
                </button>
              ))}
            </div>
            <div className="hero-card">
              {selectedLake && MAPBOX_TOKEN && (
                <div
                  className="card-map-bg"
                  style={{
                    backgroundImage: `url(${getLakeImage(selectedLake)})`,
                  }}
                />
              )}
              <div className="card-overlay" />
              <div className="card-content">
                <h2>{selectedLake}</h2>
                <div className="card-stat-row">
                  <FishIcon size={14} />
                  <span>
                    {stats.lakes.find((l) => l.name === selectedLake)?.count ||
                      0}{" "}
                    Catches
                  </span>
                </div>
                <div className="card-lures">
                  <span className="card-label">Top Producers</span>
                  <div className="lure-chips">
                    {stats.lakes
                      .find((l) => l.name === selectedLake)
                      ?.topLures.map((lure) => (
                        <button
                          key={lure}
                          className={`lure-chip ${activeFilter?.value === lure ? "active" : ""}`}
                          onClick={() => {
                            setActiveFilter(
                              activeFilter?.value === lure
                                ? null
                                : { type: "lure", value: lure },
                            );
                          }}
                        >
                          {capitalize(lure)}
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PERSONAL BESTS (VERTICAL STACK) */}
        {activeView === "pbs" && (
          <div className="hero-pbs-list">
            {["largemouth", "smallmouth", "spotted"].map((species) => {
              const record = stats.pbs[species];
              if (record) {
                return (
                  <FullPBCard
                    key={species}
                    entry={record}
                    onClick={() => setViewingCatch(record)}
                  />
                );
              } else {
                // Capitalize for display
                const label =
                  species.charAt(0).toUpperCase() + species.slice(1) + " Bass";
                return <EmptyPBCard key={species} species={label} />;
              }
            })}
            {stats.bestDay ? (
              <BestDayPBCard
                day={stats.bestDay}
                onClick={() => handleTabClick("best_day", "best day")}
              />
            ) : (
              <EmptyPBCard species="Best Day" />
            )}
          </div>
        )}

        {/* BEST DAY */}
        {activeView === "best_day" && stats.bestDay && (
          <div className="hero-single-card">
            <div className="best-day-header">
              <CalendarIcon size={20} className="accent-icon" />
              <span>Most Productive Day</span>
            </div>
            <div className="best-day-date">{stats.bestDay.displayDate}</div>
            <div className="best-day-stats">
              <div className="stat-block">
                <span className="val">{stats.bestDay.count}</span>
                <span className="lbl">Fish</span>
              </div>
              <div className="stat-divider" />
              <div className="stat-block">
                <span className="val">{stats.bestDay.weight.toFixed(1)}</span>
                <span className="lbl">Lbs</span>
              </div>
            </div>
            <div className="best-day-lures">
              {stats.bestDay.lures.map((lure) => (
                <button
                  key={lure}
                  className={`lure-text-btn ${activeFilter?.value === lure ? "active" : ""}`}
                  onClick={() =>
                    setActiveFilter(
                      activeFilter?.value === lure
                        ? null
                        : { type: "lure", value: lure },
                    )
                  }
                >
                  {capitalize(lure)}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* WEATHER EXPLORER */}
        {activeView === "weather" && (
          <WeatherExplorer
            entries={entries}
            wf={weatherFilter}
            activeFilter={activeFilter}
            setActiveFilter={setActiveFilter}
          />
        )}

        {/* WEIGHT DISTRIBUTION */}
        {activeView === "distribution" && (
          <div className="hero-distribution">
            {/* Filter chips: each dropdown only offers values that still have catches */}
            <div className="distribution-filters">
              <button
                className={`dist-filter-chip ${!hasDistFilter ? "active" : ""}`}
                onClick={clearDistFilters}
              >
                All Catches
              </button>
              {FACET_KEYS.map((key) => (
                <div className="dist-filter-group" key={key}>
                  <span className="dist-filter-label">{FACET_LABELS[key]}</span>
                  <select
                    value={distFacets[key] || ""}
                    onChange={(e) => changeDistFacet(key, e.target.value)}
                    className={`dist-filter-select ${distFacets[key] ? "selected" : ""}`}
                    aria-label={`Filter by ${FACET_LABELS[key]}`}
                  >
                    <option value="">All</option>
                    {filteredDistribution.options[key].map((o) => (
                      <option key={o.value} value={o.value}>
                        {key === "lure" ? lureDisplayName(o.value) : o.value} ({o.count})
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            {distNotice && <div className="dist-notice">{distNotice}</div>}

            {/* Summary stats */}
            <div className="distribution-summary">
              <div className="dist-stat">
                <span className="dist-stat-value">{filteredDistribution.totalCount}</span>
                <span className="dist-stat-label">Fish</span>
                {filteredDistribution.weighedCount < filteredDistribution.totalCount && (
                  <span className="dist-stat-sub">{filteredDistribution.weighedCount} weighed</span>
                )}
              </div>
              <div className="dist-stat">
                <span className="dist-stat-value">{filteredDistribution.totalWeight.toFixed(1)}</span>
                <span className="dist-stat-label">Total lbs</span>
              </div>
              <div className="dist-stat">
                <span className="dist-stat-value">
                  {filteredDistribution.weighedCount > 0
                    ? filteredDistribution.avgWeight.toFixed(2)
                    : "–"}
                </span>
                <span className="dist-stat-label">Avg lbs</span>
              </div>
            </div>

            {/* Histogram */}
            <div className="distribution-chart">
              {filteredDistribution.buckets.map((bucket) => {
                const maxCount = Math.max(...filteredDistribution.buckets.map(b => b.count), 1);
                const percent = (bucket.count / maxCount) * 100;
                return (
                  <button
                    key={bucket.label}
                    type="button"
                    className={`dist-bar-row ${distBucket === bucket.label ? "active" : ""} ${distBucket && distBucket !== bucket.label ? "dimmed" : ""}`}
                    disabled={bucket.count === 0}
                    onClick={() => setDistBucket(distBucket === bucket.label ? null : bucket.label)}
                    aria-label={`${bucket.label}: ${bucket.count} fish`}
                  >
                    <span className="dist-bar-label">{bucket.label}</span>
                    <div className="dist-bar-track">
                      <div
                        className="dist-bar-fill"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <span className="dist-bar-count">{bucket.count}</span>
                  </button>
                );
              })}
            </div>

            {hasDistFilter && (
              <button className="dist-clear-btn" onClick={clearDistFilters}>
                Clear Filters
              </button>
            )}
          </div>
        )}

        {/* CONFIDENCE / TECHNIQUES */}
        {(activeView === "confidence" || activeView === "techniques") && (
          <div className="hero-chart-area">
            {(activeView === "confidence"
              ? stats.topLures
              : stats.topTechniques
            ).map((item, i) => {
              const label = "lure" in item ? item.lure : item.category;
              const type = activeView === "confidence" ? "lure" : "tech";
              const percent = (item.count / stats.totalCount) * 100;
              return (
                <button
                  key={label}
                  className={`chart-bar-row ${activeFilter?.value === label ? "active" : ""}`}
                  onClick={() =>
                    setActiveFilter(
                      activeFilter?.value === label
                        ? null
                        : { type, value: label },
                    )
                  }
                >
                  <div className="bar-label">
                    <span>
                      {i + 1}. {type === "lure" ? lureDisplayName(label) : label}
                    </span>
                    <span className="bar-count">{item.count}</span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* PHOTO WALL (Hidden for PBs; on Distribution it shows the filtered fish) */}
      {activeView !== "pbs" && (
        <div className="photo-wall">
          <div className="wall-header">
            <span className="wall-count">{filteredEntries.length} Catches</span>
            {activeFilter && (
              <button
                className="clear-filter-btn"
                onClick={() => setActiveFilter(null)}
              >
                <span>Filtered by {activeFilter.value}</span>
                <XIcon size={14} />
              </button>
            )}
          </div>
          <div className="wall-grid">
            {filteredEntries.map((entry) => (
              <div
                key={entry.id}
                className="wall-item"
                onClick={() => setViewingCatch(entry)}
              >
                {entry.imageData || entry.photoUrl ? (
                  <img
                    src={entry.imageData || entry.photoUrl}
                    alt=""
                    loading="lazy"
                  />
                ) : (
                  <div className="wall-placeholder">
                    <FishIcon size={20} />
                  </div>
                )}
                <div className="wall-overlay">
                  <span className="wall-date">
                    {new Date(entry.caughtAt).toLocaleDateString(undefined, {
                      month: "numeric",
                      day: "numeric",
                    })}
                  </span>
                  {entry.weight && (
                    <span className="wall-weight">{entry.weight}lb</span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {filteredEntries.length === 0 && (
            <div className="wall-empty">
              <p>No catches found for this filter.</p>
              {activeFilter && (
                <button
                  className="wall-empty-clear"
                  onClick={() => setActiveFilter(null)}
                >
                  Clear Filter
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* UPLOAD MODAL */}
      <CatchLogModal
        {...catchLog}
        disableListView={true}
        galleryOnly={true}
        onDraftDone={() => {
          catchLog.close();
          // NO NEED TO RELOAD - Hook handles it
        }}
      />

      {/* EDIT / VIEW MODAL */}
      {viewingCatch && (
        <div
          className="stats-modal-overlay"
          onClick={() => {
            setViewingCatch(null);
            setIsEditing(false);
          }}
        >
          <div
            className="stats-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            {isEditing ? (
              <CatchFormView
                entry={viewingCatch}
                isEditing={true}
                activeLake={virtualActiveLake} // We use virtual context for edits from insights
                onSave={handleUpdateCatch}
                onCancel={() => setIsEditing(false)}
              />
            ) : (
              <CatchDetailView
                entry={viewingCatch}
                allEntries={entries}
                onBack={() => setViewingCatch(null)}
                onEdit={() => setIsEditing(true)}
                onDelete={() => handleDeleteCatch(viewingCatch.id)}
                readOnly={false}
                onFlyToLocation={(lat, lng) => {
                  // Clarity 2.0: Explore shows the catch's pin on the new map (never the old one)
                  if (mapHome() === "/explore") {
                    navigate("/explore", { state: { focusCatch: { lat, lng, lake: viewingCatch.lakeName } } });
                    return;
                  }
                  navigate(
                    `/members?lat=${lat}&lng=${lng}&lake=${encodeURIComponent(viewingCatch.lakeName)}`,
                  );
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* FLOATING ACTION BUTTON */}
      <button className="insights-fab" onClick={handleUploadClick}>
        <PlusIcon size={24} />
      </button>

      {/* STYLES */}
      <style>{`
        .stats-page { background: #0a0a0a; min-height: 100vh; color: white; padding-bottom: 100px; }
        .insights-container { padding: 20px; max-width: 600px; margin: 0 auto; }
        .stats-header { padding: 12px; display: flex; align-items: center; gap: 16px; }
        .stats-header h1 { margin: 0; font-size: 1rem; font-weight: 600; }
        .back-icon-btn { background: rgba(255,255,255,0.1); border: none; color: white; width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; cursor: pointer; }
        
        .pills-scroll { display: flex; gap: 10px; overflow-x: auto; padding: 0 20px 20px; scrollbar-width: none; }
        .pills-scroll::-webkit-scrollbar { display: none; }
        .pill { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: rgba(255,255,255,0.6); padding: 8px 16px; border-radius: 20px; white-space: nowrap; font-size: 0.9rem; font-weight: 500; cursor: pointer; transition: all 0.2s; }
        .pill.active { background: #fff; color: #000; border-color: #fff; font-weight: 700; }

        .stats-hero { margin: 0 20px 20px; background: rgba(20,20,25,0.5); border-radius: 20px; border: 1px solid rgba(255,255,255,0.08); overflow: hidden; position: relative; }
        .stats-hero:has(.hero-total-compact) { min-height: auto; }
        .hero-no-border { border: none; background: transparent; margin: 0 20px 10px; }

        .hero-center { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 40px 40px 36px; text-align: center; }
        .hero-big-number { font-size: 5rem; font-weight: 800; background: linear-gradient(135deg, #fff 0%, #94a3b8 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; line-height: 1; }

        /* Centered Total Stats */
        .hero-total-centered { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 20px; text-align: center; }
        .hero-total-primary { display: flex; align-items: baseline; gap: 12px; justify-content: center; }
        .hero-total-number { font-size: 4rem; font-weight: 800; background: linear-gradient(135deg, #fff 0%, #94a3b8 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; line-height: 1; }
        .hero-total-label { font-size: 1.4rem; font-weight: 600; color: rgba(255,255,255,0.7); text-transform: uppercase; letter-spacing: 0.05em; }
        .hero-total-weight { display: flex; align-items: baseline; gap: 6px; margin-top: 4px; }
        .hero-total-weight .weight-value { font-size: 1.8rem; font-weight: 700; color: #FBBF24; }
        .hero-total-weight .weight-unit { font-size: 0.95rem; color: rgba(255,255,255,0.5); }
        .hero-total-secondary { display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 1.1rem; color: rgba(255,255,255,0.5); font-weight: 500; margin-top: 8px; }
        .hero-total-secondary .stat-divider { opacity: 0.4; }

        /* Floating Action Button */
        .insights-fab { position: fixed; bottom: calc(env(safe-area-inset-bottom, 0px) + 24px); right: 24px; width: 56px; height: 56px; border-radius: 16px; border: none; background: linear-gradient(135deg, #4A90E2 0%, #357ABD 100%); color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 6px 20px rgba(74, 144, 226, 0.4); transition: all 0.2s; z-index: 100; }
        .insights-fab:hover { transform: translateY(-2px); box-shadow: 0 8px 28px rgba(74, 144, 226, 0.5); }
        .insights-fab:active { transform: scale(0.95); }
        .hero-label { font-size: 0.9rem; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 0.05em; margin-top: 12px; }

        .hero-upload-section { margin-top: 24px; padding-top: 20px; border-top: 1px solid rgba(255,255,255,0.08); display: flex; flex-direction: column; align-items: center; gap: 14px; width: 100%; }
        .hero-upload-text { margin: 0; font-size: 0.85rem; color: rgba(255,255,255,0.5); text-align: center; line-height: 1.4; }
        .hero-upload-btn { display: flex; align-items: center; gap: 10px; padding: 12px 24px; background: linear-gradient(135deg, #4A90E2 0%, #357ABD 100%); border: none; border-radius: 14px; color: #fff; font-size: 0.95rem; font-weight: 600; cursor: pointer; transition: all 0.2s; box-shadow: 0 4px 16px rgba(74, 144, 226, 0.3); }
        .hero-upload-btn:hover { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(74, 144, 226, 0.4); }

        .hero-split { display: flex; height: 280px; }
        .hero-list { width: 35%; border-right: 1px solid rgba(255,255,255,0.1); overflow-y: auto; display: flex; flex-direction: column; background: rgba(0,0,0,0.2); }
        .hero-list-item { padding: 16px; text-align: left; background: transparent; border: none; border-bottom: 1px solid rgba(255,255,255,0.05); color: rgba(255,255,255,0.5); cursor: pointer; display: flex; flex-direction: column; gap: 4px; }
        .hero-list-item.active { background: rgba(74, 144, 226, 0.1); color: #fff; border-right: 2px solid #4A90E2; }
        .lake-name { font-weight: 600; font-size: 0.9rem; }
        .lake-count { font-size: 0.75rem; opacity: 0.7; }
        
        .hero-card { flex: 1; position: relative; padding: 20px; display: flex; flex-direction: column; justify-content: flex-end; }
        .card-map-bg { position: absolute; inset: 0; background-size: cover; background-position: center; z-index: 0; filter: grayscale(20%) brightness(0.7); }
        .card-overlay { position: absolute; inset: 0; background: linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.1) 100%); z-index: 1; }
        .card-content { position: relative; z-index: 2; }
        .card-content h2 { margin: 0 0 8px; font-size: 1.6rem; text-shadow: 0 2px 4px rgba(0,0,0,0.5); }
        .card-stat-row { display: flex; align-items: center; gap: 6px; font-size: 0.95rem; color: #4A90E2; margin-bottom: 16px; font-weight: 600; }
        .card-lures { display: flex; flex-direction: column; gap: 8px; }
        .card-label { font-size: 0.7rem; text-transform: uppercase; opacity: 0.7; font-weight: 700; color: #fff; }
        .lure-chips { display: flex; flex-wrap: wrap; gap: 6px; }
        .lure-chip { background: rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.2); color: rgba(255,255,255,0.9); padding: 6px 12px; border-radius: 12px; font-size: 0.75rem; cursor: pointer; backdrop-filter: blur(4px); }
        .lure-chip.active { background: #4A90E2; border-color: #4A90E2; color: #fff; }

        .hero-pbs-list { display: flex; flex-direction: column; gap: 24px; width: 100%; }
        .pb-row-card { background: rgba(20, 20, 28, 0.6); border: 1px solid rgba(255,255,255,0.1); border-radius: 20px; overflow: hidden; display: flex; flex-direction: column; }
        .pb-row-info { padding: 20px; display: flex; flex-direction: column; gap: 12px; }
        .pb-row-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid rgba(255,255,255,0.05); padding-bottom: 12px; }
        .pb-species-badge { background: rgba(255,255,255,0.1); padding: 4px 10px; border-radius: 8px; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: rgba(255,255,255,0.8); }
        .pb-weight-large { font-size: 2rem; font-weight: 800; color: #FBBF24; line-height: 1; }
        .pb-weight-large .unit { font-size: 1rem; color: rgba(255,255,255,0.5); font-weight: 500; }
        .pb-row-meta { display: flex; gap: 16px; color: rgba(255,255,255,0.6); font-size: 0.9rem; }
        .pb-meta-item { display: flex; align-items: center; gap: 6px; }
        .pb-row-lure { font-size: 0.95rem; color: #fff; font-weight: 500; }
        .lure-label { color: rgba(255,255,255,0.4); margin-right: 6px; font-weight: 400; }
        .pb-row-image { width: 100%; height: 280px; background: rgba(0,0,0,0.3); position: relative; }
        .pb-row-image img { width: 100%; height: 100%; object-fit: cover; }
        .pb-placeholder { display: flex; flex-direction: column; gap: 8px; align-items: center; justify-content: center; height: 100%; color: rgba(255,255,255,0.2); }
        .pb-empty { text-align: center; padding: 40px; color: rgba(255,255,255,0.3); width: 100%; }

        .hero-single-card { padding: 30px; text-align: center; display: flex; flex-direction: column; align-items: center; }
        .best-day-header { display: flex; align-items: center; gap: 8px; color: #FBBF24; font-weight: 700; font-size: 0.9rem; margin-bottom: 12px; }
        .best-day-date { font-size: 1.8rem; font-weight: 700; margin-bottom: 20px; }
        .best-day-stats { display: flex; gap: 30px; margin-bottom: 20px; }
        .stat-block { display: flex; flex-direction: column; }
        .stat-block .val { font-size: 1.5rem; font-weight: 700; }
        .stat-block .lbl { font-size: 0.8rem; opacity: 0.5; }
        .stat-divider { width: 1px; background: rgba(255,255,255,0.2); }
        .best-day-lures { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
        .lure-text-btn { font-size: 0.85rem; color: rgba(255,255,255,0.7); background: rgba(255,255,255,0.08); padding: 6px 12px; border-radius: 8px; border: 1px solid transparent; cursor: pointer; transition: all 0.2s; }
        .lure-text-btn:hover { background: rgba(255,255,255,0.15); }
        .lure-text-btn.active { background: rgba(251, 191, 36, 0.15); border-color: rgba(251, 191, 36, 0.5); color: #FBBF24; }

        .hero-chart-area { padding: 20px; display: flex; flex-direction: column; gap: 12px; max-height: 280px; overflow-y: auto; }
        .chart-bar-row { display: flex; flex-direction: column; gap: 4px; background: transparent; border: none; cursor: pointer; width: 100%; text-transform: capitalize}
        .bar-label { display: flex; justify-content: space-between; font-size: 0.85rem; color: rgba(255,255,255,0.8); width: 100%; }
        .bar-track { width: 100%; height: 6px; background: rgba(255,255,255,0.1); border-radius: 3px; overflow: hidden; }
        .bar-fill { height: 100%; background: #4A90E2; border-radius: 3px; transition: width 0.5s ease; }
        .chart-bar-row.active .bar-fill { background: #fff; }
        .chart-bar-row.active .bar-label { color: #fff; font-weight: 700; }

        .photo-wall { padding: 0 20px; }
        .wall-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; min-height: 28px; }
        .wall-count { font-size: 0.9rem; color: rgba(255,255,255,0.5); }
        .clear-filter-btn { display: flex; align-items: center; gap: 8px; background: rgba(74, 144, 226, 0.15); color: #4A90E2; border: 1px solid rgba(74, 144, 226, 0.3); padding: 6px 12px; border-radius: 100px; font-size: 0.8rem; font-weight: 600; cursor: pointer; }
        .wall-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; }
        .wall-item { aspect-ratio: 1; position: relative; cursor: pointer; background: rgba(255,255,255,0.05); }
        .wall-item img { width: 100%; height: 100%; object-fit: cover; }
        .wall-placeholder { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: rgba(255,255,255,0.2); }
        .wall-overlay { position: absolute; bottom: 0; left: 0; right: 0; padding: 4px 6px; background: linear-gradient(to top, rgba(0,0,0,0.8), transparent); display: flex; justify-content: space-between; align-items: flex-end; }
        .wall-date { font-size: 0.65rem; color: rgba(255,255,255,0.8); }
        .wall-weight { font-size: 0.7rem; font-weight: 700; color: #fff; }
        .wall-empty { text-align: center; padding: 40px; color: rgba(255,255,255,0.3); grid-column: span 3; display: flex; flex-direction: column; align-items: center; gap: 12px; }
        .wall-empty-clear { background: transparent; border: 1px solid rgba(255,255,255,0.2); color: white; padding: 8px 16px; border-radius: 8px; cursor: pointer; }

        .stats-modal-overlay { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,0.85); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 12px; padding-top: calc(env(safe-area-inset-top, 0px) + 12px); padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 12px); }
        .stats-modal-content { width: 100%; max-width: 360px; max-height: 90vh; background: #0a0a0a; border-radius: 20px; border: 1px solid rgba(255,255,255,0.08); overflow: hidden; display: flex; flex-direction: column; }

        /* Weight Distribution Styles */
        .hero-distribution { padding: 20px; display: flex; flex-direction: column; gap: 20px; }

        .distribution-filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
        .dist-filter-chip { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: rgba(255,255,255,0.7); padding: 8px 14px; border-radius: 20px; font-size: 0.85rem; font-weight: 500; cursor: pointer; transition: all 0.2s; }
        .dist-filter-chip.active { background: #4A90E2; border-color: #4A90E2; color: #fff; }
        .dist-filter-group { display: flex; flex-direction: column; gap: 4px; }
        .dist-filter-label { font-size: 0.7rem; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 0.05em; }
        .dist-filter-select { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: #fff; padding: 8px 12px; border-radius: 10px; font-size: 0.85rem; min-width: 120px; cursor: pointer; }
        .dist-filter-select option { background: #1a1a1a; color: #fff; }

        .distribution-summary { display: flex; justify-content: space-around; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 12px; }
        .dist-stat { display: flex; flex-direction: column; align-items: center; gap: 4px; }
        .dist-stat-value { font-size: 1.5rem; font-weight: 700; color: #fff; }
        .dist-stat-label { font-size: 0.75rem; color: rgba(255,255,255,0.5); text-transform: uppercase; }

        .distribution-chart { display: flex; flex-direction: column; gap: 10px; }
        .dist-bar-row { display: flex; align-items: center; gap: 12px; width: 100%; background: none; border: none; padding: 2px 0; cursor: pointer; font: inherit; color: inherit; transition: opacity 0.2s; }
        .dist-bar-row:disabled { cursor: default; }
        .dist-bar-row.dimmed { opacity: 0.4; }
        .dist-bar-row.active .dist-bar-fill { background: linear-gradient(90deg, #FBBF24 0%, #F59E0B 100%); }
        .dist-filter-select.selected { border-color: rgba(99,179,237,0.7); }
        .dist-notice { font-size: 0.78rem; color: rgba(251,191,36,0.85); text-align: center; margin-top: -4px; }
        .dist-stat-sub { font-size: 0.7rem; color: rgba(255,255,255,0.4); }
        .dist-bar-label { font-size: 0.8rem; color: rgba(255,255,255,0.7); width: 80px; flex-shrink: 0; text-align: right; }
        .dist-bar-track { flex: 1; height: 24px; background: rgba(255,255,255,0.08); border-radius: 6px; overflow: hidden; }
        .dist-bar-fill { height: 100%; background: linear-gradient(90deg, #4A90E2 0%, #63B3ED 100%); border-radius: 6px; transition: width 0.5s ease; min-width: 2px; }
        .dist-bar-count { font-size: 0.85rem; font-weight: 600; color: rgba(255,255,255,0.9); width: 36px; text-align: right; }

        .dist-clear-btn { align-self: center; background: transparent; border: 1px solid rgba(255,255,255,0.2); color: rgba(255,255,255,0.6); padding: 8px 20px; border-radius: 20px; font-size: 0.85rem; cursor: pointer; transition: all 0.2s; }
        .dist-clear-btn:hover { border-color: rgba(255,255,255,0.4); color: #fff; }
      `}</style>
    </div>
  );
}
