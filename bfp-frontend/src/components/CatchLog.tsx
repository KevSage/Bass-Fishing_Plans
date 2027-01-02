import { lbOz } from "@/lib/weight";
import { catchContext, getSessionState, recordCatch } from "@/lib/session/session-service";
// src/components/CatchLog.tsx

import { LURE_CATALOG, lureDisplayName } from "@/data/lures";
import React, {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
} from "react";
import mapboxgl from "mapbox-gl";
import {
  FishIcon,
  BackIcon,
  EditIcon,
  TrashIcon,
  LocationIcon,
  CameraIcon,
  CloseIcon,
  TrophyIcon,
  MapPinIcon,
  ThermometerIcon,
  WindIcon,
  ActivityIcon,
  CloudIcon,
  SunIcon,
  DropletsIcon,
  MoreVerticalIcon,
} from "@/components/UnifiedIcons";

// API and EXIF imports
import { usePlatformAuth } from "@/hooks/usePlatformAuth";
import { useNativeAuth } from "@/context/NativeAuthContext";
import { isNativePlatform } from "@/lib/platform";
import {
  createCatch,
  createCatchMobile,
  listCatches,
  listCatchesMobile,
  listAllCatches,
  deleteCatch as deleteCatchApi,
  deleteCatchMobile,
  updateCatch as updateCatchApi,
  updateCatchMobile,
  resolveLake,
  resolveLakeMobile,
  type CatchRecord,
  type CreateCatchInput,
  type LocationSource,
  getPresignedUrl,
  getPresignedUrlMobile,
  uploadFileToR2,
} from "@/lib/catches-api";
import {
  extractExifData,
  formatDateForApi,
  formatTimeForApi,
} from "@/lib/exif-utils";
import { localDateString, localTimeString } from "@/lib/catch-dates";
import { isOnServer } from "@/lib/catch-local";
import { getAccount, onAccountChange, queueKey, readScoped, removeScoped, writeScoped, newClientId } from "@/lib/account-scope";
// IMPORT COMPRESSION UTILITY
import { compressImage } from "@/lib/image-utils";
import { catchSaved, processQueue as processHighlightQueue } from "@/lib/highlights/queue";
import { canAddClips } from "@/lib/highlights/native";
import { suggestedCatchLure } from "@/features/fish/fish-plan";
import { useCatchVideos } from "@/lib/highlights/catch-videos";
import { AddFirstMedia, AddMediaSheet, CatchMediaViewer, CatchPinCard, ManageMedia, MediaBadge, useCatchMedia } from "@/features/highlights/CatchMedia";
import { AddVideoButton, FormClips, catchLine, discardClip, queueClip } from "@/features/highlights/Highlights";
import { canAddClips as canAddMedia } from "@/lib/highlights/native";
import { VideoHighlight, type PickedPhoto, type PickedVideo } from "@/lib/highlights/native";
import { enqueuePhotos } from "@/lib/highlights/queue";
import { LureImage, useLureImage } from "@/features/lures/LureImage";
import { LureSheet } from "@/features/lures/LureSheet";
import { WeightInput } from "@/components/WeightInput";
import { ShareCatch } from "@/features/catches/ShareCatch";
import type { CardFacts } from "@/lib/catch-card";
import { ShareVideo, shareableClips } from "@/features/share-video/ShareVideo";
import { canShareVideo } from "@/lib/highlights/native";
import { Overlay } from "@/design/Overlay";
import { AlertMark, Chevron, ChevronDown, Clock, Plus } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";
import { LureChooser, QuickSetup } from "@/features/catches/LureChooser";
import lureColorsGuide from "@/data/lure-colors-guide.json";
import { localDateKey } from "@/lib/catch-dates";
import { ClipEditor, type EditedClip } from "@/features/highlights/ClipEditor";
// IMPORT CAPACITOR CAMERA FOR NATIVE iOS/Android
import {
  capturePhoto,
  type CapturedPhoto,
} from "@/lib/capacitor-camera";
import { Keyboard } from "@capacitor/keyboard";
import { getApiBaseUrl } from "@/lib/platform";
// IMPORT LOCATION SEARCH FOR LAKE AUTOCOMPLETE
import { LocationSearch } from "@/components/LocationSearch";
// IMPORT MEMBER STATUS FOR PRO CHECK
import { useMemberStatus } from "@/hooks/useMemberStatus";
// IMPORT FORM DRAFT UTILITIES
import { saveCatchFormDraft, loadCatchFormDraft, loadCatchFormDraftAsync, clearCatchFormDraft } from "@/lib/form-draft";
import { bestFive, getBagRules, inches, isBest, lengthOf, sizeText } from "@/lib/bag";
import { raiseAlert } from "@/lib/alerts";
import { catchAlert } from "@/lib/catch-alert";
// IMPORT NAVIGATION
import { useNavigate, useLocation } from "react-router-dom";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

// =============================================================================
// ICONS (Offline & Sync)
// =============================================================================
const CloudOffIcon = ({
  size = 16,
  className = "",
}: {
  size?: number;
  className?: string;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M22.61 16.95A5 5 0 0 0 18 10h-1.26a8 8 0 0 0-7.05-6M5 5a8 8 0 0 0 4 7h1.8" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);
const RefreshIcon = ({
  size = 16,
  className = "",
}: {
  size?: number;
  className?: string;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M23 4v6h-6" />
    <path d="M1 20v-6h6" />
    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
  </svg>
);

// =============================================================================
// TYPES
// =============================================================================
export type BassSpecies = "largemouth" | "smallmouth" | "spotted";

export type CatchEntry = {
  /** Finder session link, captured when the catch was logged (survives the offline queue). */
  session?: { session_id: string };
  id: string;
  lakeId: string | null;
  lakeType: "known" | "custom" | "unresolved";
  lakeName: string;
  lakeLat: number | null;
  lakeLng: number | null;
  /** null: no position (location off, a photo without location). Never 0,0 or the lake's center. */
  catchLat: number | null;
  catchLng: number | null;
  /** Where the position came from (gps, photo, manual); "none" when there isn't one. */
  locationSource?: LocationSource;
  city?: string;
  state?: string;
  lure: string;
  color?: string;
  species?: BassSpecies;
  weight?: number;
  length?: number;
  notes?: string;
  photoUrl?: string;
  imageData?: string;
  pendingPhotoBase64?: string; // Base64 photo data waiting to be uploaded when back online
  caughtAt: string;
  createdAt: string;
  source: "camera" | "library" | "manual" | "demo";
  isOffline?: boolean;

  // Weather Fields
  temp?: number;
  windSpeed?: number;
  windDir?: string;
  pressure?: number;
  skyCondition?: string;
  weatherSource?: string; // 'backfill' | 'manual' | legacy undefined
  waterTemp?: number; // °F, measured by a nearby USGS gauge
  waterTempSource?: string;
  /** Catch Highlights on this catch (from the clip list; never saved on the catch). */
  videoPoster?: string;
  videoCount?: number;
  /** Extra photos (beyond the catch's own) and the chosen cover's picture (Dec 31 2026). */
  extraPhotos?: number;
  coverSrc?: string;
  // Stable water key (cat:/custom:/gnis:/nhd:). Group by this, not lakeName:
  // catalog names repeat across states (e.g. Lake Marion SC / FL).
  lakeKey?: string;
  // Made once when the angler taps Save and sent as client_id, so a retried
  // upload (offline queue, flaky signal) can never create a second catch.
  clientId?: string;
};

export type ActiveLake = {
  id?: string;
  name: string;
  lat: number;
  lng: number;
} | null;

type ModalView = "list" | "detail" | "form";

type CatchLogState = {
  isOpen: boolean;
  view: ModalView;
  entries: CatchEntry[];
  selectedEntry: CatchEntry | null;
  isEditing: boolean;
  visibleCount: number;
};

// =============================================================================
// API CONVERTERS
// =============================================================================
export function apiRecordToEntry(record: CatchRecord): CatchEntry {
  // Debug: Log location from API
  console.log("[CatchLog] apiRecordToEntry:", {
    id: record.id,
    lat: record.lat,
    lng: record.lng,
    lakeName: record.lake_name,
  });

  return {
    id: record.id,
    lakeId: record.lake_id,
    lakeType: record.lake_type,
    lakeName: record.lake_name?.trim() || "Unknown Water", // trailing spaces split one lake into two in Insights
    lakeLat: record.lat,
    lakeLng: record.lng,
    catchLat: record.lat,
    catchLng: record.lng,
    city: record.city || undefined,
    state: record.state || undefined,
    lure: record.lure || "",
    color: record.color || undefined,
    species: (record.species as BassSpecies) || undefined,
    weight: record.weight || undefined,
    length: record.length || undefined,
    temp: record.temp,
    windSpeed: record.wind_speed,
    windDir: record.wind_direction,
    pressure: record.pressure,
    skyCondition: record.sky_condition,
    weatherSource: record.weather_source || undefined,
    waterTemp: record.water_temp ?? undefined,
    waterTempSource: record.water_temp_source || undefined,
    lakeKey: record.lake_key || undefined,
    clientId: record.client_id || undefined,
    locationSource: record.location_source || (record.lat == null ? "none" : undefined),
    ...(record.session_id ? { session: { session_id: record.session_id } } : {}),
    notes: record.notes || undefined,
    photoUrl: record.photo_url || undefined,
    caughtAt: (() => {
      const timeStr = record.time || "12:00:00";
      const fullTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
      return `${record.date}T${fullTime}`;
    })(),
    createdAt: record.created_at,
    source: record.source,
    isOffline: false,

    // Map Weather (if backend supports it in future)
    // temp: record.temp,
    // windSpeed: record.wind_speed,
    // etc...
  };
}

/** The catch's own position for the API, or null with location_source "none". 0,0 (older
 *  drafts and offline copies used it as a stand-in) counts as no position. */
export function positionForApi(entry: Partial<CatchEntry>): Pick<CreateCatchInput, "lat" | "lng" | "location_source"> {
  const { catchLat: lat, catchLng: lng } = entry;
  if (lat == null || lng == null || (lat === 0 && lng === 0)) return { lat: null, lng: null, location_source: "none" };
  const src = entry.locationSource && entry.locationSource !== "none" ? entry.locationSource : undefined;
  return { lat, lng, ...(src ? { location_source: src } : {}) };
}

function entryToApiInput(
  entry: Partial<CatchEntry>,
  activeLake: ActiveLake,
): CreateCatchInput {
  const caughtAt = entry.caughtAt ? new Date(entry.caughtAt) : new Date();

  return {
    date: formatDateForApi(caughtAt),
    time: formatTimeForApi(caughtAt),
    species: entry.species || "largemouth",
    // No position is sent as none, never the lake's center or 0,0 (Dec 28 2026)
    ...positionForApi(entry),
    weight: entry.weight,
    length: entry.length,
    lure: entry.lure,
    color: entry.color,
    notes: entry.notes,
    photo_url: entry.photoUrl || entry.imageData,
    lake_id: entry.lakeId || undefined,
    lake_type: entry.lakeType || "unresolved",
    lake_name: entry.lakeName || activeLake?.name,
    city: entry.city,
    state: entry.state,
    source: entry.source || "manual",

    // ✅ NEW: Pass Weather Data
    // We map frontend "camelCase" to backend "snake_case"
    temp: entry.temp,
    wind_speed: entry.windSpeed,
    wind_direction: entry.windDir,
    pressure: entry.pressure,
    sky_condition: entry.skyCondition,
    // The server fills weather at the catch's own time unless the angler typed it.
    weather_source: entry.weatherSource === "manual" ? "manual" : undefined,

    // Finder session link (no depth: boat depth isn't bite depth)
    session_id: entry.session?.session_id,

    // Marks the date as the local day (see lib/catch-dates.ts).
    utc_offset_min: -caughtAt.getTimezoneOffset(),

    client_id: entry.clientId,
  };
}

// =============================================================================
// WEATHER FETCHER (Current & Historical)
// =============================================================================
async function fetchWeatherForLocation(
  lat: number,
  lng: number,
  timestamp: string,
) {
  const apiBase = getApiBaseUrl();
  if (!apiBase) return null;

  try {
    const cleanLat = Number(lat).toFixed(4);
    const cleanLng = Number(lng).toFixed(4);

    // Check if timestamp is more than 1 hour in the past
    const catchTime = new Date(timestamp).getTime();
    const now = Date.now();
    const oneHourMs = 60 * 60 * 1000;
    const isHistorical = (now - catchTime) > oneHourMs;

    let url: string;
    if (isHistorical) {
      // Use historical weather endpoint
      const unixTimestamp = Math.floor(catchTime / 1000);
      url = `${apiBase}/weather/history?lat=${cleanLat}&lon=${cleanLng}&dt=${unixTimestamp}`;
      console.log('[Weather] Fetching historical weather for:', new Date(catchTime).toISOString());
    } else {
      // Use current weather endpoint
      url = `${apiBase}/weather/current?lat=${cleanLat}&lon=${cleanLng}`;
      console.log('[Weather] Fetching current weather');
    }

    const res = await fetch(url);
    if (!res.ok) {
      // Never substitute today's weather for a past catch. Leave the fields
      // empty; the server fills the catch-time weather after saving.
      console.warn('[Weather] API returned:', res.status);
      return null;
    }

    const json = await res.json();
    return {
      temp: json.temp_f,
      windSpeed: json.wind_mph,
      windDir: json.wind_direction,
      pressure: json.pressure_mb,
      skyCondition: json.sky_condition,
    };
  } catch (err) {
    console.error("Weather fetch failed:", err);
    return null;
  }
}

// =============================================================================
// CONSTANTS (Lure & Density Configs)
// =============================================================================
import { LURE_OPTIONS } from "@/data/lure-options";
export { LURE_OPTIONS };
const LURE_GROUPS = LURE_OPTIONS.reduce(
  (acc, lure) => {
    if (!acc[lure.category]) acc[lure.category] = [];
    acc[lure.category].push(lure);
    return acc;
  },
  {} as Record<string, typeof LURE_OPTIONS>,
);
const COLOR_OPTIONS = [
  { value: "black", label: "Black" },
  { value: "black/blue", label: "Black/Blue" },
  { value: "junebug", label: "Junebug" },
  { value: "green pumpkin", label: "Green Pumpkin" },
  { value: "watermelon", label: "Watermelon" },
  { value: "watermelon red", label: "Watermelon Red" },
  { value: "green", label: "Green" },
  { value: "brown", label: "Brown" },
  { value: "peanut butter & jelly", label: "Peanut Butter & Jelly" },
  { value: "white", label: "White" },
  { value: "chartreuse", label: "Chartreuse" },
  { value: "chartreuse/white", label: "Chartreuse/White" },
  { value: "sexy shad", label: "Sexy Shad" },
  { value: "shad", label: "Shad" },
  { value: "bone", label: "Bone" },
  { value: "pearl", label: "Pearl" },
  { value: "bluegill", label: "Bluegill" },
  { value: "perch", label: "Perch" },
  { value: "crawfish", label: "Crawfish" },
  { value: "red", label: "Red" },
  { value: "orange", label: "Orange" },
  { value: "firetiger", label: "Firetiger" },
  { value: "citrus shad", label: "Citrus Shad" },
  { value: "gold", label: "Gold" },
  { value: "chrome", label: "Chrome" },
  { value: "natural", label: "Natural" },
  { value: "smoke", label: "Smoke" },
  { value: "clear", label: "Clear" },
];
export const SPECIES_OPTIONS: { value: BassSpecies; label: string }[] = [
  { value: "largemouth", label: "Largemouth" },
  { value: "smallmouth", label: "Smallmouth" },
  { value: "spotted", label: "Spotted" },
];
const DENSITY_CONFIG = {
  // Smaller and calmer (Kevin, Dec 31 2026: "pins are too big")
  sparse: { min: 1, max: 3, color: "#F59E0B", pingSpeed: 3.0, pingCount: 1, glowRadius: 3 },
  moderate: { min: 4, max: 9, color: "#F97316", pingSpeed: 2.2, pingCount: 2, glowRadius: 4 },
  hot: { min: 10, max: Infinity, color: "#E25555", pingSpeed: 1.6, pingCount: 3, glowRadius: 6 },
};
const DENSITY_RADIUS_METERS = 100;
const ENTRIES_PER_PAGE = 10;

// =============================================================================
// HELPERS
// =============================================================================

function getDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function getDensityTier(
  catchEntry: CatchEntry,
  allCatches: CatchEntry[],
): keyof typeof DENSITY_CONFIG {
  if (catchEntry.catchLat == null || catchEntry.catchLng == null) return "sparse";
  const nearbyCount = allCatches.filter((c) => {
    if (c.id === catchEntry.id || c.catchLat == null || c.catchLng == null) return false;
    const dist = getDistanceMeters(
      catchEntry.catchLat!,
      catchEntry.catchLng!,
      c.catchLat,
      c.catchLng,
    );
    return dist <= DENSITY_RADIUS_METERS;
  }).length;
  const total = nearbyCount + 1;
  if (total >= DENSITY_CONFIG.hot.min) return "hot";
  if (total >= DENSITY_CONFIG.moderate.min) return "moderate";
  return "sparse";
}

function formatCatchDate(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatCatchTime(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function formatCatchDateTime(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function formatCoord(lat: number, lng: number): string {
  const latDir = lat >= 0 ? "N" : "S";
  const lngDir = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}°${latDir}, ${Math.abs(lng).toFixed(4)}°${lngDir}`;
}

function formatLureName(value: string): string {
  return lureDisplayName(value);   // lures by their catalogue name; colours in title case
}

function getSpeciesLabel(species?: BassSpecies): string {
  if (!species) return "Largemouth";
  return (
    SPECIES_OPTIONS.find((s) => s.value === species)?.label || "Largemouth"
  );
}

// =============================================================================
// GLOBAL CACHE (The Fix for Stale/Slow Data)
// =============================================================================
// Everything below is per account (lib/account-scope.ts): two people on one
// phone never see or upload each other's catches.
let globalEntriesCache: CatchEntry[] | null = null;
let globalEntriesAccount: string | null = null;   // whose catches globalEntriesCache holds
const API_CACHE_KEY = "bc_api_catches_cache";
const LAST_CATCH_DEFAULTS_KEY = "bc_last_catch_defaults";
const OFFLINE_KEY = "offline_catches";

function setGlobalEntries(entries: CatchEntry[] | null) {
  globalEntriesCache = entries;
  globalEntriesAccount = getAccount();
}

// Every screen has its own useCatchLog, and the camera saves through another one. A change in any of
// them reaches them all: a fish logged from Fish mode's camera used to be missing from that trip's
// Catches, bag and map until the list was fetched again (found Jan 1 2027).
const entryListeners = new Set<(entries: CatchEntry[]) => void>();
function shareEntries(entries: CatchEntry[]) {
  setGlobalEntries(entries);
  entryListeners.forEach((l) => l(entries));
}
/** Saved since a list request went out: its answer can't know about them yet. */
let justAdded: { entry: CatchEntry; at: number }[] = [];
function addToAll(entry: CatchEntry, mine: CatchEntry[]): CatchEntry[] {
  const before = currentGlobalEntries() || mine;
  const next = [entry, ...before.filter((e) => e.id !== entry.id)];
  justAdded = [...justAdded.filter((x) => Date.now() - x.at < 120_000), { entry, at: Date.now() }];
  shareEntries(next);
  raiseAlert(catchAlert(entry, before, getBagRules()));
  return next;
}

/** The in-memory list, only if it belongs to the signed-in account. */
function currentGlobalEntries(): CatchEntry[] | null {
  return globalEntriesAccount === getAccount() ? globalEntriesCache : null;
}

// A previous account's list must never be shown or reused. On sign-out, its copy
// of the server list is removed from the phone too (unsent catches stay, and
// upload when that person signs back in).
onAccountChange((next, previous) => {
  globalEntriesCache = null;
  globalEntriesAccount = null;
  justAdded = [];
  if (!next && previous) removeScoped(API_CACHE_KEY, previous);
});

// Offline copy of the server list. With a long history it can exceed the WebView's
// storage quota; skip the copy then instead of throwing out of a fetch/save/delete.
function saveCatchCache(entries: CatchEntry[]) {
  writeScoped(API_CACHE_KEY, JSON.stringify(entries));
}

function readOfflineCatches(): CatchEntry[] {
  try {
    return JSON.parse(localStorage.getItem(queueKey(OFFLINE_KEY)) || "[]");
  } catch {
    return [];
  }
}

/** Unsent catches for this account. Throws if storage is full (the caller tells the angler). */
/** Why the last catch couldn't be kept: "full" only when the phone said it was out of room. */
let saveProblem: "full" | "other" = "other";
function writeOfflineCatches(entries: CatchEntry[]) {
  localStorage.setItem(queueKey(OFFLINE_KEY), JSON.stringify(entries));
}

/** Server list + unsent catches stored on this device for the signed-in account. */
function loadLocalEntries(): CatchEntry[] {
  let cachedEntries: CatchEntry[] = [];
  try {
    cachedEntries = JSON.parse(readScoped(API_CACHE_KEY) || "[]");
  } catch {
    cachedEntries = [];
  }
  const offlineEntries = getAccount() ? readOfflineCatches() : [];
  const offlineIds = new Set(offlineEntries.map((e) => e.id));
  return [...offlineEntries, ...cachedEntries.filter((e) => !offlineIds.has(e.id))];
}


// Store last used lure/color/species for auto-population
type LastCatchDefaults = {
  lure?: string;
  color?: string;
  species?: BassSpecies;
  timestamp: number;
};

function saveLastCatchDefaults(lure: string, color: string, species: BassSpecies) {
  const defaults: LastCatchDefaults = {
    lure: lure || undefined,
    color: color || undefined,
    species,
    timestamp: Date.now(),
  };
  writeScoped(LAST_CATCH_DEFAULTS_KEY, JSON.stringify(defaults));
}

/** A plan's lure name ("Paddle Tail Swimbait") as the catch form's lure value, when the form has it. */
function planLureForForm(name: string | null): string | null {
  if (!name) return null;
  const v = name.trim().toLowerCase().replace(/[_-]+/g, " ");
  return LURE_OPTIONS.find((o) => o.value === v)?.value ?? null;
}

function loadLastCatchDefaults(): LastCatchDefaults | null {
  try {
    const stored = readScoped(LAST_CATCH_DEFAULTS_KEY);
    if (!stored) return null;
    const defaults: LastCatchDefaults = JSON.parse(stored);
    // Only use if within 24 hours
    const twentyFourHours = 24 * 60 * 60 * 1000;
    if (Date.now() - defaults.timestamp > twentyFourHours) {
      return null;
    }
    return defaults;
  } catch {
    return null;
  }
}

// Global callback for when entries are updated (helps with race conditions)
let globalEntriesUpdateCallback: (() => void) | null = null;

export function onEntriesUpdate(callback: () => void): () => void {
  globalEntriesUpdateCallback = callback;
  return () => { globalEntriesUpdateCallback = null; };
}

// Direct access to global cache - bypasses React state for marker rendering
export function getGlobalEntries(): CatchEntry[] {
  return currentGlobalEntries() || [];
}

// GLOBAL sync lock - shared across ALL useCatchLog instances to prevent duplicate syncs
let globalSyncInProgress = false;
let globalLastSyncAttempt = 0;
const GLOBAL_SYNC_DEBOUNCE_MS = 10000; // 10 seconds between sync attempts

// =============================================================================
// CUSTOM HOOK: useCatchLog
// =============================================================================
export function useCatchLog(
  activeLake: ActiveLake,
  options?: { disableListView?: boolean },
) {
  const { getToken, isSignedIn } = usePlatformAuth();
  // Get native auth credentials for mobile endpoints
  const nativeAuth = useNativeAuth();
  const [state, setState] = useState<CatchLogState>(() => {
    // Load from globalEntriesCache if available (preserves data across component remounts)
    // Otherwise load from localStorage
    const mem = currentGlobalEntries();
    if (mem && mem.length > 0) {
      console.log('[CatchLog] INIT - source: globalEntriesCache, entries:', mem.length);
      return {
        isOpen: false,
        view: "list",
        entries: mem,
        selectedEntry: null,
        isEditing: false,
        visibleCount: ENTRIES_PER_PAGE,
      };
    }

    // No cache - load this account's copy from device storage
    const initialEntries = loadLocalEntries();
    console.log('[CatchLog] INIT - source: localStorage, entries:', initialEntries.length);
    if (initialEntries.length > 0) setGlobalEntries(initialEntries);

    return {
      isOpen: false,
      view: "list",
      entries: initialEntries,
      selectedEntry: null,
      isEditing: false,
      visibleCount: ENTRIES_PER_PAGE,
    };
  });

  const [isLoading, setIsLoading] = useState(state.entries.length === 0);
  const [error, setError] = useState<string | null>(null);

  // Version counter to signal when entries change (helps trigger re-renders in consumers)
  const [entriesVersion, setEntriesVersion] = useState(0);

  const getOfflineCatches = useCallback((): CatchEntry[] => readOfflineCatches(), []);

  // Another screen saved, changed or removed a catch
  useEffect(() => {
    const on = (entries: CatchEntry[]) => {
      setState((s) => (s.entries === entries ? s : { ...s, entries }));
      setEntriesVersion((v) => v + 1);
    };
    entryListeners.add(on);
    const now = currentGlobalEntries();      // it may have happened between the first render and now
    if (now) setState((s) => (s.entries === now ? s : { ...s, entries: now }));
    return () => { entryListeners.delete(on); };
  }, []);

  const fetchCatches = useCallback(async () => {
    if (state.entries.length === 0) setIsLoading(true);
    setError(null);
    try {
      let apiEntries: CatchEntry[] = [];
      let fetchedOk = false;           // the server answered (an empty list is a real answer)
      const fetchAccount = getAccount();
      const askedAt = Date.now();

      const isNative = isNativePlatform();
      const hasNativeAuth = !!(nativeAuth.userEmail && nativeAuth.userId);

      console.log('[CatchLog] fetchCatches - isNative:', isNative, 'hasNativeAuth:', hasNativeAuth, 'email:', nativeAuth.userEmail);

      // Use mobile endpoint on native platforms
      if (isNative && hasNativeAuth) {
        try {
          console.log('[CatchLog] Fetching via mobile endpoint...');
          const records = await listAllCatches((limit, offset) =>
            listCatchesMobile(nativeAuth.userEmail!, nativeAuth.userId!, limit, offset));
          apiEntries = records.map(apiRecordToEntry);
          fetchedOk = true;
        } catch (apiErr) {
          console.warn("Mobile catch fetch failed:", apiErr);
        }
      } else if (!isNative) {
        // Web platform: use JWT token
        const token = await getToken();
        if (token) {
          try {
            const records = await listAllCatches((limit, offset) => listCatches(token, limit, offset));
            apiEntries = records.map(apiRecordToEntry);
            fetchedOk = true;
          } catch (apiErr) {
            console.warn("Background fetch failed:", apiErr);
          }
        }
      } else {
        // Native but no auth yet - skip and wait for auth
        console.log('[CatchLog] Native platform but no auth yet, skipping fetch');
        setIsLoading(false);
        return;
      }

      // Signed out or switched accounts while the request was out: drop the answer
      if (getAccount() !== fetchAccount) return;

      // Filter out offline catches that have been synced (exist on server)
      const offline = getOfflineCatches();
      const trulyOffline = offline.filter((offlineEntry) => !isOnServer(offlineEntry, apiEntries));

      // Update offline storage with only truly offline catches
      if (trulyOffline.length !== offline.length) {
        console.log(`[CatchLog] Cleaned ${offline.length - trulyOffline.length} synced catches from offline storage`);
        try { writeOfflineCatches(trulyOffline); } catch { /* storage full: cleaned next time */ }
      }

      // Also preserve any local-only entries from current state that aren't in API
      // (these might be entries that were created but not yet synced)
      const apiIds = new Set(apiEntries.map(e => e.id));
      const offlineIds = new Set(trulyOffline.map(e => e.id));
      const known = currentGlobalEntries() || state.entries;
      const localOnlyEntries = known.filter(e =>
        !apiIds.has(e.id) && !offlineIds.has(e.id) && e.id.startsWith('offline-')
        && !isOnServer(e, apiEntries)      // it has synced: keeping it would show and send it twice
      );

      // Preserve demo catches (source: "demo") - these are for App Store screenshots
      const demoEntries = known.filter(e => e.source === "demo");
      // Saved while this request was out
      const newer = justAdded.filter((x) => x.at >= askedAt && !apiIds.has(x.entry.id) && !x.entry.id.startsWith("offline-")).map((x) => x.entry);

      // If we found local-only entries, add them to offline storage
      if (localOnlyEntries.length > 0) {
        console.log('[CatchLog] Found', localOnlyEntries.length, 'local-only entries, preserving them');
        const updatedOffline = [...localOnlyEntries, ...trulyOffline];
        try { writeOfflineCatches(updatedOffline); } catch { /* storage full */ }
      }

      // If the fetch FAILED and nothing is waiting to upload, keep showing the cached list.
      // (A successful empty answer, e.g. a new account, must replace it.)
      if (!fetchedOk && trulyOffline.length === 0 && localOnlyEntries.length === 0) {
        console.log('[CatchLog] Offline or API failed - preserving cached data');
        setIsLoading(false);
        return;
      }

      const mergedEntries = [...newer, ...demoEntries, ...localOnlyEntries, ...trulyOffline, ...apiEntries];
      console.log('[CatchLog] FETCH COMPLETE - apiEntries:', apiEntries.length, 'trulyOffline:', trulyOffline.length, 'localOnly:', localOnlyEntries.length, 'demo:', demoEntries.length, 'merged:', mergedEntries.length);
      shareEntries(mergedEntries);

      // Only update the offline copy when the server actually answered
      if (fetchedOk) {
        saveCatchCache(apiEntries);
      }

      setState((s) => {
        // Log if selectedEntry would change from this fetch
        if (s.selectedEntry) {
          const fromEntries = mergedEntries.find((e) => e.id === s.selectedEntry!.id);
          if (fromEntries) {
            console.log('[CatchLog] fetchCatches - selectedEntry vs entries:', {
              selectedLat: s.selectedEntry.catchLat,
              selectedLng: s.selectedEntry.catchLng,
              entriesLat: fromEntries.catchLat,
              entriesLng: fromEntries.catchLng,
              match: s.selectedEntry.catchLat === fromEntries.catchLat &&
                     s.selectedEntry.catchLng === fromEntries.catchLng,
            });
          }
        }
        // Keep selectedEntry unchanged - trust the optimistic update
        return { ...s, entries: mergedEntries };
      });
      setEntriesVersion((v) => {
        console.log('[CatchLog] Incrementing entriesVersion to:', v + 1);
        return v + 1;
      });
      // Notify any listeners that entries have been updated
      if (globalEntriesUpdateCallback) {
        console.log('[CatchLog] Calling globalEntriesUpdateCallback');
        setTimeout(() => globalEntriesUpdateCallback?.(), 50);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getOfflineCatches, state.entries.length, nativeAuth.userEmail, nativeAuth.userId]);

  // Track which auth credentials we've fetched for
  const lastFetchedAuthRef = useRef<string | null>(null);

  // Signed in as someone else (or signed out): show only that account's catches
  useEffect(() => onAccountChange(() => {
    const entries = loadLocalEntries();
    setGlobalEntries(entries.length > 0 ? entries : null);
    lastFetchedAuthRef.current = null;    // fetch the new account's list
    setState((s) => ({ ...s, entries, selectedEntry: null, isEditing: false, view: "list" }));
    setEntriesVersion((v) => v + 1);
  }), []);

  useEffect(() => {
    const isNative = isNativePlatform();
    const authKey = isNative
      ? `${nativeAuth.userEmail}:${nativeAuth.userId}`
      : isSignedIn ? "web-signed-in" : null;

    // Skip if no auth available
    if (!authKey || authKey.includes("undefined")) return;

    // Skip if we already fetched for this auth
    if (lastFetchedAuthRef.current === authKey) return;

    // Fetch and mark as fetched
    lastFetchedAuthRef.current = authKey;
    fetchCatches();
  }, [fetchCatches, isSignedIn, nativeAuth.userEmail, nativeAuth.userId]);

  // Ref to prevent concurrent sync operations
  const isSyncingRef = useRef(false);

  const syncOfflineCatches = useCallback(async () => {
    // Use GLOBAL lock to prevent concurrent syncs across all hook instances
    if (globalSyncInProgress) {
      console.log('[CatchLog] Global sync already in progress, skipping');
      return;
    }

    // Also check global debounce
    const now = Date.now();
    if (now - globalLastSyncAttempt < GLOBAL_SYNC_DEBOUNCE_MS) {
      console.log('[CatchLog] Global sync debounced, last attempt was', Math.round((now - globalLastSyncAttempt) / 1000), 's ago');
      return;
    }

    const offline = getOfflineCatches();
    if (offline.length === 0) return;

    // Set global lock
    globalSyncInProgress = true;
    globalLastSyncAttempt = now;
    setIsLoading(true);

    const isNative = isNativePlatform();
    const hasNativeAuth = !!(nativeAuth.userEmail && nativeAuth.userId);

    // On native, use mobile endpoint; on web, use JWT
    if (isNative && !hasNativeAuth) {
      console.log('[CatchLog] syncOfflineCatches: No native auth, skipping');
      setIsLoading(false);
      globalSyncInProgress = false;
      return;
    }

    const token = isNative ? null : await getToken();
    if (!isNative && !token) {
      console.log('[CatchLog] syncOfflineCatches: No web token, skipping');
      setIsLoading(false);
      globalSyncInProgress = false;
      return;
    }

    // Upload only as the account these catches belong to
    const syncAccount = getAccount();
    if (!syncAccount || (isNative && nativeAuth.userEmail?.toLowerCase() !== syncAccount)) {
      console.log('[CatchLog] syncOfflineCatches: account not confirmed, skipping');
      setIsLoading(false);
      globalSyncInProgress = false;
      return;
    }

    let syncedCount = 0;
    let photosUploaded = 0;

    // Process one catch at a time and update localStorage IMMEDIATELY after each success
    // This prevents re-syncing if interrupted
    for (const entry of offline) {
      if (getAccount() !== syncAccount) break;   // signed out mid-sync: the rest wait for their owner
      try {
        const input = entryToApiInput(entry, activeLake);
        input.source = entry.source || "manual";

        // Upload pending photo if present
        if (entry.pendingPhotoBase64 && !entry.photoUrl) {
          try {
            console.log('[CatchLog] Uploading pending photo for offline catch:', entry.id);
            // Convert base64 to File
            const base64Data = entry.pendingPhotoBase64.split(',')[1] || entry.pendingPhotoBase64;
            const byteCharacters = atob(base64Data);
            const byteNumbers = new Array(byteCharacters.length);
            for (let i = 0; i < byteCharacters.length; i++) {
              byteNumbers[i] = byteCharacters.charCodeAt(i);
            }
            const byteArray = new Uint8Array(byteNumbers);
            const blob = new Blob([byteArray], { type: 'image/jpeg' });
            const file = new File([blob], `catch_${Date.now()}.jpeg`, { type: 'image/jpeg' });

            // Get presigned URL and upload
            let upload_url: string;
            let public_url: string;

            if (isNative && hasNativeAuth) {
              const result = await getPresignedUrlMobile(file.name, file.type, nativeAuth.userEmail!, nativeAuth.userId!);
              upload_url = result.upload_url;
              public_url = result.public_url;
            } else {
              const result = await getPresignedUrl(file.name, file.type, token!);
              upload_url = result.upload_url;
              public_url = result.public_url;
            }

            await uploadFileToR2(upload_url, file);
            console.log('[CatchLog] Pending photo uploaded:', public_url);
            input.photo_url = public_url;
            photosUploaded++;
          } catch (uploadErr) {
            console.error('[CatchLog] Failed to upload pending photo:', uploadErr);
            // Photo upload failed - keep this catch for next sync attempt, continue to next
            continue;
          }
        }

        if (isNative && hasNativeAuth) {
          await createCatchMobile(input, nativeAuth.userEmail!, nativeAuth.userId!);
        } else {
          await createCatch(input, token!);
        }
        void processHighlightQueue();   // clips waiting for this catch can go now

        // SUCCESS! Remove this catch from offline storage IMMEDIATELY
        // This prevents re-syncing if the app is interrupted
        const currentOffline = getOfflineCatches();
        const updatedOffline = currentOffline.filter(c => c.id !== entry.id);
        try { writeOfflineCatches(updatedOffline); } catch { /* removed again after the next fetch */ }
        console.log('[CatchLog] Synced catch', entry.id, '- removed from offline storage');

        syncedCount++;
      } catch (e) {
        console.error('[CatchLog] Failed to sync catch:', entry.id, e);
        // Keep this catch in offline storage (don't remove it)
      }
    }

    await fetchCatches();
    if (syncedCount > 0) {
      const photoMsg = photosUploaded > 0 ? ` (${photosUploaded} photos uploaded)` : '';
      console.log(`[CatchLog] Synced ${syncedCount} catches${photoMsg}`);
    }
    setIsLoading(false);
    globalSyncInProgress = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLake, fetchCatches, getOfflineCatches, nativeAuth.userEmail, nativeAuth.userId]);

  // Auto-sync offline catches when coming online or app resumes
  useEffect(() => {
    let lastSyncAttempt = 0;
    const SYNC_DEBOUNCE_MS = 5000; // Don't sync more than once per 5 seconds

    const handleOnline = () => {
      const now = Date.now();
      if (now - lastSyncAttempt < SYNC_DEBOUNCE_MS) {
        console.log('[CatchLog] Sync debounced (too soon)');
        return;
      }
      lastSyncAttempt = now;

      console.log('[CatchLog] Network online - checking for offline catches to sync');
      const offline = getOfflineCatches();
      if (offline.length > 0) {
        console.log(`[CatchLog] Found ${offline.length} offline catches, triggering sync`);
        syncOfflineCatches();
      }
    };

    // Listen for browser online event
    window.addEventListener('online', handleOnline);

    // For Capacitor: listen for app resume (coming back to foreground)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        const now = Date.now();
        if (now - lastSyncAttempt < SYNC_DEBOUNCE_MS) {
          console.log('[CatchLog] Visibility sync debounced (too soon)');
          return;
        }
        lastSyncAttempt = now;

        console.log('[CatchLog] App visible and online - checking for offline catches');
        const offline = getOfflineCatches();
        if (offline.length > 0) {
          console.log(`[CatchLog] Found ${offline.length} offline catches, triggering sync`);
          syncOfflineCatches();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Also check on initial mount if we have offline catches and are online
    if (navigator.onLine) {
      const offline = getOfflineCatches();
      if (offline.length > 0) {
        console.log(`[CatchLog] Initial check: ${offline.length} offline catches, online - triggering sync`);
        // Delay slightly to let auth initialize
        lastSyncAttempt = Date.now();
        setTimeout(syncOfflineCatches, 2000);
      }
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [getOfflineCatches, syncOfflineCatches]);

  const lakeCatches = useMemo(() => {
    if (!activeLake) return [];
    return state.entries
      .filter(
        (c) =>
          c.lakeName === activeLake.name ||
          (c.lakeLat != null && c.lakeLng != null &&
            Math.abs(c.lakeLat - activeLake.lat) < 0.01 &&
            Math.abs(c.lakeLng - activeLake.lng) < 0.01),
      )
      .sort(
        (a, b) =>
          new Date(b.caughtAt).getTime() - new Date(a.caughtAt).getTime(),
      );
  }, [state.entries, activeLake]);

  const todayCatches = useMemo(() => {
    const todayString = new Date().toDateString();
    return lakeCatches.filter((c) => {
      const catchDate = new Date(c.caughtAt).toDateString();
      return catchDate === todayString;
    });
  }, [lakeCatches]);

  const open = useCallback(
    () =>
      setState((s) => ({
        ...s,
        isOpen: true,
        view: "list",
        selectedEntry: null,
        isEditing: false,
      })),
    [],
  );
  const close = useCallback(
    () => setState((s) => ({ ...s, isOpen: false })),
    [],
  );
  const showList = useCallback(
    () =>
      setState((s) => ({
        ...s,
        view: "list",
        selectedEntry: null,
        isEditing: false,
      })),
    [],
  );
  const showDetail = useCallback(
    (entry: CatchEntry) =>
      setState((s) => ({
        ...s,
        isOpen: true,
        view: "detail",
        selectedEntry: entry,
        isEditing: false,
      })),
    [],
  );
  const showForm = useCallback(
    (entry?: CatchEntry) => {
      console.log("[CatchLog] showForm called, entry:", entry ? "has entry" : "no entry", "activeLake:", activeLake?.name || "null");
      setState((s) => {
        console.log("[CatchLog] showForm setState, prev isOpen:", s.isOpen, "-> new isOpen: true");
        return {
          ...s,
          isOpen: true,
          view: "form",
          selectedEntry: entry || null,
          isEditing: !!entry?.id,
        };
      });
    },
    [activeLake],
  );
  const loadMore = useCallback(
    () =>
      setState((s) => ({
        ...s,
        visibleCount: s.visibleCount + ENTRIES_PER_PAGE,
      })),
    [],
  );

  const addCatch = useCallback(
    async (catchData: Omit<CatchEntry, "id" | "createdAt">) => {
      if (!activeLake) return null;
      const tempId = `offline-${Date.now()}`;
      // Attach the running Finder session only if the catch happened during it
      // (an old photo imported mid-session is not part of this trip).
      const ctx = catchContext();
      const sess = getSessionState();
      const caughtMs = catchData.caughtAt ? new Date(catchData.caughtAt).getTime() : Date.now();
      const inSession = !!ctx && !!sess.startedAt &&
        caughtMs >= sess.startedAt - 5 * 60 * 1000 && caughtMs <= Date.now() + 5 * 60 * 1000;
      const newEntry: CatchEntry = {
        ...catchData,
        ...(inSession && ctx ? { session: ctx } : {}),
        id: tempId,
        clientId: catchData.clientId || newClientId(),
        createdAt: new Date().toISOString(),
        isOffline: false,
      };

      try {
        setIsLoading(true);
        const input = entryToApiInput(newEntry, activeLake);

        let response: { success: boolean; catch_id: string };

        // Use mobile endpoint on native platforms
        if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
          response = await createCatchMobile(input, nativeAuth.userEmail, nativeAuth.userId);
        } else {
          const token = await getToken();
          if (!token) throw new Error("Offline");
          response = await createCatch(input, token);
        }

        const savedEntry = { ...newEntry, id: response.catch_id };
        catchSaved(newEntry.clientId, response.catch_id);   // clips attached in the form follow
        if (newEntry.session) recordCatch(response.catch_id); // session event (catch also carries session_id)
        const newEntries = addToAll(savedEntry, state.entries);
        setState((s) => ({
          ...s,
          entries: newEntries,
          view: "list",
          selectedEntry: null,
          isEditing: false,
          isOpen: options?.disableListView ? false : s.isOpen,
        }));
        return savedEntry;
      } catch (err: any) {
        // LOG THE ERROR so we know why uploads fail
        console.error('[CatchLog] Upload failed:', err?.message || err);
        console.error('[CatchLog] Saving to offline storage');

        const offlineEntry = { ...newEntry, isOffline: true };
        try {
          const currentOffline = getOfflineCatches();
          writeOfflineCatches([offlineEntry, ...currentOffline]);
          const newEntries = addToAll(offlineEntry, state.entries);
          setState((s) => ({
            ...s,
            entries: newEntries,
            view: "list",
            selectedEntry: null,
            isEditing: false,
            isOpen: options?.disableListView ? false : s.isOpen,
          }));
          return offlineEntry;
        } catch (storageErr: any) {
          saveProblem = storageErr?.name === "QuotaExceededError" || storageErr?.code === 22 ? "full" : "other";
          setError("Couldn't save this catch.");
          return null;
        }
      } finally {
        setIsLoading(false);
      }
    },
    [
      activeLake,
      getToken,
      getOfflineCatches,
      options?.disableListView,
      state.entries,
    ],
  );

  const updateCatch = useCallback(
    async (id: string, updates: Partial<CatchEntry>) => {
      // Debug: Log location update
      console.log("[CatchLog] updateCatch called:", {
        id,
        updateLat: updates.catchLat,
        updateLng: updates.catchLng,
      });

      // Use globalEntriesCache to avoid stale closure issues with state.entries
      const currentEntries = currentGlobalEntries() || state.entries;
      console.log("[CatchLog] Current entries count:", currentEntries.length);

      const updatedEntries = currentEntries.map((c) =>
        c.id === id ? { ...c, ...updates } : c,
      );
      shareEntries(updatedEntries);

      const updatedEntry = updatedEntries.find((c) => c.id === id);
      console.log("[CatchLog] Optimistic update applied:", {
        entryLat: updatedEntry?.catchLat,
        entryLng: updatedEntry?.catchLng,
        entriesCount: updatedEntries.length,
      });

      setState((s) => ({
        ...s,
        entries: updatedEntries,
        selectedEntry: updatedEntry || null,
        view: "detail",
        isEditing: false,
      }));
      try {
        // Check if this is an offline catch (not yet synced to backend)
        const isOfflineCatch = id.startsWith("offline-");

        if (isOfflineCatch) {
          // Offline catches: update in localStorage only, skip API
          console.log("[CatchLog] Updating offline catch locally:", id);
          const offlineCatches = getOfflineCatches();
          const updatedOffline = offlineCatches.map((c: CatchEntry) =>
            c.id === id ? { ...c, ...updates } : c
          );
          writeOfflineCatches(updatedOffline);
          console.log("[CatchLog] Offline catch updated in localStorage");
        } else {
          // Online catches: update via API
          const currentEntry = currentEntries.find((e) => e.id === id);
          if (currentEntry) {
            const merged = { ...currentEntry, ...updates };
            const apiInput = entryToApiInput(merged, activeLake);

            console.log("[CatchLog] Sending to API:", {
              lat: apiInput.lat,
              lng: apiInput.lng,
            });

            // Use mobile endpoint on native platforms
            if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
              console.log("[CatchLog] Updating via mobile endpoint:", id);
              await updateCatchMobile(id, apiInput, nativeAuth.userEmail, nativeAuth.userId);

              // Sync localStorage with optimistic data
              const apiOnlyEntries = updatedEntries.filter((c) => !c.isOffline);
              saveCatchCache(apiOnlyEntries);
              console.log("[CatchLog] Update successful, caches synced");
            } else {
              const token = await getToken();
              if (token) {
                await updateCatchApi(id, apiInput, token);

                // Sync localStorage with optimistic data
                const apiOnlyEntries = updatedEntries.filter((c) => !c.isOffline);
                saveCatchCache(apiOnlyEntries);
                console.log("[CatchLog] Update successful, caches synced");
              }
            }
          }
        }
      } catch (err) {
        console.error("[CatchLog] Update error:", err);
        // Optimistic update already applied - just log error, don't show alert
        // If update truly failed, next refresh will show correct state
        console.log("[CatchLog] Optimistic update in place, suppressing error alert");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeLake, fetchCatches, nativeAuth.userEmail, nativeAuth.userId],
  );

  const deleteCatch = useCallback(
    async (id: string) => {
      // Use globalEntriesCache to avoid stale closure issues
      const currentEntries = currentGlobalEntries() || state.entries;
      const remaining = currentEntries.filter((c) => c.id !== id);
      shareEntries(remaining);
      setState((s) => ({
        ...s,
        entries: remaining,
        view: "list",
        selectedEntry: null,
        isEditing: false,
      }));
      try {
        // Use mobile endpoint on native platforms
        if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
          console.log("[CatchLog] Deleting via mobile endpoint:", id);
          await deleteCatchMobile(id, nativeAuth.userEmail, nativeAuth.userId);
          const apiOnly = remaining.filter((c) => !c.isOffline);
          saveCatchCache(apiOnly);
        } else {
          const token = await getToken();
          if (token) {
            await deleteCatchApi(id, token);
            const apiOnly = remaining.filter((c) => !c.isOffline);
            saveCatchCache(apiOnly);
          }
        }
      } catch (err) {
        if (id.startsWith("offline-")) {
          const offline = getOfflineCatches();
          try { writeOfflineCatches(offline.filter((c) => c.id !== id)); } catch { /* storage full */ }
        } else {
          console.error("Delete failed", err);
          fetchCatches();
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getOfflineCatches, fetchCatches, nativeAuth.userEmail, nativeAuth.userId],
  );

  // Video: a catch without a photo shows its clip's still; catches with clips carry the count (▶)
  const videos = useCatchVideos(state.entries.length > 0);
  const entriesWithVideo = useMemo(() => (videos.size === 0 ? state.entries : state.entries.map((e) => {
    const v = videos.get(e.id);
    return v ? { ...e, videoPoster: v.poster || undefined, videoCount: v.count, extraPhotos: v.photos, coverSrc: v.cover || undefined } : e;
  })), [state.entries, videos]);

  return {
    isOpen: state.isOpen,
    view: state.view,
    selectedEntry: state.selectedEntry,
    isEditing: state.isEditing,
    entries: entriesWithVideo,
    lakeCatches,
    entriesVersion, // Version counter to detect when entries update
    visibleCatches: todayCatches.slice(0, state.visibleCount),
    hasMore: todayCatches.length > state.visibleCount,
    activeLake,
    isLoading,
    error,
    open,
    close,
    showList,
    showDetail,
    showForm,
    loadMore,
    addCatch,
    updateCatch,
    deleteCatch,
    refresh: fetchCatches,
    syncOfflineCatches,
    hasOffline: state.entries.some((e) => e.isOffline),
  };
}
export type UseCatchLogReturn = ReturnType<typeof useCatchLog>;

// =============================================================================
// COMPONENT: CatchButton
// =============================================================================
type CatchButtonProps = {
  onClick: () => void;
  catchCount: number;
  disabled?: boolean;
};
export function CatchButton({
  onClick,
  catchCount,
  disabled,
}: CatchButtonProps) {
  return (
    <>
      <button
        onClick={onClick}
        disabled={disabled}
        className="catch-float-btn"
        aria-label="Open catch log"
      >
        <FishIcon size={26} />
        {catchCount > 0 && <span className="catch-badge">{catchCount}</span>}
      </button>
      <style>{` .catch-float-btn { position: fixed; top: 50%; left: 20px; transform: translateY(-50%); width: 58px; height: 58px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.15); background: rgba(15, 15, 20, 0.7); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5), inset 0 1px 1px rgba(255, 255, 255, 0.15); color: rgba(255, 255, 255, 0.9); display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1); z-index: 1000; } .catch-float-btn:hover:not(:disabled) { transform: translateY(-52%) scale(1.05); background: rgba(20, 20, 28, 0.85); border-color: rgba(255, 255, 255, 0.3); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6), inset 0 1px 1px rgba(255, 255, 255, 0.3); color: #fff; } .catch-float-btn:active:not(:disabled) { transform: translateY(-50%) scale(0.95); } .catch-float-btn:disabled { opacity: 0.4; cursor: not-allowed; filter: grayscale(1); background: rgba(10, 10, 10, 0.6); border-color: rgba(255,255,255,0.05); } .catch-badge { position: absolute; top: -2px; right: -2px; min-width: 20px; height: 20px; border-radius: 10px; background: linear-gradient(135deg, #4A90E2, #357ABD); color: #fff; font-size: 0.75rem; font-weight: 700; display: flex; align-items: center; justify-content: center; padding: 0 5px; box-shadow: 0 4px 10px rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.2); } `}</style>
    </>
  );
}

// =============================================================================
// COMPONENT: CatchLogModal
// =============================================================================
export type CatchLogModalProps = UseCatchLogReturn & {
  onFlyToLocation?: (lat: number, lng: number) => void;
  onDraftDone?: () => void;
  disableListView?: boolean;
  galleryOnly?: boolean;
};

export function CatchLogModal(props: CatchLogModalProps) {
  const {
    isOpen,
    view,
    selectedEntry,
    isEditing,
    visibleCatches,
    hasMore,
    activeLake,
    close,
    showList,
    showDetail,
    showForm,
    loadMore,
    addCatch,
    updateCatch,
    deleteCatch,
    entries,
    onFlyToLocation,
    onDraftDone,
    syncOfflineCatches,
    hasOffline,
    disableListView,
    galleryOnly,
  } = props;
  // "Catch saved" (board 06) after a new catch from the catch log
  const [justSaved, setJustSaved] = React.useState<CatchEntry | null>(null);

  if (!isOpen) return null;
  if (view === "list" && disableListView) return null;

  const handleFlyToLocation = (lat: number, lng: number) => {
    if (onFlyToLocation) {
      close();
      onFlyToLocation(lat, lng);
    }
  };

  return (
    <>
      <div className="catch-modal-overlay" onClick={close}>
        <div className="catch-modal" onClick={(e) => e.stopPropagation()}>
          {view === "list" && !disableListView && justSaved && (
            <CatchSavedView entry={justSaved} lake={activeLake?.name || justSaved.lakeName}
              onBack={() => setJustSaved(null)} onAnother={() => { setJustSaved(null); showForm(); }} />
          )}
          {view === "list" && !disableListView && !justSaved && (
            <CatchListView
              catches={visibleCatches}
              allEntries={entries}
              lakeCatches={props.lakeCatches}
              hasMore={hasMore}
              activeLake={activeLake}
              onSelectCatch={showDetail}
              onAddNew={() => showForm()}
              onEdit={(e) => showForm(e)}
              onQuickAdd={addCatch}
              onDelete={deleteCatch}
              onLoadMore={loadMore}
              onClose={close}
              onSync={syncOfflineCatches}
              hasOffline={hasOffline}
            />
          )}
          {view === "detail" && selectedEntry ? (
            <CatchDetailView
              entry={selectedEntry}
              allEntries={entries}
              onBack={showList}
              onEdit={() => showForm(selectedEntry)}
              onDelete={() => deleteCatch(selectedEntry.id)}   // CatchDetailView asks first
              onFlyToLocation={handleFlyToLocation}
              readOnly={false}
            />
          ) : view === "detail" && !selectedEntry ? (
            // Fallback: if detail view but no entry, close or show list
            (() => {
              console.warn("[CatchModal] Detail view but no selectedEntry - closing");
              setTimeout(() => close(), 0);
              return null;
            })()
          ) : null}
          {view === "form" && (
            <CatchFormView
              entry={selectedEntry}
              isEditing={isEditing}
              activeLake={activeLake}
              galleryOnly={galleryOnly}
              onSave={async (data) => {
                if (isEditing && selectedEntry) {
                  await updateCatch(selectedEntry.id, data);
                  return null;
                } else {
                  const result = await addCatch(data as Omit<CatchEntry, "id" | "createdAt">);
                  if (!result) return null;            // not saved anywhere: the form stays, and says so
                  if (!selectedEntry?.id) onDraftDone?.();
                  if (disableListView) close();
                  else setJustSaved(result);
                  return result;
                }
              }}
              onCancel={() => {
                if (!isEditing && !selectedEntry?.id) {
                  onDraftDone?.();
                  if (disableListView) close();
                  else showList();
                  return;
                }
                if (selectedEntry) showDetail(selectedEntry);
                else if (disableListView) close();
                else showList();
              }}
            />
          )}
        </div>
      </div>
      <style>{` .catch-modal-overlay { position: fixed; inset: 0; z-index: 2600; background: #080F18; display: flex; justify-content: center; } .catch-modal { width: 100%; max-width: 520px; height: 100%; display: flex; flex-direction: column; overflow: hidden; color: white; background: #080F18; } `}</style>
    </>
  );
}

/** "Catch saved" (Dec 31 2026, ChatGPT catch board 06). Says "saved on this phone" only when the
 *  catch is waiting to sync; it's durably written either way. */
function CatchSavedView({ entry, lake, onBack, onAnother }: { entry: CatchEntry; lake: string; onBack: () => void; onAnother: () => void }) {
  const photo = entry.imageData || entry.photoUrl || entry.videoPoster || null;
  const w = sizeText(entry) ? `${sizeText(entry)} · ` : "";
  return (
    <div className="c2 c2-cform">
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-lib__kicker">{lake}</div>
        <h1 className="c2-lib__title">Catch saved</h1>
      </header>
      {photo && <div className="c2-cform__photo"><img src={photo} alt="" /></div>}
      <h2 className="c2-detail__h2" style={{ marginTop: 14 }}>{w}{getSpeciesLabel(entry.species)}</h2>
      <p className="c2-clog__muted" style={{ margin: 0 }}>{[formatCatchTime(entry.caughtAt), entry.lure ? formatLureName(entry.lure) : null, entry.color ? formatLureName(entry.color) : null].filter(Boolean).join(" · ")}</p>
      {entry.isOffline && (
        <div className="c2-detail__plan" style={{ marginTop: 16 }}>
          <div className="c2-detail__planlabel">Saved on this phone</div>
          <p>Your catch will sync automatically when you're back online.</p>
        </div>
      )}
      <button className="c2-btn c2-ins__primary" style={{ marginTop: 18 }} onClick={onBack}>Back to catch log</button>
      <button className="c2-btn c2-ins__secondary" onClick={onAnother}>Log another catch</button>
    </div>
  );
}

// =============================================================================
// SUB-COMPONENT: CatchListView
// =============================================================================
type CatchListViewProps = {
  catches: CatchEntry[];
  allEntries: CatchEntry[];
  /** Every catch on this lake, newest first (earlier days). */
  lakeCatches?: CatchEntry[];
  hasMore: boolean;
  activeLake: ActiveLake;
  onSelectCatch: (entry: CatchEntry) => void;
  onAddNew: () => void;
  onEdit?: (entry: CatchEntry) => void;
  onQuickAdd?: (data: Omit<CatchEntry, "id" | "createdAt">) => Promise<CatchEntry | null>;
  onDelete?: (id: string) => Promise<void> | void;
  onLoadMore: () => void;
  onClose: () => void;
  onSync?: () => Promise<void> | void;
  hasOffline?: boolean;
};

const FishGlyph = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 16c4-6.5 12-8.5 19-3.5l6-4.5v16l-6-4.5C15 24.5 7 22.5 3 16z" /><circle cx="9.5" cy="15" r="1.3" fill="currentColor" /><path d="M14 11c1.5 3 1.5 7 0 10" />
  </svg>
);

const FishGlyphSmall = () => <FishGlyph size={22} />;

// Catch log (Dec 31 2026, ChatGPT catch boards 05 and 07–11): days of catches on this lake with the
// day's count and bag (weighed fish only, "2 of 3 weighed"), Log a catch, +1 fish with the current
// lure and species, the confirmation card (Undo · Add a photo · Add size), offline and syncing.
export function CatchListView(props: CatchListViewProps) {
  const { catches, lakeCatches, allEntries, activeLake, onSelectCatch, onAddNew, onEdit, onQuickAdd, onDelete, onClose, onSync, hasOffline } = props;
  const [days, setDays] = React.useState(3);
  const [showEarlier, setShowEarlier] = React.useState(false);   // no catch today: earlier days on request
  const [syncing, setSyncing] = React.useState(false);
  const [quick, setQuick] = React.useState<{ clientId: string; at: string; species: string; lure: string } | null>(null);
  const [setup, setSetup] = React.useState(false);
  const [choosing, setChoosing] = React.useState(false);
  const saved = React.useMemo(() => loadLastCatchDefaults(), []);
  const [qLure, setQLure] = React.useState<string | null>(saved?.lure || null);
  const [qColor, setQColor] = React.useState<string | null>(saved?.color || null);
  const [qSpecies, setQSpecies] = React.useState<string>(saved?.species || "largemouth");
  const [busy, setBusy] = React.useState(false);

  const pool = lakeCatches && lakeCatches.length ? lakeCatches : catches;
  const todayKey = localDateString(new Date());
  const groups = React.useMemo(() => {
    const m = new Map<string, CatchEntry[]>();
    for (const c of [...pool].sort((a, b) => new Date(b.caughtAt).getTime() - new Date(a.caughtAt).getTime())) {
      const k = localDateKey(c.caughtAt);
      m.set(k, [...(m.get(k) || []), c]);
    }
    return [...m.entries()];
  }, [pool]);
  const today = groups.find(([k]) => k === todayKey);
  const earlier = groups.filter(([k]) => k !== todayKey);
  const shown = today ? [today, ...earlier.slice(0, Math.max(0, days - 1))] : showEarlier ? earlier.slice(0, days) : [];
  const offlineCount = pool.filter((c) => c.isOffline).length;
  const lureName = (id?: string | null) => (id ? formatLureName(id) : null);
  const dayTitle = (k: string) => {
    const [y, mo, d] = k.split("-").map(Number);
    const date = new Date(y, mo - 1, d);
    const label = date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}) });
    return k === todayKey ? `Today · ${label}` : label;
  };
  const daySummary = (list: CatchEntry[]) => {
    const bag = bestFive(list, "weight") ?? bestFive(list, "length");   // a bag is your best five
    return `${list.length} fish · ${bag ? `${bag} bag` : "No sizes yet"}`;
  };

  const plusOne = async () => {
    if (!onQuickAdd || !activeLake) return;
    if (!qLure) { setSetup(true); return; }
    setBusy(true);
    const clientId = newClientId();   // each deliberate tap is its own catch
    const at = new Date().toISOString();
    const r = await onQuickAdd({
      lakeId: activeLake.id || null, lakeType: "known", lakeName: activeLake.name, lakeLat: activeLake.lat, lakeLng: activeLake.lng,
      catchLat: null, catchLng: null, locationSource: "none", lure: qLure, color: qColor || undefined, species: qSpecies as BassSpecies,
      caughtAt: at, source: "manual", clientId,
    } as Omit<CatchEntry, "id" | "createdAt">);
    setBusy(false);
    if (r) setQuick({ clientId, at, species: qSpecies, lure: qLure });
  };
  const quickEntry = quick ? (allEntries.find((e) => e.clientId === quick.clientId) || pool.find((e) => e.clientId === quick.clientId)) : null;
  const sync = async () => { if (!onSync) return; setSyncing(true); try { await onSync(); } finally { setSyncing(false); } };

  return (
    <div className="c2 c2-clog">
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <button className="c2-detail__back" onClick={onClose}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Back</button>
        <div className="c2-lib__kicker">{activeLake?.name || "Fish"}</div>
        <h1 className="c2-lib__title">Catch log</h1>
      </header>

      {!activeLake ? (
        <div className="c2-lib__empty">
          <span className="c2-clog__emptyicon"><LocationIcon size={34} /></span>
          <h2>Select a lake</h2>
          <p>Choose a lake to see its catch history or start a new log.</p>
          <button className="c2-btn c2-ins__primary" onClick={onClose}>Select a lake</button>
        </div>
      ) : (
        <>
          <div className="c2-clog__actions">
            <button className="c2-btn c2-ins__primary c2-clog__log" onClick={onAddNew}><Plus size={20} /> Log a catch</button>
            {onQuickAdd && <button className="c2-btn c2-ins__secondary c2-clog__plus" onClick={plusOne} disabled={busy}>+1 fish</button>}
          </div>
          {onQuickAdd && (
            <div className="c2-clog__current">
              {qLure ? <span className="c2-cdx__lurethumb"><LureImage id={qLure.trim().toLowerCase().replace(/[-\s]+/g, "_")} finish={qColor} size="small" tagClassName="c2-lure-example c2-cd__thumbtag" /></span> : <span className="c2-clog__fishtile"><FishGlyph /></span>}
              <span className="c2-cdx__luretext">
                <strong>{lureName(qLure) || "No lure set"}</strong>
                <span>{[qColor ? formatLureName(qColor) : null, getSpeciesLabel(qSpecies as BassSpecies)].filter(Boolean).join(" · ")}</span>
              </span>
              <button className="c2-cdx__link" onClick={() => setSetup(true)}>{qLure ? "Change" : "Set up"}</button>
            </div>
          )}

          {quick && quickEntry && (
            <div className="c2-detail__plan c2-clog__added">
              <div className="c2-detail__planlabel">Added at {formatCatchTime(quick.at)}</div>
              <div className="c2-row-between" style={{ alignItems: "center", marginTop: 6 }}>
                <strong>1 {getSpeciesLabel(quick.species as BassSpecies).toLowerCase()} · {lureName(quick.lure)}</strong>
                <button className="c2-cdx__link" onClick={async () => { const id = quickEntry.id; setQuick(null); await onDelete?.(id); }}>Undo</button>
              </div>
              <div className="c2-row-between" style={{ marginTop: 10 }}>
                <button className="c2-cdx__link" onClick={() => onEdit?.(quickEntry)}>Add a photo</button>
                <button className="c2-cdx__link" onClick={() => onEdit?.(quickEntry)}>Add size</button>
              </div>
            </div>
          )}

          {(hasOffline || syncing) && onSync && (
            <div className="c2-detail__plan c2-clog__offline">
              <div className="c2-detail__planlabel">{syncing ? `Syncing ${offlineCount || ""} catch${offlineCount === 1 ? "" : "es"}` : `${offlineCount} catch${offlineCount === 1 ? "" : "es"} on this phone`}</div>
              <div className="c2-row-between" style={{ alignItems: "center", marginTop: 4 }}>
                <span className="c2-clog__muted">{syncing ? "You can keep fishing." : "Waiting for a connection."}</span>
                {!syncing && <button className="c2-cdx__link" onClick={sync}>Sync</button>}
              </div>
            </div>
          )}

          {!today && shown.length === 0 && (
            <div className="c2-lib__empty">
              <span className="c2-clog__emptyicon"><FishGlyph size={34} /></span>
              <h2>No catches today</h2>
              <p>Log a catch or browse your earlier trips on this lake.</p>
              <button className="c2-btn c2-ins__primary" onClick={onAddNew}>Log a catch</button>
              {earlier.length > 0 && <button className="c2-btn c2-ins__secondary" onClick={() => setShowEarlier(true)}>View previous days</button>}
            </div>
          )}

          {shown.map(([k, list]) => {
            const weighed = list.filter((c) => Number(c.weight) > 0).length;
            return (
              <section key={k} className="c2-clog__day">
                <div className="c2-clog__dayhead"><h2>{dayTitle(k)}</h2><span>{daySummary(list)}</span></div>
                {list.map((c) => (
                  <div key={c.id} className="c2-clog__row">
                    <button className="c2-clog__rowmain" onClick={() => onSelectCatch(c)}>
                      <span className="c2-vwrap">
                        {c.coverSrc || c.imageData || c.photoUrl || c.videoPoster ? <img className="c2-clog__thumb" src={c.coverSrc || c.imageData || c.photoUrl || c.videoPoster} alt="" loading="lazy" />
                          : <span className="c2-clog__fishtile"><FishGlyph /></span>}
                        <MediaBadge videos={c.videoCount} photos={(c.extraPhotos || 0) + (c.imageData || c.photoUrl ? 1 : 0)} />
                      </span>
                      <span className="c2-clog__text">
                        <strong>{getSpeciesLabel(c.species)}</strong>
                        <span>{formatCatchTime(c.caughtAt)}{c.lure ? ` · ${formatLureName(c.lure)}` : ""}</span>
                      </span>
                    </button>
                    <span className="c2-clog__right">
                      {sizeText(c)
                        ? <button className="c2-clog__weight" onClick={() => onSelectCatch(c)}>{sizeText(c)}</button>
                        : <button className="c2-clog__addw" onClick={() => (onEdit ? onEdit(c) : onSelectCatch(c))}>Add size</button>}
                      {c.isOffline && <small>{syncing ? "Syncing" : "Offline"}</small>}
                    </span>
                    <button className="c2-clog__chev" onClick={() => onSelectCatch(c)} aria-label="Catch details"><Chevron size={20} color="var(--muted)" /></button>
                  </div>
                ))}
                {weighed > 0 && weighed < list.length && <p className="c2-clog__muted c2-clog__weighed">{weighed} of {list.length} weighed</p>}
              </section>
            );
          })}
          {shown.length > 0 && earlier.length > (today ? days - 1 : days) && (
            <button className="c2-cdx__link c2-clog__more" onClick={() => setDays(days + 3)}>Load more</button>
          )}
        </>
      )}

      {setup && !choosing && (
        <QuickSetup species={qSpecies} onSpecies={setQSpecies} lureLabel={lureName(qLure)} onLure={() => setChoosing(true)}
          onClose={() => setSetup(false)}
          onDone={() => { if (qLure) saveLastCatchDefaults(qLure, qColor || "", qSpecies as BassSpecies); setSetup(false); }} />
      )}
      {choosing && (
        <LureChooser current={qLure} currentColor={qColor} kicker="+1 fish" onClose={() => setChoosing(false)}
          onPick={(id) => { if (id !== qLure) setQColor(null); setQLure(id); setChoosing(false); }} />
      )}
    </div>
  );
}

export type CatchDetailViewProps = {
  entry: CatchEntry;
  allEntries?: CatchEntry[];
  onBack: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onFlyToLocation?: (lat: number, lng: number) => void;
  readOnly?: boolean;
  onLocationClick?: () => void;
};

export function CatchDetailView({
  entry,
  allEntries = [],
  onBack,
  onEdit,
  onDelete,
  onFlyToLocation,
  readOnly = false,
  onLocationClick,
  backLabel,
}: CatchDetailViewProps & { backLabel?: string }) {
  // Catch details (Dec 31 2026, ChatGPT screens 13–17). Deleting asks here (Cancel is the default),
  // so callers delete without asking again.
  const isPB = isBest(entry, allEntries, "weight");
  const isLongest = isBest(entry, allEntries, "length");
  const [sharing, setSharing] = React.useState(false);
  const [askDelete, setAskDelete] = React.useState(false);
  const [lureOpen, setLureOpen] = React.useState(false);
  // The card's picture: the photo, else a clip's still (the media viewer plays the clips)
  const realPhoto = entry.imageData || entry.photoUrl || null;
  const photo = entry.coverSrc || realPhoto || entry.videoPoster || null;
  // Photos and clips (ChatGPT catch media boards, Dec 31 2026): the viewer, Add media and Manage media
  const manageable = !readOnly && entry.source !== "demo";
  const canAdd = manageable && canAddMedia();
  const media = useCatchMedia(entry.source === "demo" ? null : entry.id, entry.clientId, realPhoto);
  const [adding, setAdding] = React.useState<null | "menu" | "photo" | "video">(null);
  const [managing, setManaging] = React.useState(false);
  const lureId = (entry.lure || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
  const hasLure = !!LURE_CATALOG[lureId];
  const lureInfo = useLureImage(lureId, entry.color);
  const lurePic = lureInfo.src;
  // Share video (social v2 boards): the catch's clips, the approved facts, and the lure art only when it shows the logged finish
  const shareClips = entry.source !== "demo" && canShareVideo() ? shareableClips(media.slides) : [];
  const [sharingVideo, setSharingVideo] = React.useState(false);
  const publicLake = entry.lakeType === "known" || entry.lakeKey?.startsWith("cat:") || entry.lakeKey?.startsWith("gnis:") ? entry.lakeName : null;
  const shareFacts = React.useMemo(() => ({
    weight: entry.weight ? Number(entry.weight) : null,
    species: getSpeciesLabel(entry.species),
    lure: entry.lure ? formatLureName(entry.lure) : null,
    finish: entry.color && lureInfo.art?.kind === "exact" ? formatLureName(entry.color) : null,
    lake: publicLake || null,
    lureArt: lureInfo.art && lureInfo.art.kind !== "example" ? lureInfo.art.full : null,
  }), [entry.weight, entry.species, entry.lure, entry.color, lureInfo.art, publicLake]);
  const d = new Date(entry.caughtAt);
  const month = d.getMonth();
  const season = month >= 2 && month <= 4 ? "Spring" : month <= 7 && month >= 5 ? "Summer" : month >= 8 && month <= 10 ? "Fall" : "Winter";
  const speciesName = `${getSpeciesLabel(entry.species)} bass`;
  const length = lengthOf(entry);
  const sub = [speciesName, length != null ? inches(length) : null].filter(Boolean).join(" · ");
  const weight = entry.weight ? Number(entry.weight) : null;
  const time = formatCatchTime(entry.caughtAt);
  const dayShort = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const canEdit = !readOnly && !!onEdit;
  const waterLabel = entry.waterTemp != null ? (entry.waterTempSource?.startsWith("usgs") ? "Measured · USGS gauge" : "Measured") : null;
  const weatherNote = entry.weatherSource === "manual" ? "Weather entered by you."
    : entry.weatherSource === "backfill" ? `Weather recorded for ${time}.` : null;
  const hasWeather = entry.temp != null || entry.windSpeed != null || entry.pressure != null || !!entry.skyCondition;
  const where = entry.catchLat != null && entry.catchLng != null;
  const coordLine = where
    ? `${Math.abs(entry.catchLat!).toFixed(2)}° ${entry.catchLat! >= 0 ? "N" : "S"} · ${Math.abs(entry.catchLng!).toFixed(2)}° ${entry.catchLng! >= 0 ? "E" : "W"}${entry.locationSource === "photo" ? " · From photo" : entry.locationSource === "gps" ? " · GPS" : entry.locationSource === "manual" ? " · Set on map" : ""}`
    : null;
  const mapImg = where && MAPBOX_TOKEN
    ? `https://api.mapbox.com/styles/v1/kaiwenphoenix/cmlssh825005w01s6awzzdncn/static/pin-s+39bfff(${entry.catchLng},${entry.catchLat})/${entry.catchLng},${entry.catchLat},14,0/700x300@2x?access_token=${MAPBOX_TOKEN}&attribution=false&logo=false`
    : null;
  const openMap = where && (onLocationClick || onFlyToLocation)
    ? () => (onLocationClick ? onLocationClick() : onFlyToLocation?.(entry.catchLat!, entry.catchLng!)) : null;

  // The catch card (lib/catch-card): the only values that can reach the shared picture
  const cardFacts = React.useMemo<CardFacts>(() => ({
    weight, length, species: speciesName, record: isPB ? "Personal best" : isLongest ? "My longest" : null, day: dayShort, lake: publicLake || null,
    lure: entry.lure ? formatLureName(entry.lure) : null, finish: entry.color ? formatLureName(entry.color) : null, example: lureInfo.example,
    air: entry.temp ?? null, windDir: entry.windDir || null, wind: entry.windSpeed ?? null, pressureIn: entry.pressure != null ? entry.pressure * 0.02953 : null, sky: entry.skyCondition || null,
  }), [entry, weight, length, speciesName, isPB, isLongest, dayShort, publicLake, lureInfo.example]);
  const cardPhotos = React.useMemo(() => {
    const list = media.slides.filter((x) => x.kind === "photo" && x.image);
    if (!list.length) return { list: photo ? [photo] : [], at: 0 };
    return { list: list.map((x) => x.image!), at: Math.max(0, list.findIndex((x) => x.cover || x.image === photo)) };
  }, [media.slides, photo]);
  const cardLure = hasLure && lurePic ? { src: lurePic, bbox: lureInfo.art?.bbox ?? null } : null;
  const mediaContext = catchLine({ species: getSpeciesLabel(entry.species), weight: entry.weight, lure: formatLureName(entry.lure), date: localDateString(new Date(entry.caughtAt)) });
  const lureRow = (entry.lure || entry.color) && (
    <button className="c2-cdx__lure" onClick={() => hasLure && setLureOpen(true)} disabled={!hasLure}>
      {photo && hasLure && <span className="c2-cdx__lurethumb"><LureImage id={lureId} finish={entry.color} size="small" tagClassName="c2-lure-example c2-cd__thumbtag" /></span>}
      <span className="c2-cdx__luretext"><strong>{formatLureName(entry.lure)}</strong>{entry.color && <span>{formatLureName(entry.color)}</span>}</span>
      {hasLure && <Chevron size={20} color="var(--muted)" />}
    </button>
  );
  const headline = (
    <div className="c2-cdx__head">
      <div>
        <strong className="c2-cdx__weight">{sizeText(entry) ?? speciesName}</strong>
        {weight ? <span className="c2-cdx__sub">{sub}</span> : length != null ? <span className="c2-cdx__sub">{speciesName}</span> : null}
      </div>
      {isPB || isLongest ? <span className="c2-cdx__pb">☆ {isPB && isLongest ? "Heaviest and longest" : isPB ? "Personal best" : "Your longest"}</span> : <span className="c2-cdx__season">{season}</span>}
    </div>
  );

  return (
    <div className="c2 c2-cdx">
      <header className="c2-lib__head c2-cdx__top">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <div className="c2-row-between" style={{ alignItems: "center" }}>
          <button className="c2-detail__back" onClick={onBack}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />{backLabel || (readOnly ? "Close" : "Catch log")}</button>
          <span className="c2-cdx__actions">
            {canEdit && <button className="c2-cdx__edit" onClick={onEdit}>Edit</button>}
            <button className="c2-cdx__shareicon" onClick={() => setSharing(true)} aria-label="Share catch">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8" /><polyline points="16 6 12 2 8 6" /><line x1="12" y1="2" x2="12" y2="15" />
              </svg>
            </button>
          </span>
        </div>
        <div className="c2-lib__kicker">{dayShort} · {time}</div>
        <h1 className="c2-lib__title">Catch details</h1>
      </header>

      {media.slides.length > 0 || photo ? (
        <>
          {media.slides.length > 0
            ? <div className="c2-cdx__media"><CatchMediaViewer media={media} canEdit={canAdd} onAdd={() => setAdding("menu")} context={mediaContext} photoTime={entry.caughtAt} label="Photos and videos" /></div>
            : <div className="c2-cdx__photo"><img src={photo!} alt="" /></div>}
          <div className="c2-cdx__pad">{headline}</div>
          {weight || length != null ? null : canEdit && <div className="c2-cdx__pad"><button className="c2-btn c2-ins__secondary c2-cdx__addw" onClick={onEdit}>Add weight or length</button></div>}
          <div className="c2-cdx__pad">
            {lureRow}
            {manageable && media.slides.length > 0 && (
              <button className="c2-cdx__managerow" onClick={() => setManaging(true)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
                <span>Manage media</span>
                <span className="c2-cdx__managecount">{media.slides.length === 1 ? (media.slides[0].kind === "video" ? "1 video" : "1 photo") : `${media.slides.length} items`}</span>
                <Chevron size={18} color="var(--muted)" />
              </button>
            )}
          </div>
        </>
      ) : canAdd ? (
        <>
          <div className="c2-cdx__pad"><AddFirstMedia onAdd={(w) => setAdding(w)} /></div>
          <div className="c2-cdx__pad">{headline}</div>
          {weight || length != null ? null : canEdit && <div className="c2-cdx__pad"><button className="c2-btn c2-ins__secondary c2-cdx__addw" onClick={onEdit}>Add weight or length</button></div>}
          <div className="c2-cdx__pad">{lureRow}</div>
        </>
      ) : (
        <>
          <div className="c2-cdx__pad">{headline}</div>
          {weight || length != null ? null : canEdit && <div className="c2-cdx__pad"><button className="c2-btn c2-ins__secondary c2-cdx__addw" onClick={onEdit}>Add weight or length</button></div>}
          {hasLure && <div className="c2-cdx__lurehero"><LureImage id={lureId} finish={entry.color} decorative={false} className="c2-cdx__lureimg" tagClassName="c2-lure-example c2-cd__herotag" /></div>}
          <div className="c2-cdx__pad">{lureRow}</div>
        </>
      )}

      <div className="c2-cdx__pad">
        {(hasWeather || entry.waterTemp != null) && (
          <section>
            <h2 className="c2-detail__h2" style={{ marginTop: 20 }}>Conditions</h2>
            <div className="c2-cdx__cond">
              {hasWeather && (
                <div className="c2-cdx__grid">
                  {entry.temp != null && <div><span>Air</span><strong>{Math.round(entry.temp)}°F</strong></div>}
                  {entry.windSpeed != null && <div><span>Wind</span><strong>{[entry.windDir, `${Math.round(entry.windSpeed)} mph`].filter(Boolean).join(" · ")}</strong></div>}
                  {entry.pressure != null && <div><span>Pressure</span><strong>{(entry.pressure * 0.02953).toFixed(2)} inHg</strong></div>}
                  {entry.skyCondition && <div><span>Sky</span><strong>{entry.skyCondition}</strong></div>}
                </div>
              )}
              {entry.waterTemp != null && (
                <div className="c2-cdx__water"><strong>Water</strong><span>{waterLabel}</span><strong>{Math.round(entry.waterTemp)}°F</strong></div>
              )}
            </div>
            {weatherNote && <p className="c2-cdx__note">{weatherNote}</p>}
          </section>
        )}

        <section>
          <div className="c2-row-between" style={{ alignItems: "baseline", marginTop: 22 }}>
            <h2 className="c2-detail__h2" style={{ margin: 0 }}>Location</h2>
            {openMap && <button className="c2-cdx__link" onClick={openMap}>Open map</button>}
          </div>
          <div className="c2-cdx__lake">{entry.lakeName}</div>
          {mapImg && <img className="c2-cdx__map" src={mapImg} alt="" loading="lazy" />}
          {coordLine && <p className="c2-cdx__note">{coordLine}</p>}
          {entry.catchLat == null && entry.source !== "demo" && (
            <p className="c2-cdx__note">No location saved, so this catch has no pin on the map.
              {!readOnly && onEdit && <> <button className="c2-cdx__link" onClick={onEdit}>Set location</button></>}</p>
          )}
        </section>

        {entry.notes && (
          <section>
            <h2 className="c2-detail__h2" style={{ marginTop: 22 }}>Notes</h2>
            <p className="c2-detail__p" style={{ whiteSpace: "pre-wrap" }}>{entry.notes}</p>
          </section>
        )}

        {shareClips.length > 0 && (
          <button className="c2-btn c2-ins__primary" style={{ marginTop: 20 }} onClick={() => setSharingVideo(true)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3z" />
            </svg> Share video
          </button>
        )}
        <button className={`c2-btn ${shareClips.length ? "c2-ins__secondary" : "c2-ins__primary"}`} style={{ marginTop: shareClips.length ? 10 : 20 }} onClick={() => setSharing(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8" /><polyline points="16 6 12 2 8 6" /><line x1="12" y1="2" x2="12" y2="15" />
          </svg> {shareClips.length ? "Share catch card" : "Share catch"}
        </button>
        {!readOnly && (onEdit || onDelete) && (
          <div className="c2-acct-group" style={{ marginTop: 12 }}>
            {onEdit && (
              <button className="c2-acct-row" onClick={onEdit}>
                <span className="c2-acct-row__icon"><EditIcon size={20} /></span><span className="c2-acct-row__label">Edit catch</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
            {onDelete && (
              <button className="c2-acct-row" onClick={() => setAskDelete(true)}>
                <span className="c2-acct-row__icon" style={{ color: "#F87171" }}><TrashIcon size={20} /></span>
                <span className="c2-acct-row__label is-danger">Delete catch</span><Chevron size={18} color="var(--muted)" />
              </button>
            )}
          </div>
        )}
      </div>

      {askDelete && (
        <div className="c2-cdx__dialogback" role="alertdialog" aria-label="Delete this catch?">
          <div className="c2-cdx__dialog">
            <h2>Delete this catch?</h2>
            <p>The {[weight ? lbOz(weight) : null, getSpeciesLabel(entry.species).toLowerCase()].filter(Boolean).join(" ")} from {dayShort} at {time} will be removed from your log and Insights.</p>
            <p className="c2-cdx__dialognote">This cannot be undone.</p>
            <button className="c2-btn c2-cdx__danger" onClick={() => { setAskDelete(false); onDelete?.(); }}>Delete catch</button>
            <button className="c2-btn c2-ins__primary" autoFocus onClick={() => setAskDelete(false)}>Cancel</button>
          </div>
        </div>
      )}

      {lureOpen && <Overlay><LureSheet lureId={lureId} onClose={() => setLureOpen(false)} backLabel="Catch" /></Overlay>}
      {adding && (
        <AddMediaSheet media={media} clientId={entry.clientId} context={mediaContext} photoTime={entry.caughtAt}
          start={adding === "menu" ? undefined : adding} onClose={() => setAdding(null)} />
      )}
      {managing && (
        <ManageMedia media={media} clientId={entry.clientId} context={mediaContext} photoTime={entry.caughtAt}
          onEditCatch={canEdit ? onEdit : undefined} onClose={() => setManaging(false)} />
      )}
      {sharingVideo && shareClips.length > 0 && (
        <ShareVideo clips={shareClips} facts={shareFacts} onClose={() => setSharingVideo(false)} />
      )}
      {sharing && (
        <ShareCatch onClose={() => setSharing(false)} facts={cardFacts} photos={cardPhotos.list} start={cardPhotos.at} lure={cardLure} />
      )}
    </div>
  );
}

// =============================================================================
// SUB-COMPONENT: CatchFormView (Updated with Weather Fields)
// =============================================================================
export type CatchFormViewProps = {
  entry: CatchEntry | null;
  isEditing: boolean;
  activeLake: ActiveLake;
  onSave: (data: Partial<CatchEntry>) => Promise<CatchEntry | null> | void;
  onCancel: () => void;
  initialSource?: "camera" | "library" | "manual";
  initialCoords?: { lat: number; lng: number };
  initialDateTime?: Date;
  galleryOnly?: boolean;
};
export function CatchFormView({
  entry,
  isEditing,
  activeLake,
  onSave,
  onCancel,
  initialSource = "manual",
  initialCoords,
  initialDateTime,
  galleryOnly = false,
}: CatchFormViewProps) {
  const { getToken } = usePlatformAuth();
  const nativeAuth = useNativeAuth();
  const { isActive: isPro } = useMemberStatus();
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const [isResolving, setIsResolving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isAutoResolving, setIsAutoResolving] = useState(false);

  // Upgrade modal state for lake not found
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [pendingLakeQuery, setPendingLakeQuery] = useState("");

  // Weather Fetching State
  const [isFetchingWeather, setIsFetchingWeather] = useState(false);

  const [lakeName, setLakeName] = useState(
    entry?.lakeName ||
      (activeLake?.name === "Photo Upload" ? "" : activeLake?.name) ||
      "",
  );
  // Auto-populate lure/color/species from last catch (for new catches only)
  // Check entry?.id, not entry, because camera drafts have entry data but no id
  const lastDefaults = !entry?.id ? loadLastCatchDefaults() : null;
  // During a Fish trip with a plan, the trip's active setup (primary, or the pivot once "Use pivot"
  // is tapped) is the suggestion; the angler can still pick anything (Fish boards 15–16).
  const tripLure = !entry?.id && getSessionState().status === "active" ? planLureForForm(suggestedCatchLure()) : null;
  const [lure, setLure] = useState(entry?.lure || tripLure || lastDefaults?.lure || "");
  const [color, setColor] = useState(entry?.color || lastDefaults?.color || "");
  const [species, setSpecies] = useState<BassSpecies>(
    entry?.species || lastDefaults?.species || "largemouth",
  );
  // Use ternary to treat 0 as empty - user shouldn't have to clear "0" before entering weight
  const [weight, setWeight] = useState(entry?.weight ? entry.weight.toString() : "");
  const [length, setLength] = useState(entry?.length ? entry.length.toString() : "");
  const [notes, setNotes] = useState(entry?.notes || "");
  // Catch Highlights trimmed in this form: queued on save, deleted on cancel. A new catch
  // gets its client id now, so its clips can find it even if it saves offline.
  const formClientId = useRef(entry?.clientId || newClientId()).current;
  const [clips, setClips] = useState<EditedClip[]>([]);
  // Extra photos (free, up to five beside the catch's own photo; ChatGPT media board 09): kept in the
  // form, queued on save, deleted on cancel
  const [extraPhotos, setExtraPhotos] = useState<PickedPhoto[]>([]);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const addExtraPhotos = async () => {
    setPhotoErr(null);
    const room = 5 - extraPhotos.length;
    if (room <= 0) return;
    try {
      const { photos } = await VideoHighlight.pickPhotos({ limit: room });
      setExtraPhotos((l) => [...l, ...photos].slice(0, 5));
    } catch (e: any) {
      setPhotoErr(e?.message || "Those photos couldn't be opened.");
    }
  };
  const dropExtraPhoto = (p: PickedPhoto) => {
    void VideoHighlight.remove({ paths: [p.path] }).catch(() => {});
    setExtraPhotos((l) => l.filter((x) => x.path !== p.path));
  };
  const queueFormClips = () => {
    const saved = entry?.id && !entry.id.startsWith("offline-") ? entry.id : null;
    const target = { catchId: saved, catchClientId: entry?.clientId || (entry?.id ? null : formClientId) };
    for (const c of clips) queueClip(c, target);
    enqueuePhotos(extraPhotos, target);
    setClips([]);
    setExtraPhotos([]);
  };
  const cancelForm = () => {
    clips.forEach(discardClip);
    setClips([]);
    if (extraPhotos.length) void VideoHighlight.remove({ paths: extraPhotos.map((p) => p.path) }).catch(() => {});
    setExtraPhotos([]);
    onCancel();
  };
  const [source, setSource] = useState<"camera" | "library" | "manual">(
    // Demo entries default to "manual" in the form
    entry?.source === "demo" ? "manual" : (entry?.source || initialSource),
  );
  // The catch's own position, or null: never the lake's center or 0,0 (Dec 28 2026)
  const startPos = initialCoords ?? (entry && entry.catchLat != null && entry.catchLng != null &&
    !(entry.catchLat === 0 && entry.catchLng === 0) ? { lat: entry.catchLat, lng: entry.catchLng } : null);
  const [catchLat, setCatchLat] = useState<number | null>(startPos?.lat ?? null);
  const [catchLng, setCatchLng] = useState<number | null>(startPos?.lng ?? null);
  // Where the position came from (sent with the catch); undefined keeps a saved catch's
  const [locSource, setLocSource] = useState<LocationSource | undefined>(
    initialCoords ? (initialSource === "library" ? "photo" : "gps")
      : startPos ? entry?.locationSource ?? (entry?.id ? undefined : "gps") : "none",
  );
  const hasPosition = catchLat != null && catchLng != null;

  // Weather Fields
  const [temp, setTemp] = useState(entry?.temp?.toString() || "");
  const [windSpeed, setWindSpeed] = useState(
    entry?.windSpeed?.toString() || "",
  );
  const [pressure, setPressure] = useState(entry?.pressure?.toString() || "");
  const [sky, setSky] = useState(entry?.skyCondition || "");
  // True once the angler types in a Conditions field: saved as 'manual' and
  // never overwritten by the server's catch-time weather.
  const [weatherEdited, setWeatherEdited] = useState(entry?.weatherSource === "manual");

  type LocationStatus = "idle" | "loading" | "success" | "error" | "exif";
  const [locationStatus, setLocationStatus] = useState<LocationStatus>(
    // A draft with no position (camera tab, GPS off) is not "located": the form asks where
    initialCoords ? "exif" : startPos ? "success" : "idle",
  );
  const [photoUrl, setPhotoUrl] = useState(entry?.photoUrl || "");
  const [photoPreview, setPhotoPreview] = useState(
    entry?.imageData || entry?.photoUrl || "",
  );
  // Pending photo base64 - stored when upload fails due to network issues
  const [pendingPhotoBase64, setPendingPhotoBase64] = useState(entry?.pendingPhotoBase64 || "");
  const [uploadFailed, setUploadFailed] = useState(false);
  const [caughtAt, setCaughtAt] = useState(
    initialDateTime?.toISOString() ||
      entry?.caughtAt ||
      new Date().toISOString(),
  );
  const [exifStatus, setExifStatus] = useState<
    "idle" | "extracting" | "found-all" | "found-time" | "none"
  >("idle");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Manual date/time pickers - shown when no EXIF data
  const [showManualDateTime, setShowManualDateTime] = useState(false);
  const [manualDate, setManualDate] = useState(() => {
    const d = initialDateTime || (entry?.caughtAt ? new Date(entry.caughtAt) : new Date());
    return localDateString(d); // YYYY-MM-DD, local (not the UTC day)
  });
  const [manualTime, setManualTime] = useState(() => {
    const d = initialDateTime || (entry?.caughtAt ? new Date(entry.caughtAt) : new Date());
    return localTimeString(d); // HH:MM
  });

  // Inline map picker for editing location
  const [showMapPicker, setShowMapPicker] = useState(false);
  const mapPickerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<mapboxgl.Map | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);

  // Prevent duplicate save submissions
  const isSavingRef = useRef(false);

  // Auto-Fetch Weather Logic
  const autoFetchWeather = async (lat: number, lng: number, time: string) => {
    setIsFetchingWeather(true);
    const data = await fetchWeatherForLocation(lat, lng, time);
    if (data) {
      if (data.temp) setTemp(Math.round(data.temp).toString());
      if (data.windSpeed) setWindSpeed(Math.round(data.windSpeed).toString());
      if (data.pressure) setPressure(Math.round(data.pressure).toString());
      if (data.skyCondition) setSky(data.skyCondition);
    }
    setIsFetchingWeather(false);
  };

  useEffect(() => {
    // If opening new form with coordinates (Live or EXIF), try fetching weather
    if (
      !isEditing &&
      (initialCoords || (catchLat && catchLng && source === "camera"))
    ) {
      autoFetchWeather(catchLat!, catchLng!, caughtAt);
    }
  }, [initialCoords]); // Only run once on mount if coords exist

  // Restore form draft if returning from LakeBuilder
  useEffect(() => {
    const navState = routeLocation.state as any;
    console.log("[CatchForm] useEffect navState:", navState);
    if (navState?.fromLakeBuilder && !isEditing) {
      console.log("[CatchForm] Returning from LakeBuilder, loading draft...");

      // First try sync (memory) draft
      let draft = loadCatchFormDraft();
      console.log("[CatchForm] Sync draft loaded:", draft ? "yes" : "no");

      if (draft) {
        restoreDraft(draft);
      } else {
        // Try async (Capacitor Preferences) draft
        loadCatchFormDraftAsync().then((asyncDraft) => {
          console.log("[CatchForm] Async draft loaded:", asyncDraft ? "yes" : "no");
          if (asyncDraft) {
            restoreDraft(asyncDraft);
          }
        });
      }

      // Set location from LakeBuilder return data (always do this)
      if (navState.catchLat && navState.catchLng) {
        setCatchLat(navState.catchLat);
        setCatchLng(navState.catchLng);
        setLocationStatus("success");
        setLocSource("manual");
      }
      if (navState.lakeName) {
        setLakeName(navState.lakeName);
      }
    }

    function restoreDraft(draft: any) {
      console.log("[CatchForm] Restoring fields:", {
        hasPhotoUrl: !!draft.photoUrl,
        hasPhotoPreview: !!draft.photoPreview,
      });
      if (draft.lure) setLure(draft.lure);
      if (draft.color) setColor(draft.color);
      if (draft.species) setSpecies(draft.species as any);
      if (draft.weight) setWeight(draft.weight);
      if (draft.length) setLength(draft.length);
      if (draft.notes) setNotes(draft.notes);
      if (draft.photoUrl) setPhotoUrl(draft.photoUrl);
      // Use photoPreview if available, otherwise fall back to photoUrl for display
      if (draft.photoPreview) {
        setPhotoPreview(draft.photoPreview);
      } else if (draft.photoUrl) {
        setPhotoPreview(draft.photoUrl);
      }
      if (draft.caughtAt) setCaughtAt(draft.caughtAt);
      if (draft.source) setSource(draft.source as any);
      if (draft.temp) setTemp(draft.temp);
      if (draft.windSpeed) setWindSpeed(draft.windSpeed);
      if (draft.pressure) setPressure(draft.pressure);
      if (draft.sky) setSky(draft.sky);
      if (draft.manualDate) setManualDate(draft.manualDate);
      if (draft.manualTime) setManualTime(draft.manualTime);
      // If we have manual date/time, show the pickers and set exif status
      if (draft.manualDate && draft.manualTime) {
        setShowManualDateTime(true);
        setExifStatus("none");
      }
      // Clear the draft
      clearCatchFormDraft();
    }
  }, [routeLocation.state, isEditing]);

  const checkLakeMatch = async (lat: number, lng: number) => {
    try {
      setIsAutoResolving(true);
      let resolution;

      if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
        // Use mobile endpoint
        resolution = await resolveLakeMobile(lat, lng, nativeAuth.userEmail, nativeAuth.userId);
      } else {
        // Use web endpoint with JWT
        const token = await getToken();
        if (!token) return;
        resolution = await resolveLake(lat, lng, token);
      }

      if (resolution.resolved && resolution.lake_name) {
        setLakeName(resolution.lake_name);
      }
    } catch (err) {
      console.error("Failed to auto-resolve lake:", err);
    } finally {
      setIsAutoResolving(false);
    }
  };

  const handleGetLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus("error");
      return;
    }
    setLocationStatus("loading");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCatchLat(position.coords.latitude);
        setCatchLng(position.coords.longitude);
        setLocationStatus("success");
        setLocSource("gps");
        setSource("camera");
        checkLakeMatch(position.coords.latitude, position.coords.longitude);
        // Fetch current weather
        autoFetchWeather(
          position.coords.latitude,
          position.coords.longitude,
          new Date().toISOString(),
        );
      },
      () => setLocationStatus("error"),
      { enableHighAccuracy: true },
    );
  };

  // Initialize map picker when shown
  useEffect(() => {
    if (!showMapPicker || !mapPickerRef.current || !MAPBOX_TOKEN) return;

    // Clean up existing map
    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    // Set token
    mapboxgl.accessToken = MAPBOX_TOKEN;

    // Center on the catch, else the lake on screen, else the US
    const realLake = activeLake && activeLake.id !== "upload-session" && (activeLake.lat !== 0 || activeLake.lng !== 0);
    const centerLat = catchLat ?? (realLake ? activeLake!.lat : 32.5);
    const centerLng = catchLng ?? (realLake ? activeLake!.lng : -96.8);

    // Use saved map style or default to dark
    const savedStyle = localStorage.getItem("bc_mapbox_style") || "mapbox://styles/kaiwenphoenix/cmlssh825005w01s6awzzdncn";

    const map = new mapboxgl.Map({
      container: mapPickerRef.current,
      style: savedStyle,
      center: [centerLng, centerLat],
      zoom: catchLat != null || realLake ? 14 : 5,
    });

    mapInstanceRef.current = map;

    // Add draggable marker
    const marker = new mapboxgl.Marker({
      draggable: true,
      color: "#4A90E2",
    })
      .setLngLat([centerLng, centerLat])
      .addTo(map);

    markerRef.current = marker;

    // Update coords when marker is dragged
    marker.on("dragend", () => {
      const lngLat = marker.getLngLat();
      setCatchLat(lngLat.lat);
      setCatchLng(lngLat.lng);
    });

    // Allow clicking on map to move marker
    map.on("click", (e) => {
      marker.setLngLat(e.lngLat);
      setCatchLat(e.lngLat.lat);
      setCatchLng(e.lngLat.lng);
    });

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [showMapPicker]);

  // Handle confirming the pin drop location
  const handleConfirmLocation = () => {
    // The pin's position (also when the angler confirms without moving it)
    const at = markerRef.current?.getLngLat();
    const lat = at?.lat ?? catchLat, lng = at?.lng ?? catchLng;
    setShowMapPicker(false);
    if (lat == null || lng == null) return;
    setCatchLat(lat);
    setCatchLng(lng);
    setLocationStatus("success");
    setLocSource("manual");
    // Check for lake match at new coordinates
    checkLakeMatch(lat, lng);
    // Fetch weather for the new location
    autoFetchWeather(lat, lng, caughtAt);
  };

  /** Save this catch without a position. */
  const clearLocation = () => {
    setCatchLat(null);
    setCatchLng(null);
    setLocationStatus("idle");
    setLocSource("none");
  };

  // Fields a photo can auto-fill. Snapshot them before applying a photo so that
  // removing the photo restores exactly what was there before.
  const prePhotoSnapshot = useRef<{
    lakeName: string;
    catchLat: number | null;
    catchLng: number | null;
    locSource: LocationSource | undefined;
    locationStatus: LocationStatus;
    caughtAt: string;
    temp: string;
    windSpeed: string;
    pressure: string;
    sky: string;
    source: "camera" | "library" | "manual";
    showManualDateTime: boolean;
  } | null>(null);

  const snapshotBeforePhoto = () => {
    // Keep the original snapshot if a photo is replaced without being removed first
    if (prePhotoSnapshot.current) return;
    prePhotoSnapshot.current = {
      lakeName, catchLat, catchLng, locSource, locationStatus, caughtAt,
      temp, windSpeed, pressure, sky, source, showManualDateTime,
    };
  };

  const restoreBeforePhoto = () => {
    const snap = prePhotoSnapshot.current;
    prePhotoSnapshot.current = null;
    if (!snap) return;
    setLakeName(snap.lakeName);
    setCatchLat(snap.catchLat);
    setCatchLng(snap.catchLng);
    setLocSource(snap.locSource);
    setLocationStatus(snap.locationStatus);
    setCaughtAt(snap.caughtAt);
    setTemp(snap.temp);
    setWindSpeed(snap.windSpeed);
    setPressure(snap.pressure);
    setSky(snap.sky);
    setSource(snap.source);
    setShowManualDateTime(snap.showManualDateTime);
  };

  // A video carries its own time and place (Kevin, Dec 30: video catches had no weather or location).
  // Used only where the catch doesn't have them yet from a photo; never overrides the photo's or the
  // angler's own entry. With both, that hour's weather is fetched, as for a photo.
  const applyVideoMeta = (clip: { source?: { capturedAt?: string; latitude?: number; longitude?: number } }) => {
    const v = clip.source;
    if (!v) return;
    const hasPhotoTime = exifStatus === "found-all" || exifStatus === "found-time" || (!!entry && !showManualDateTime);
    const hasPlace = catchLat != null && catchLng != null;
    const lat = !hasPlace && v.latitude != null && v.longitude != null ? v.latitude : null;
    const lng = lat != null ? v.longitude! : null;
    const at = !hasPhotoTime && v.capturedAt ? v.capturedAt : null;
    if (lat != null && lng != null) {
      setCatchLat(lat);
      setCatchLng(lng);
      setLocationStatus("exif");
      setLocSource("photo");
      checkLakeMatch(lat, lng);
    }
    if (at) {
      setCaughtAt(new Date(at).toISOString());
      setShowManualDateTime(false);
    }
    if (lat != null || at) setExifStatus(lat != null || hasPlace ? "found-all" : "found-time");
    const wLat = lat ?? catchLat, wLng = lng ?? catchLng, wAt = at ?? (hasPhotoTime ? caughtAt : null);
    if ((lat != null || at) && wLat != null && wLng != null && wAt) autoFetchWeather(wLat, wLng, new Date(wAt).toISOString());
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    snapshotBeforePhoto();
    setExifStatus("extracting");
    setSource((entry?.source as any) || initialSource);
    try {
      const exif = await extractExifData(file);
      let foundLoc = false;
      let foundTime = false;
      if (exif.latitude && exif.longitude) {
        setCatchLat(exif.latitude);
        setCatchLng(exif.longitude);
        setLocationStatus("exif");
        setLocSource("photo");
        foundLoc = true;
        checkLakeMatch(exif.latitude, exif.longitude);
      }
      if (exif.dateTime) {
        setCaughtAt(exif.dateTime.toISOString());
        foundTime = true;
      }
      if (foundLoc && foundTime) {
        setExifStatus("found-all");
        setShowManualDateTime(false);
        // Fetch historical weather for this specific time/location
        autoFetchWeather(
          exif.latitude!,
          exif.longitude!,
          exif.dateTime!.toISOString(),
        );
      } else if (foundLoc) {
        setExifStatus("found-all");
        setShowManualDateTime(true); // Show time picker - has location but no time
      } else if (foundTime) {
        setExifStatus("found-time");
        setShowManualDateTime(false); // Has time, just needs location
      } else {
        setExifStatus("none");
        setShowManualDateTime(true); // Show date/time pickers - no EXIF data
        // Reset to current date/time
        const now = new Date();
        setManualDate(localDateString(now));
        setManualTime(now.toTimeString().slice(0, 5));
        setCaughtAt(now.toISOString());
      }
    } catch (err) {
      console.warn("EXIF extraction failed:", err);
      setExifStatus("none");
    }
    // ... (Keep existing compression/upload logic)
    let fileToUpload = file;
    try {
      fileToUpload = await compressImage(file);
      const reader = new FileReader();
      reader.onload = () => setPhotoPreview(reader.result as string);
      reader.readAsDataURL(fileToUpload);
    } catch (err) {
      const reader = new FileReader();
      reader.onload = () => setPhotoPreview(reader.result as string);
      reader.readAsDataURL(file);
    }
    try {
      setIsUploading(true);

      let upload_url: string;
      let public_url: string;

      // Use mobile endpoint on native platforms
      if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
        const result = await getPresignedUrlMobile(
          fileToUpload.name,
          fileToUpload.type,
          nativeAuth.userEmail,
          nativeAuth.userId,
        );
        upload_url = result.upload_url;
        public_url = result.public_url;
      } else {
        const token = await getToken();
        if (!token) throw new Error("No token available");
        const result = await getPresignedUrl(
          fileToUpload.name,
          fileToUpload.type,
          token,
        );
        upload_url = result.upload_url;
        public_url = result.public_url;
      }

      await uploadFileToR2(upload_url, fileToUpload);
      setPhotoUrl(public_url);
      setIsUploading(false);
    } catch (err) {
      console.error("Upload failed:", err);
      // Save photo locally for later upload when back online
      if (photoPreview) {
        console.log("[Upload] Saving photo locally for offline sync");
        setPendingPhotoBase64(photoPreview);
        setUploadFailed(true);
      }
      setIsUploading(false);
    }
  };

  /**
   * Handle native camera/library photo capture (iOS/Android)
   * Uses Capacitor Camera plugin for native experience
   * When galleryOnly is true, skips camera option and goes straight to photo library
   */
  const handleNativePhoto = async (mode?: "camera" | "library") => {
    try {
      // If galleryOnly, force library selection; otherwise the button's choice, else the prompt
      const result = await capturePhoto(galleryOnly ? 'library' : mode);
      if (!result) return; // User cancelled
      snapshotBeforePhoto();

      const { file, source: photoSource } = result;
      setExifStatus("extracting");
      setSource(photoSource);

      // CAMERA vs LIBRARY have different location strategies:
      // - CAMERA: Device GPS is PRIMARY (you're at the catch location right now)
      // - LIBRARY: EXIF GPS is PRIMARY (photo was taken at a different time/place)

      if (photoSource === 'camera') {
        // CAMERA SOURCE: Get device GPS immediately (primary), use EXIF only for time
        console.log('[CatchForm] Camera source - using device GPS as primary');
        const now = new Date();
        setCaughtAt(now.toISOString());

        // Get device GPS first (primary location source for camera)
        if (navigator.geolocation) {
          setLocationStatus("loading");
          navigator.geolocation.getCurrentPosition(
            (position) => {
              console.log('[CatchForm] Device GPS success:', position.coords.latitude, position.coords.longitude);
              setCatchLat(position.coords.latitude);
              setCatchLng(position.coords.longitude);
              setLocationStatus("success");
              setLocSource("gps");
              checkLakeMatch(position.coords.latitude, position.coords.longitude);
              autoFetchWeather(position.coords.latitude, position.coords.longitude, now.toISOString());
              setExifStatus("found-all"); // We have location from device
            },
            (err) => {
              console.warn('[CatchForm] Device GPS failed:', err);
              setLocationStatus("error");
              setExifStatus("none");
              // Fallback: try EXIF location
              extractExifData(file).then(exif => {
                if (exif.latitude && exif.longitude) {
                  console.log('[CatchForm] EXIF fallback success:', exif.latitude, exif.longitude);
                  setCatchLat(exif.latitude);
                  setCatchLng(exif.longitude);
                  setLocationStatus("exif");
        setLocSource("photo");
                  checkLakeMatch(exif.latitude, exif.longitude);
                } else {
                  console.warn('[CatchForm] EXIF fallback has no GPS - the catch saves without a position');
                }
              }).catch((exifErr) => {
                console.warn('[CatchForm] EXIF extraction failed:', exifErr);
              });
            },
            { enableHighAccuracy: true, timeout: 15000 }
          );
        }
      } else {
        // LIBRARY SOURCE: Use EXIF data (primary), no device GPS fallback
        try {
          // iOS PhotoPicker reads location/time natively from the original photo;
          // fall back to parsing the file (Android, or if native found nothing).
          const nativeExif = result.exif;
          const exif =
            nativeExif && (nativeExif.latitude !== null || nativeExif.dateTime !== null)
              ? nativeExif
              : await extractExifData(file);
          let foundLoc = false;
          let foundTime = false;

          if (exif.latitude && exif.longitude) {
            setCatchLat(exif.latitude);
            setCatchLng(exif.longitude);
            setLocationStatus("exif");
        setLocSource("photo");
            foundLoc = true;
            checkLakeMatch(exif.latitude, exif.longitude);
          }

          if (exif.dateTime) {
            setCaughtAt(exif.dateTime.toISOString());
            foundTime = true;
          }

          if (foundLoc && foundTime) {
            setExifStatus("found-all");
            autoFetchWeather(exif.latitude!, exif.longitude!, exif.dateTime!.toISOString());
          } else if (foundLoc) {
            setExifStatus("found-all");
          } else if (foundTime) {
            setExifStatus("found-time");
            // No GPS in EXIF for library photo - user should pick location on map
            // Don't use device GPS - that's where they are NOW, not where photo was taken
          } else {
            // No EXIF data - show manual date/time pickers
            setExifStatus("none");
            setShowManualDateTime(true);
            const now = new Date();
            setManualDate(localDateString(now));
            setManualTime(now.toTimeString().slice(0, 5));
            setCaughtAt(now.toISOString());
          }
        } catch (err) {
          console.warn("EXIF extraction failed:", err);
          setExifStatus("none");
          setShowManualDateTime(true);
          const now = new Date();
          setManualDate(localDateString(now));
          setManualTime(now.toTimeString().slice(0, 5));
          setCaughtAt(now.toISOString());
        }
      }

      // Small delay to let UI render before starting heavy compression
      await new Promise(resolve => setTimeout(resolve, 50));

      // Compress and convert to base64 (need base64 for offline fallback)
      let fileToUpload = file;
      let base64Data = "";

      // Helper to read file as base64
      const readAsBase64 = (f: File): Promise<string> => {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(f);
        });
      };

      try {
        fileToUpload = await compressImage(file);
        base64Data = await readAsBase64(fileToUpload);
        setPhotoPreview(base64Data);
      } catch (err) {
        base64Data = await readAsBase64(file);
        setPhotoPreview(base64Data);
      }

      // Upload to R2
      try {
        setIsUploading(true);

        let upload_url: string;
        let public_url: string;

        // Use mobile endpoint on native platforms
        if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
          const result = await getPresignedUrlMobile(
            fileToUpload.name,
            fileToUpload.type,
            nativeAuth.userEmail,
            nativeAuth.userId,
          );
          upload_url = result.upload_url;
          public_url = result.public_url;
        } else {
          const token = await getToken();
          if (!token) throw new Error("No token available");
          const result = await getPresignedUrl(
            fileToUpload.name,
            fileToUpload.type,
            token,
          );
          upload_url = result.upload_url;
          public_url = result.public_url;
        }

        console.log("[Upload] Starting R2 upload, size:", (fileToUpload.size / 1024).toFixed(1), "KB");
        await uploadFileToR2(upload_url, fileToUpload);
        console.log("[Upload] R2 upload success, public_url:", public_url);
        setPhotoUrl(public_url);
      } catch (err: any) {
        console.error("[Upload] Failed:", err?.message || err?.toString?.() || JSON.stringify(err));
        console.error("[Upload] Error details:", {
          name: err?.name,
          message: err?.message,
          status: err?.status,
          stack: err?.stack?.slice(0, 200),
        });
        // Save photo locally for later upload when back online
        // Use base64Data directly (not state) to avoid race condition
        if (base64Data) {
          console.log("[Upload] Saving photo locally for offline sync");
          setPendingPhotoBase64(base64Data);
          setUploadFailed(true);
        }
      } finally {
        setIsUploading(false);
      }
    } catch (err) {
      console.error("Native photo capture error:", err);
    }
  };

  /**
   * Handle photo button click - use native on iOS/Android, web file input on browser
   */
  const handlePhotoButtonClick = (e: React.MouseEvent, mode?: "camera" | "library") => {
    e.stopPropagation();
    e.preventDefault();

    if (isNativePlatform()) {
      // Use native camera/library picker
      void handleNativePhoto(mode);
    } else {
      // Fall back to web file input (camera capture when asked)
      if (mode) setSource(mode);
      setTimeout(() => fileInputRef.current?.click(), 0);
    }
  };

  const handleSubmit = async () => {
    // Prevent duplicate submissions
    if (isSavingRef.current) {
      console.log('[CatchForm] Save already in progress, ignoring click');
      return;
    }
    if (!lure || !activeLake) return;

    // DEBUG: Log coordinate state at save time
    console.log('[CatchForm] SAVE STARTED - Coordinate state:', {
      catchLat,
      catchLng,
      activeLakeLat: activeLake.lat,
      activeLakeLng: activeLake.lng,
      hasPosition,
      locationStatus,
      source,
    });

    isSavingRef.current = true;
    setIsResolving(true);
    try {
      const token = await getToken();
      let lakeId = activeLake.id;
      let lakeType = "unresolved";
      let finalLakeName = lakeName || activeLake.name;
      if (catchLat != null && catchLng != null) {
        try {
          let resolution;
          console.log('[CatchLog] Lake resolve check:', {
            isNative: isNativePlatform(),
            hasEmail: !!nativeAuth.userEmail,
            hasUserId: !!nativeAuth.userId,
            hasToken: !!token,
            coords: { catchLat, catchLng }
          });
          if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
            // Use mobile endpoint for native platforms
            console.log('[CatchLog] Using mobile lake resolution');
            resolution = await resolveLakeMobile(catchLat, catchLng, nativeAuth.userEmail, nativeAuth.userId);
            console.log('[CatchLog] Mobile resolution result:', resolution);
          } else if (token) {
            // Use standard endpoint for web
            resolution = await resolveLake(catchLat, catchLng, token);
          }
          if (resolution?.resolved) {
            lakeType = resolution.lake_type;
            lakeId = resolution.lake_id || undefined;
            finalLakeName = resolution.lake_name || activeLake.name;
          } else {
            if (lakeName.trim()) finalLakeName = lakeName;
            else finalLakeName = "Unknown Water";
          }
        } catch (err) {
          console.warn("Lake resolution failed", err);
        }
      }
      const data: Partial<CatchEntry> = {
        lakeName: finalLakeName,
        lakeLat: activeLake.id === "upload-session" ? null : activeLake.lat,
        lakeLng: activeLake.id === "upload-session" ? null : activeLake.lng,
        // The catch's own position or none (never the lake's center)
        catchLat,
        catchLng,
        locationSource: hasPosition ? locSource : "none",
        lure,
        color: color || undefined,
        species,
        weight: weight ? parseFloat(weight) : undefined,
        length: length ? parseFloat(length) : undefined,
        notes: notes || undefined,
        photoUrl: photoUrl || undefined,
        imageData: photoPreview || undefined,
        pendingPhotoBase64: pendingPhotoBase64 || undefined, // Photo waiting to upload when online
        caughtAt,
        source,
        lakeId: lakeId,
        lakeType: lakeType as any,
        // Save Weather
        temp: temp ? parseFloat(temp) : undefined,
        windSpeed: windSpeed ? parseFloat(windSpeed) : undefined,
        pressure: pressure ? parseFloat(pressure) : undefined,
        skyCondition: sky || undefined,
        weatherSource: weatherEdited ? "manual" : undefined,
        ...(entry?.id ? {} : { clientId: formClientId }),
      };
      // DEBUG: Log exact coordinates being saved
      console.log('[CatchForm] SAVING with coordinates:', {
        catchLat: data.catchLat,
        catchLng: data.catchLng,
        lakeLat: data.lakeLat,
        lakeLng: data.lakeLng,
        isCentroid: data.catchLat === activeLake.lat && data.catchLng === activeLake.lng,
      });

      // Save last used lure/color/species for next catch auto-population
      if (lure || color || species) {
        saveLastCatchDefaults(lure, color, species);
      }
      // Await the actual save - this is the key fix!
      const result = await onSave(data);
      if (!result && !entry?.id) { setNotSaved(saveProblem); return; }
      queueFormClips();
      console.log('[CatchForm] Save completed:', result ? 'success' : 'offline');
    } catch (e) {
      console.error('[CatchForm] Save error, using fallback:', e);
      // Fallback
      const fallbackData: Partial<CatchEntry> = {
        lakeName: lakeName || activeLake.name || "Unknown Water",
        lakeLat: activeLake.id === "upload-session" ? null : activeLake.lat,
        lakeLng: activeLake.id === "upload-session" ? null : activeLake.lng,
        // The catch's own position or none (never the lake's center)
        catchLat,
        catchLng,
        locationSource: hasPosition ? locSource : "none",
        lure,
        color: color || undefined,
        species,
        weight: weight ? parseFloat(weight) : undefined,
        length: length ? parseFloat(length) : undefined,
        notes: notes || undefined,
        photoUrl: photoUrl || undefined,
        imageData: photoPreview || undefined,
        pendingPhotoBase64: pendingPhotoBase64 || undefined, // Photo waiting to upload when online
        caughtAt,
        source,
        lakeId: activeLake.id,
        lakeType: "unresolved",
        ...(entry?.id ? {} : { clientId: formClientId }),
      };
      // Save last used lure/color/species for next catch auto-population
      if (lure || color || species) {
        saveLastCatchDefaults(lure, color, species);
      }
      const result = await onSave(fallbackData);
      if (!result && !entry?.id) { setNotSaved(saveProblem); return; }
      queueFormClips();
    } finally {
      // Always reset saving state
      isSavingRef.current = false;
      setIsResolving(false);
    }
  };

  const [notSaved, setNotSaved] = useState<null | "full" | "other">(null);
  const [askDiscard, setAskDiscard] = useState(false);
  const canSubmit = lure && activeLake && !isResolving && !isUploading;
  const [showMore, setShowMore] = useState(false);
  const [detailsPage, setDetailsPage] = useState(false);
  const [choosingLure, setChoosingLure] = useState(false);
  const [choosingSpecies, setChoosingSpecies] = useState(false);
  const d2 = (iso: string) => { const x = new Date(iso); return `${x.toLocaleDateString("en-US", { month: "short", day: "numeric" })} · ${formatCatchTime(iso)}`; };
  const canAddClipsHere = canAddClips();
  const addClip = (c: EditedClip) => { setClips((l) => [...l, c]); applyVideoMeta(c); };
  // Filmed from the Camera tab: open the trimmer straight away (lib/capture pendingVideo)
  const [filmed, setFilmed] = useState<PickedVideo | null>(() => (!entry?.id && canAddClipsHere ? (entry as any)?.pendingVideo ?? null : null));
  const clipContext = () => catchLine({ species: getSpeciesLabel(species), weight: weight ? parseFloat(weight) : null, lure: lure ? formatLureName(lure) : null, date: localDateString(new Date(caughtAt)) });

  // ---- Log a catch (Dec 31 2026, ChatGPT catch boards 01–04 and 12): photo card, then lure · weight ·
  // species, then More details (colour, length, time, location and conditions, notes, video).
  const remembered = loadLastCatchDefaults();
  const lureKey = (lure || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
  const timeFromPhoto = exifStatus === "found-all" || exifStatus === "found-time";
  const placeLabel = !hasPosition ? "Not set" : locSource === "photo" ? "From photo" : locSource === "manual" ? "Set on map" : "GPS";
  const condSummary = temp || windSpeed || pressure || sky ? (weatherEdited ? "Entered by you" : "At catch time") : isFetchingWeather ? "Fetching…" : "Not set";
  const fieldRow = (label: string, value: React.ReactNode, onClick?: () => void, icon?: React.ReactNode) => (
    <button type="button" className="c2-acct-row" onClick={onClick} disabled={!onClick}>
      {icon && <span className="c2-acct-row__icon">{icon}</span>}
      <span className="c2-acct-row__label">{label}</span>
      <span className="c2-acct-row__value">{value}</span>
      {onClick && <Chevron size={18} color="var(--muted)" />}
    </button>
  );

  if (detailsPage) {
    return (
      <div className="c2 c2-cform">
        <header className="c2-lib__head">
          <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <button type="button" className="c2-detail__back" onClick={() => setDetailsPage(false)}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Back</button>
          <div className="c2-lib__kicker">Log a catch</div>
          <h1 className="c2-lib__title">Catch details</h1>
        </header>
        <div className="c2-row-between" style={{ alignItems: "baseline", marginTop: 14 }}>
          <h2 className="c2-detail__h2" style={{ margin: 0 }}>Location</h2>
          {!showMapPicker && <button type="button" className="c2-cdx__link" onClick={() => setShowMapPicker(true)}>Set on map</button>}
        </div>
        {showMapPicker ? (
          <div className="c2-cform__mappick">
            <div ref={mapPickerRef} style={{ width: "100%", height: 240, borderRadius: 16, overflow: "hidden" }} />
            <p className="c2-cdx__note">Tap the map or drag the pin to set where you caught it.</p>
            <div className="c2-row-between" style={{ gap: 10, marginTop: 10 }}>
              <button type="button" className="c2-btn c2-ins__secondary" style={{ margin: 0 }} onClick={() => setShowMapPicker(false)}>Cancel</button>
              <button type="button" className="c2-btn c2-ins__primary" style={{ margin: 0 }} onClick={handleConfirmLocation}>Use this spot</button>
            </div>
          </div>
        ) : hasPosition && MAPBOX_TOKEN ? (
          <img className="c2-cdx__map" style={{ marginTop: 10 }} alt=""
            src={`https://api.mapbox.com/styles/v1/kaiwenphoenix/cmlssh825005w01s6awzzdncn/static/pin-s+39bfff(${catchLng},${catchLat})/${catchLng},${catchLat},14,0/700x300@2x?access_token=${MAPBOX_TOKEN}&attribution=false&logo=false`} />
        ) : (
          <p className="c2-cdx__note">{locationStatus === "loading" ? "Getting location…" : "No location yet. The catch saves without one and won't appear on maps."}</p>
        )}
        <div className="c2-cform__lakefield">
          {(!activeLake || activeLake.id === "upload-session") && locationStatus !== "success" && (exifStatus === "none" || locationStatus === "idle") ? (
            <LocationSearch initialValue={lakeName} placeholder={isAutoResolving ? "Checking location…" : "Search for a lake…"} lakesOnly={true}
              onSelect={(location) => {
                saveCatchFormDraft({ lakeName: location.name, lure, color, species, weight, length, notes, photoUrl, photoPreview, caughtAt, source, temp, windSpeed, pressure, sky, manualDate, manualTime });
                if (isNativePlatform()) Keyboard.hide().catch(() => {});
                setTimeout(() => navigate("/lake-builder", { state: { mode: "catch_upload", knownLake: true, suggestedName: location.name, lat: location.latitude, lng: location.longitude, returnTo: "/insights" } }), 100);
              }}
              onNotFound={(query) => { setPendingLakeQuery(query); setShowUpgradeModal(true); }} />
          ) : (
            <label className="c2-acct-group c2-acct-row c2-cform__lakeinput">
              <span className="c2-acct-row__icon"><LocationIcon size={20} /></span>
              <input value={lakeName} onChange={(e) => setLakeName(e.target.value)} placeholder={isAutoResolving ? "Checking location…" : "Name this water"} aria-label="Location name" />
              <span className="c2-acct-row__value">{placeLabel}</span>
            </label>
          )}
          {hasPosition && <button type="button" className="c2-cdx__link" style={{ marginTop: 8 }} onClick={clearLocation}>Remove location</button>}
        </div>
        <div className="c2-lib__eyebrow" style={{ marginTop: 22 }}>Conditions · {formatCatchTime(caughtAt)}</div>
        <div className="c2-acct-group c2-cform__conds">
          {([["Air", temp, setTemp, "°F"], ["Wind", windSpeed, setWindSpeed, "mph"], ["Pressure", pressure, setPressure, "mb"]] as const).map(([label, val, set, unit]) => (
            <label key={label} className="c2-acct-row">
              <span className="c2-acct-row__label">{label}</span>
              <input inputMode="decimal" value={val} onChange={(e) => { set(e.target.value); setWeatherEdited(true); }} placeholder={isFetchingWeather ? "…" : "—"} aria-label={`${label} (${unit})`} />
              <span className="c2-acct-row__value">{unit}</span>
            </label>
          ))}
          <label className="c2-acct-row">
            <span className="c2-acct-row__label">Sky</span>
            <input value={sky} onChange={(e) => { setSky(e.target.value); setWeatherEdited(true); }} placeholder={isFetchingWeather ? "…" : "e.g. Partly cloudy"} aria-label="Sky" />
          </label>
        </div>
        <p className="c2-cdx__note">{weatherEdited ? "Edited readings are saved as entered by you."
          : temp || windSpeed || pressure || sky ? `Weather recorded for ${formatCatchTime(caughtAt)}. Edited readings are marked as entered by you.`
          : isFetchingWeather ? "Fetching the weather for the catch's time…"
          : "Weather fills in from the catch's time and place once both are known. You can also type it."}</p>
        <button type="button" className="c2-btn c2-ins__primary" style={{ marginTop: 18 }} onClick={() => setDetailsPage(false)}>Done</button>
      </div>
    );
  }

  return (
    <div className="c2 c2-cform">
      <input ref={fileInputRef} type="file" accept="image/*" {...(source === "camera" ? { capture: "environment" as any } : {})} onChange={handleImageSelect} style={{ display: "none" }} />
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <button type="button" className="c2-detail__back" onClick={() => (notSaved ? setAskDiscard(true) : cancelForm())}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />{isEditing ? "Cancel" : "Back"}</button>
        <div className="c2-lib__kicker">{activeLake && activeLake.id !== "upload-session" ? activeLake.name : lakeName || "Log a catch"}</div>
        <h1 className="c2-lib__title">{isEditing ? "Edit catch" : "Log a catch"}</h1>
      </header>

      {photoPreview ? (
        <>
          <button type="button" className="c2-cform__photo" onClick={(e) => handlePhotoButtonClick(e)} aria-label="Replace photo">
            <img src={photoPreview} alt="" />
          </button>
          <div className="c2-cform__photometa">
            <span className="c2-cform__time"><Clock size={20} color="#39BFFF" /> {d2(caughtAt)}</span>
            <span>{isUploading ? "Uploading…" : exifStatus === "extracting" ? "Reading photo…" : timeFromPhoto ? "From photo" : ""}</span>
          </div>
          {uploadFailed && pendingPhotoBase64 && <p className="c2-cdx__note">Photo saved on this phone. It uploads when you're back online.</p>}
          {canAddMedia() && (
            <div className="c2-cform__photos">
              <div className="c2-row-between">
                <span className="c2-micro">Photos · {1 + extraPhotos.length} of 6</span>
                {extraPhotos.length < 5 && <button type="button" className="c2-cdx__link" onClick={addExtraPhotos}>Add photos</button>}
              </div>
              {extraPhotos.length > 0 && (
                <div className="c2-cform__photostrip">
                  {extraPhotos.map((p) => (
                    <span key={p.path} className="c2-cform__xphoto">
                      <img src={p.webPath} alt="" />
                      <button type="button" onClick={() => dropExtraPhoto(p)} aria-label="Remove this photo">×</button>
                    </span>
                  ))}
                  {extraPhotos.length < 5 && <button type="button" className="c2-cmv__add" onClick={addExtraPhotos} aria-label="Add photos"><span aria-hidden>+</span></button>}
                </div>
              )}
              <span className="c2-caption">{extraPhotos.length ? "The first photo is the catch's own. Extras upload after you save." : "Add up to five more. They keep the catch's time and place."}</span>
              {photoErr && <span className="c2-caption" style={{ color: "var(--amber)" }}>{photoErr}</span>}
            </div>
          )}
          <button type="button" className="c2-cdx__link c2-cform__remove" onClick={() => {
            setPhotoPreview(""); setPhotoUrl(""); setPendingPhotoBase64(""); setUploadFailed(false); setExifStatus("idle"); restoreBeforePhoto();
          }}>Remove photo</button>
        </>
      ) : (
        <>
          <button type="button" className="c2-cform__drop" onClick={(e) => handlePhotoButtonClick(e)}>
            <CameraIcon size={34} />
            <strong>Add a photo</strong>
            <span>Use its time and location when available</span>
          </button>
          {(!galleryOnly || canAddClipsHere) && (
            <div className="c2-cform__srcs">
              {!galleryOnly && <button type="button" className="c2-cform__src" onClick={(e) => handlePhotoButtonClick(e, "camera")}><CameraIcon size={22} /> Camera</button>}
              <button type="button" className="c2-cform__src" onClick={(e) => handlePhotoButtonClick(e, "library")}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 17l-5-5-9 8" /></svg>
                {galleryOnly ? "Photo" : "Library"}
              </button>
              {canAddClipsHere && clips.length === 0 && <AddVideoButton className="c2-cform__src" context={clipContext()} photoTime={caughtAt} onClip={addClip} />}
            </div>
          )}
        </>
      )}

      {filmed && (
        <ClipEditor picked={filmed} context={clipContext()} photoTime={caughtAt}
          onCancel={() => { void VideoHighlight.remove({ paths: [filmed.path] }).catch(() => {}); setFilmed(null); }}
          onDone={(c) => { setFilmed(null); addClip(c); }} />
      )}

      {/* Video (Pro, iOS): on the photo step, not folded under More details (Kevin, Dec 31). A video-only
          catch takes its time, place and weather from the movie. */}
      {canAddClipsHere && (photoPreview || clips.length > 0) && (
        <div className="c2-cform__clips">
          <FormClips clips={clips} onAdd={addClip}
            onRemove={(c) => { discardClip(c); setClips((l) => l.filter((x) => x.mediaId !== c.mediaId)); }}
            onReplace={(o, n) => { discardClip(o); setClips((l) => l.map((x) => (x.mediaId === o.mediaId ? n : x))); }}
            context={clipContext()} photoTime={caughtAt} />
        </div>
      )}

      <div className="c2-acct-group c2-cform__main">
        <button type="button" className="c2-acct-row c2-cform__lurerow" onClick={() => setChoosingLure(true)}>
          {lure && LURE_CATALOG[lureKey]
            ? <span className="c2-cdx__lurethumb"><LureImage id={lureKey} finish={color || undefined} size="small" tagClassName="c2-lure-example c2-cd__thumbtag" /></span>
            : <span className="c2-acct-row__icon"><FishGlyphSmall /></span>}
          <span className="c2-acct-row__label c2-acct-row__label--stack">
            <span>{lure ? formatLureName(lure) : "Lure"}</span>
            {lure && color && <small>{formatLureName(color)}</small>}
          </span>
          {lure ? (remembered?.lure === lure && <span className="c2-cform__last">Last used</span>) : <span className="c2-acct-row__value">Choose lure</span>}
          <Chevron size={18} color="var(--muted)" />
        </button>
        <div className="c2-acct-row">
          <span className="c2-acct-row__icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M5 20V11M10 20V5M15 20v-8M20 20v-5" /></svg></span>
          <span className="c2-acct-row__label">Weight</span>
          <WeightInput value={weight} onChange={setWeight} />
        </div>
        <label className="c2-acct-row">
          <span className="c2-acct-row__icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 8h19v8h-19zM7 8v3.5M11 8v5M15 8v3.5" /></svg></span>
          <span className="c2-acct-row__label">Length</span>
          <input className="c2-cform__num" inputMode="decimal" value={length} onChange={(e) => setLength(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Nose to tail" aria-label="Length in inches, nose to tail" />
          <span className="c2-acct-row__value">in</span>
        </label>
        <button type="button" className="c2-acct-row" onClick={() => setChoosingSpecies(true)}>
          <span className="c2-acct-row__icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M3 9c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /><path d="M3 15c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /></svg></span>
          <span className="c2-acct-row__label">{species ? getSpeciesLabel(species) : "Species"}</span>
          {remembered?.species && remembered.species === species ? <span className="c2-cform__last">Last used</span> : !species && <span className="c2-acct-row__value">Choose species</span>}
          <Chevron size={18} color="var(--muted)" />
        </button>
      </div>

      <button type="button" className="c2-acct-row c2-cform__more" onClick={() => setShowMore(!showMore)} aria-expanded={showMore}>
        <span className="c2-acct-row__icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></svg></span>
        <span className="c2-acct-row__label">More details</span>
        <span className="c2-acct-row__value">Color, location, notes</span>
        <ChevronDown size={18} color="var(--muted)" style={{ transform: showMore ? "rotate(180deg)" : undefined }} />
      </button>

      {showMore && (
        <>
          <div className="c2-acct-group c2-cform__details">
            <label className="c2-acct-row">
              <span className="c2-acct-row__label">Color</span>
              <select value={color} onChange={(e) => setColor(e.target.value)} aria-label="Color">
                <option value="">None</option>
                {COLOR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <Chevron size={18} color="var(--muted)" />
            </label>
            <div className="c2-acct-row c2-cform__timerow">
              <span className="c2-acct-row__label">Catch time</span>
              <input type="date" value={manualDate || localDateString(new Date(caughtAt))} aria-label="Catch date"
                onChange={(e) => { setManualDate(e.target.value); setCaughtAt(new Date(`${e.target.value}T${manualTime || localTimeString(new Date(caughtAt))}:00`).toISOString()); }} />
              <input type="time" value={manualTime || localTimeString(new Date(caughtAt))} aria-label="Catch time"
                onChange={(e) => { setManualTime(e.target.value); setCaughtAt(new Date(`${manualDate || localDateString(new Date(caughtAt))}T${e.target.value}:00`).toISOString()); }} />
            </div>
            {fieldRow("Location", placeLabel, () => setDetailsPage(true), <LocationIcon size={20} />)}
            {fieldRow("Conditions", condSummary, () => setDetailsPage(true),
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M3 9c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /><path d="M3 15c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /></svg>)}
          </div>
          <div className="c2-lib__eyebrow">Notes</div>
          <textarea className="c2-cform__notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Structure, technique, conditions…" rows={3} />
        </>
      )}

      {!hasPosition && lure && (
        <p className="c2-cform__nopin">No location: this catch won't appear on the map.{" "}
          <button type="button" className="c2-cdx__link" onClick={() => { setShowMore(true); setDetailsPage(true); }}>Set on map</button></p>
      )}
      {notSaved && (
        <div className="c2-alert is-failed c2-cform__failed" role="alert">
          <img className="c2-alert__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
          <div className="c2-alert__main"><span className="c2-alert__ico"><AlertMark /></span>
            <span className="c2-alert__text"><strong>Couldn't save this catch</strong><span>{notSaved === "full" ? "Storage is full. Free up space, then retry." : "Your phone couldn't store it. Try again."}</span></span></div>
        </div>
      )}
      <button type="button" className="c2-btn c2-ins__primary c2-cform__save" onClick={handleSubmit} disabled={!canSubmit}>
        {isUploading ? "Uploading photo…" : isResolving ? "Checking the lake…" : isEditing ? "Save changes" : notSaved ? "Retry save" : "Save catch"}
      </button>
      <p className="c2-cform__hint">
        {notSaved ? "Keep this form open to retain your photo and details." : !lure ? "Choose a lure to save." : !activeLake ? "Choose where you caught it (More details › Location)." : photoPreview ? "Tap the photo to replace it." : "Photo and weight can be added later."}
      </p>

      {askDiscard && (
        <div className="c2-sheet-backdrop" role="alertdialog" aria-label="Discard this catch?" onClick={() => setAskDiscard(false)}>
          <div className="c2-cdx__dialog" onClick={(e) => e.stopPropagation()}>
            <h2>Discard this catch?</h2>
            <p>It isn't saved yet. Leaving now loses the photo and details.</p>
            <button type="button" className="c2-btn c2-ins__primary" onClick={() => setAskDiscard(false)}>Keep it open</button>
            <button type="button" className="c2-btn c2-cdx__danger" onClick={cancelForm}>Discard</button>
          </div>
        </div>
      )}
      {choosingLure && (
        <LureChooser current={lure || remembered?.lure || null} currentColor={color || null} onClose={() => setChoosingLure(false)}
          onPick={(id) => {
            const pool = (lureColorsGuide as { lures: Record<string, string[]> }).lures[id] || [];
            if (color && !pool.includes(color.toLowerCase())) setColor("");   // a colour this lure doesn't come in
            setLure(id); setChoosingLure(false);
          }} />
      )}
      {choosingSpecies && (
        <div className="c2-sheet-backdrop" role="dialog" aria-label="Species" onClick={() => setChoosingSpecies(false)}>
          <div className="c2-sheet c2-lib__sheet" onClick={(e) => e.stopPropagation()}>
            <div className="c2-lib__sheethandle" aria-hidden />
            <h2 className="c2-lib__sheettitle">Species</h2>
            <div className="c2-lib__chips" style={{ marginTop: 12 }}>
              {SPECIES_OPTIONS.map((o) => (
                <button key={o.value} type="button" className={`c2-lib__chip${species === o.value ? " is-on" : ""}`} onClick={() => { setSpecies(o.value); setChoosingSpecies(false); }}>{o.label}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* UPGRADE MODAL - Lake Not Found */}
      {showUpgradeModal && (
        <div
          className="modal-overlay"
          onClick={() => setShowUpgradeModal(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 320,
              padding: 32,
              textAlign: "center",
              borderRadius: 24,
              background: "rgba(15, 15, 20, 0.95)",
              backdropFilter: "blur(24px)",
              border: "1px solid rgba(255,255,255,0.08)",
              boxShadow: "0 25px 60px rgba(0,0,0,0.6)",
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
                margin: "0 auto 20px",
              }}
            >
              <LocationIcon size={30} />
            </div>
            <h3 style={{ margin: "0 0 10px", fontSize: 20, fontWeight: 700, color: "#fff" }}>
              {isPro ? "Add New Lake?" : "Pro Feature"}
            </h3>
            <p style={{ margin: "0 0 24px", opacity: 0.7, lineHeight: 1.45, fontSize: 15, color: "#fff" }}>
              {isPro
                ? `"${pendingLakeQuery}" isn't in our database. Add it from the map?`
                : "Upgrade to Pro to log catches on any water body"}
            </p>
            {isPro ? (
              <>
                <button
                  onClick={() => {
                    // Save form draft before navigating
                    saveCatchFormDraft({
                      lakeName,
                      lure,
                      color,
                      species,
                      weight,
                      length,
                      notes,
                      photoUrl,
                      photoPreview,
                      caughtAt,
                      source,
                      temp,
                      windSpeed,
                      pressure,
                      sky,
                      manualDate,
                      manualTime,
                      pendingLakeQuery,
                    });
                    setShowUpgradeModal(false);
                    // Dismiss keyboard before navigation to prevent black space
                    if (isNativePlatform()) {
                      Keyboard.hide().catch(() => {});
                    }
                    // Small delay to let keyboard dismiss complete
                    setTimeout(() => {
                      // Navigate to LakeBuilder with catch_upload mode
                      navigate("/lake-builder", {
                        state: {
                          mode: "catch_upload",
                          suggestedName: pendingLakeQuery,
                          returnTo: "/insights",
                          lat: 0, // Will be set by user pin drop
                          lng: 0,
                        },
                      });
                    }, 100);
                  }}
                  style={{
                    width: "100%",
                    padding: 14,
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
                  Add Lake from Map
                </button>
                <button
                  onClick={() => setShowUpgradeModal(false)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "rgba(255,255,255,0.4)",
                    marginTop: 16,
                    fontSize: 15,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => {
                    setShowUpgradeModal(false);
                    window.location.href = "/upgrade";
                  }}
                  style={{
                    width: "100%",
                    padding: 14,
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
                  onClick={() => setShowUpgradeModal(false)}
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
              </>
            )}
          </div>
        </div>
      )}

      <style>{` 
        .catch-form-header { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; border-bottom: 1px solid rgba(255,255,255,0.06); background: rgba(18,18,24,0.92); }
        .catch-cancel-btn { border: none; background: transparent; color: rgba(255,255,255,0.65); font-weight: 600; font-size: 0.85rem; padding: 6px 10px; border-radius: 10px; cursor: pointer; transition: all 0.2s; min-width: 60px; text-align: left; }
        .catch-cancel-btn:hover { background: rgba(255,255,255,0.06); color: #fff; }
        .catch-done-btn { border: none; background: transparent; color: #4A90E2; font-weight: 600; font-size: 0.85rem; padding: 6px 10px; border-radius: 10px; cursor: pointer; transition: all 0.2s; min-width: 60px; text-align: right; }
        .catch-done-btn:hover { background: rgba(74,144,226,0.1); }
        .catch-header-save-btn:disabled { color: rgba(74,144,226,0.4); cursor: not-allowed; }
        .catch-form-title { font-weight: 700; font-size: 0.95rem; letter-spacing: 0.2px; color: #fff; }
        .catch-form-body { padding: 14px 16px 18px; overflow: auto; min-height: 400px; }
        .catch-form-field { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; animation: fadeInField 0.2s ease-out; }
        @keyframes fadeInField { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
        .catch-form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .catch-form-label { font-size: 0.78rem; font-weight: 700; color: rgba(255,255,255,0.6); letter-spacing: 0.2px; }
        .catch-form-input, .catch-form-select, .catch-form-textarea { width: 100%; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 10px 12px; color: #fff; outline: none; font-size: 0.9rem; transition: all 0.2s; }
        .catch-form-input:focus, .catch-form-select:focus, .catch-form-textarea:focus { border-color: rgba(74,144,226,0.55); box-shadow: 0 0 0 3px rgba(74,144,226,0.15); }
        .catch-form-select { appearance: none; background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='rgba(255,255,255,0.5)' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e"); background-repeat: no-repeat; background-position: right 10px center; background-size: 16px; }
        .catch-form-select optgroup, .catch-form-select option { background: #1a1a1a; color: white; }
        .catch-photo-btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 12px 14px; border-radius: 14px; border: 1px dashed rgba(255,255,255,0.18); background: rgba(255,255,255,0.03); color: rgba(255,255,255,0.8); font-weight: 700; cursor: pointer; transition: all 0.2s; }
        .catch-image-preview { position: relative; width: 100%; height: 300px; border-radius: 14px; overflow: hidden; border: 1px solid rgba(255,255,255,0.10); background: rgba(0,0,0,0.25); }
        .catch-image-preview img { width: 100%; height: 100%; object-fit: contain; }
        .catch-image-remove { position: absolute; top: 10px; right: 10px; width: 28px; height: 28px; border-radius: 10px; border: none; background: rgba(0,0,0,0.45); color: rgba(255,255,255,0.9); display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.2s; }
        .catch-exif-badge { position: absolute; left: 10px; bottom: 10px; padding: 6px 10px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(10px); background: rgba(18,18,24,0.75); color: rgba(255,255,255,0.85); }
        .catch-exif-badge.extracting { border-color: rgba(74,144,226,0.25); color: rgba(74,144,226,0.95); }
        .catch-exif-badge.found { border-color: rgba(34,197,94,0.25); color: rgba(34,197,94,0.95); }
        .catch-exif-badge.partial { border-color: rgba(251,191,36,0.25); color: rgba(251,191,36,0.95); }
        .catch-exif-badge.none { border-color: rgba(255,255,255,0.10); color: rgba(255,255,255,0.70); }
        .catch-species-selector { display: flex; flex-wrap: wrap; gap: 8px; }
        .catch-species-btn { padding: 8px 10px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.10); background: rgba(255,255,255,0.03); color: rgba(255,255,255,0.75); font-weight: 700; font-size: 0.8rem; cursor: pointer; transition: all 0.2s; }
        .catch-species-btn:hover { background: rgba(255,255,255,0.06); color: #fff; }
        .catch-species-btn.active { background: rgba(74,144,226,0.16); border-color: rgba(74,144,226,0.35); color: #4A90E2; }
        .catch-location-display { padding: 12px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 12px; display: flex; align-items: center; gap: 8px; color: rgba(255,255,255,0.8); font-size: 0.9rem; }
        .catch-location-display.exif { border-color: rgba(16, 185, 129, 0.3); background: rgba(16, 185, 129, 0.1); }
        .catch-location-source { margin-left: auto; font-size: 0.65rem; padding: 2px 6px; border-radius: 4px; background: rgba(255, 255, 255, 0.1); color: rgba(255, 255, 255, 0.6); }
        .catch-location-refresh { margin-left: auto; font-size: 0.75rem; color: #4A90E2; background: transparent; border: none; cursor: pointer; text-decoration: underline; }
        .catch-location-edit { margin-left: auto; font-size: 0.75rem; color: #4A90E2; background: transparent; border: none; cursor: pointer; text-decoration: underline; }
        .catch-map-picker { display: flex; flex-direction: column; gap: 12px; }
        .catch-map-picker-hint { font-size: 0.75rem; color: rgba(255,255,255,0.5); text-align: center; margin: 0; }
        .catch-map-picker-actions { display: flex; gap: 10px; }
        .catch-map-picker-cancel { flex: 1; padding: 10px; border-radius: 10px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: rgba(255,255,255,0.7); font-weight: 600; cursor: pointer; }
        .catch-map-picker-confirm { flex: 1; padding: 10px; border-radius: 10px; background: rgba(74,144,226,0.2); border: 1px solid rgba(74,144,226,0.4); color: #4A90E2; font-weight: 700; cursor: pointer; }
        .catch-location-btn { width: 100%; padding: 12px; border-radius: 12px; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); color: rgba(255, 255, 255, 0.8); cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; transition: all 0.2s; }
        .catch-location-btn:hover { background: rgba(255, 255, 255, 0.1); border-color: rgba(255, 255, 255, 0.2); }
        .catch-time-display { padding: 12px 14px; background: rgba(255, 255, 255, 0.03); border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.06); color: rgba(255, 255, 255, 0.6); font-size: 0.9rem; }
        .catch-form-hint-inline { font-weight: 400; opacity: 0.5; font-size: 0.65rem; margin-left: 4px; }
        .catch-form-hint { font-size: 0.8rem; opacity: 0.65; line-height: 1.4; }
        .catch-form-footer { padding: 12px 16px 16px; border-top: 1px solid rgba(255,255,255,0.06); background: rgba(18,18,24,0.92); }
        .catch-save-btn { width: 100%; padding: 12px 14px; border-radius: 14px; border: 1px solid rgba(74,144,226,0.35); background: rgba(74,144,226,0.14); color: #fff; font-weight: 800; cursor: pointer; transition: all .2s; }
        .catch-save-btn:hover { background: rgba(74,144,226,0.20); border-color: rgba(74,144,226,0.55); }
        .catch-save-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .catch-section-divider { display: flex; align-items: center; margin: 16px 0 12px; }
        .catch-section-divider::before, .catch-section-divider::after { content: ""; flex: 1; height: 1px; background: rgba(255,255,255,0.1); }
        .divider-label { padding: 0 10px; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.1em; color: rgba(255,255,255,0.4); font-weight: 700; }
        .catch-form-row.three-col { grid-template-columns: 1fr 1fr 1fr; }
      `}</style>
    </div>
  );
}

// =============================================================================
// MAP PIN RENDERING LOGIC (Moved to bottom to fix TS hoisting)
// =============================================================================

export function createCatchMarker(
  entry: CatchEntry,
  allCatches: CatchEntry[],
  onClick: (entry: CatchEntry) => void,
): HTMLElement {
  const tier = getDensityTier(entry, allCatches);
  const config = DENSITY_CONFIG[tier];

  // 1. CONTAINER: Large touch target (44x44 minimum for iOS).
  const container = document.createElement("div");
  container.className = `catch-pin-container catch-pin-${tier}`;
  container.style.width = "44px";
  container.style.height = "44px";
  container.style.cursor = "pointer";
  container.style.overflow = "visible";
  container.style.display = "flex";
  container.style.alignItems = "center";
  container.style.justifyContent = "center";

  // 2. INNER VISUAL: The actual pin (16px centered in 44px touch target).
  const visual = document.createElement("div");
  visual.className = "catch-pin-visual";
  visual.style.position = "relative";
  visual.style.overflow = "visible";
  visual.style.width = "12px";
  visual.style.height = "12px";
  visual.style.background = `radial-gradient(circle at 35% 35%, ${config.color}ff, ${config.color}cc 60%, ${config.color}99)`;
  visual.style.borderRadius = "50%";
  visual.style.boxShadow = `0 0 ${config.glowRadius}px ${config.color}, 0 0 ${config.glowRadius * 2}px ${config.color}40`;
  visual.style.border = "1.5px solid rgba(255, 255, 255, 0.85)";

  visual.style.transition =
    "transform 0.2s cubic-bezier(0.175, 0.885, 0.32, 1.275), opacity 0.3s ease";
  visual.style.transformOrigin = "center center";

  // Radar ping animation - multiple rings for higher density
  // sparse: 1 ring, moderate: 2 rings, hot: 3 rings
  const baseDelay = Math.random() * 1.5; // Stagger between pins
  for (let i = 0; i < config.pingCount; i++) {
    const ping = document.createElement("div");
    ping.className = "catch-pin-ping";
    // Stagger each ring within the same pin
    const ringDelay = baseDelay + (i * config.pingSpeed / config.pingCount);
    ping.style.cssText = `
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) scale(0.5);
      width: 100%;
      height: 100%;
      border-radius: 50%;
      border: 1.5px solid ${config.color};
      box-shadow: 0 0 4px ${config.color}80;
      -webkit-animation: catch-ping-${tier} ${config.pingSpeed}s infinite cubic-bezier(0, 0.5, 0.5, 1);
      animation: catch-ping-${tier} ${config.pingSpeed}s infinite cubic-bezier(0, 0.5, 0.5, 1);
      -webkit-animation-delay: ${ringDelay}s;
      animation-delay: ${ringDelay}s;
      pointer-events: none;
    `;
    visual.appendChild(ping);
  }

  container.appendChild(visual);

  // Handle both click and touch for better mobile response
  const handleTap = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
    onClick(entry);
  };

  container.addEventListener("click", handleTap);
  container.addEventListener("touchend", handleTap, { passive: false });

  return container;
}

export function injectCatchPinStyles(): void {
  const styleId = "catch-pin-styles";
  if (document.getElementById(styleId)) return;

  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = `
    /* Sparse: Single sharp ping - amber ring */
    @-webkit-keyframes catch-ping-sparse {
      0% { -webkit-transform: translate(-50%, -50%) scale(0.5); transform: translate(-50%, -50%) scale(0.5); opacity: 0.9; }
      20% { opacity: 0.8; }
      100% { -webkit-transform: translate(-50%, -50%) scale(2.2); transform: translate(-50%, -50%) scale(2.2); opacity: 0; }
    }
    @keyframes catch-ping-sparse {
      0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.9; }
      20% { opacity: 0.8; }
      100% { transform: translate(-50%, -50%) scale(2.2); opacity: 0; }
    }
    /* Moderate: Double ping - orange rings */
    @-webkit-keyframes catch-ping-moderate {
      0% { -webkit-transform: translate(-50%, -50%) scale(0.5); transform: translate(-50%, -50%) scale(0.5); opacity: 0.95; }
      15% { opacity: 0.85; }
      100% { -webkit-transform: translate(-50%, -50%) scale(2.4); transform: translate(-50%, -50%) scale(2.4); opacity: 0; }
    }
    @keyframes catch-ping-moderate {
      0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.95; }
      15% { opacity: 0.85; }
      100% { transform: translate(-50%, -50%) scale(2.4); opacity: 0; }
    }
    /* Hot: Triple ping - red rings, maximum visibility */
    @-webkit-keyframes catch-ping-hot {
      0% { -webkit-transform: translate(-50%, -50%) scale(0.5); transform: translate(-50%, -50%) scale(0.5); opacity: 1; }
      10% { opacity: 0.9; }
      100% { -webkit-transform: translate(-50%, -50%) scale(2.6); transform: translate(-50%, -50%) scale(2.6); opacity: 0; }
    }
    @keyframes catch-ping-hot {
      0% { transform: translate(-50%, -50%) scale(0.5); opacity: 1; }
      10% { opacity: 0.9; }
      100% { transform: translate(-50%, -50%) scale(2.6); opacity: 0; }
    }
  `;
  document.head.appendChild(style);
}

/** A catch pin's compact card (ChatGPT media boards 22–23): the catch's media and key facts over the
 *  map; Open catch shows the full card. */
export function CatchPinSheet({ entry, onOpen, onClose }: { entry: CatchEntry; onOpen: () => void; onClose: () => void }) {
  const w = sizeText(entry);
  const day = new Date(entry.caughtAt).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <CatchPinCard key={entry.id} title={[getSpeciesLabel(entry.species), w].filter(Boolean).join(" · ")}
      line={[day, formatCatchTime(entry.caughtAt), entry.lure ? formatLureName(entry.lure) : null].filter(Boolean).join(" · ")}
      catchId={entry.source === "demo" ? null : entry.id} clientId={entry.clientId} photo={entry.imageData || entry.photoUrl || null}
      onOpen={onOpen} onClose={onClose} />
  );
}

export function createCatchMarkers(
  map: mapboxgl.Map,
  catches: CatchEntry[],
  onPinClick: (entry: CatchEntry) => void,
): mapboxgl.Marker[] {
  injectCatchPinStyles();

  // A catch saved without a position has no pin (never one at the lake's center)
  const placed = catches.filter((e) => e.catchLat != null && e.catchLng != null);
  const markers = placed.map((entry) => {
    const el = createCatchMarker(entry, placed, onPinClick);

    // Create marker but don't add to map yet
    const marker = new mapboxgl.Marker({ element: el }).setLngLat([
      entry.catchLng!,
      entry.catchLat!,
    ]);

    marker.addTo(map);
    return marker;
  });

  // Initial visibility update
  updateCatchMarkersForZoom(map, markers);

  // Setup zoom listener
  const onZoom = () => updateCatchMarkersForZoom(map, markers);
  map.on("zoom", onZoom);

  // Store cleanup function
  (markers as any)._zoomCleanup = () => map.off("zoom", onZoom);

  return markers;
}

function updateCatchMarkersForZoom(
  map: mapboxgl.Map,
  markers: mapboxgl.Marker[],
): void {
  const zoom = map.getZoom();
  const MIN_ZOOM = 9;
  const MAX_ZOOM = 15;

  if (typeof zoom !== "number") return;

  // 55% at the lake-overview zoom up to full size close in; hidden when zoomed far out
  const scale = Math.min(1, Math.max(0.55, 0.55 + ((zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 0.45));
  const opacity = zoom < MIN_ZOOM ? 0 : 1;

  markers.forEach((marker) => {
    const container = marker.getElement();
    if (container) {
      // Target the visual child, NOT the container itself
      const visual = container.firstElementChild as HTMLElement;
      if (visual) {
        visual.style.transform = `scale(${scale})`;
        visual.style.opacity = String(opacity);
      }

      // Handle pointer events on the container
      container.style.pointerEvents = opacity < 0.1 ? "none" : "auto";
    }
  });
}

export function removeCatchMarkers(markers: mapboxgl.Marker[]): void {
  if ((markers as any)._zoomCleanup) {
    (markers as any)._zoomCleanup();
  }
  markers.forEach((m) => m.remove());
}
