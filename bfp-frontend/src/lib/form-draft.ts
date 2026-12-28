// src/lib/form-draft.ts
/**
 * Utilities for saving/restoring catch form drafts during page navigation.
 * Uses Capacitor Preferences for native apps (localStorage doesn't work reliably in Capacitor WebViews).
 */

import { Preferences } from "@capacitor/preferences";
import { isNativePlatform } from "./platform";
import { getAccount } from "./account-scope";

// One draft per account: a draft never follows a different person who signs in
const draftKey = () => `bc_catch_form_draft:${getAccount() ?? "anon"}`;
const DRAFT_EXPIRY_MS = 60 * 60 * 1000; // 1 hour

export type CatchFormDraft = {
  lakeName: string;
  lure: string;
  color: string;
  species: string;
  weight: string;
  length: string;
  notes: string;
  photoUrl: string;
  photoPreview: string;
  caughtAt: string;
  source: string;
  // Weather
  temp: string;
  windSpeed: string;
  pressure: string;
  sky: string;
  // Manual date/time
  manualDate: string;
  manualTime: string;
  // Pending lake query (for LakeBuilder)
  pendingLakeQuery?: string;
};

// In-memory fallback for when both storage methods fail
let memoryDraft: { draft: CatchFormDraft; savedAt: number; account?: string | null } | null = null;

/** Forget an in-memory draft that belongs to a different account. */
function dropForeignDraft() {
  if (memoryDraft && memoryDraft.account !== getAccount()) memoryDraft = null;
}

export async function saveCatchFormDraftAsync(draft: CatchFormDraft): Promise<void> {
  try {
    console.log("[Draft] Saving draft:", {
      hasPhotoUrl: !!draft.photoUrl,
      photoUrlLength: draft.photoUrl?.length || 0,
      hasPhotoPreview: !!draft.photoPreview,
      photoPreviewLength: draft.photoPreview?.length || 0,
      lakeName: draft.lakeName,
    });

    // For native, don't store large base64 - just store the photoUrl
    // The photoPreview can be huge and Preferences has limits too
    let draftToSave = draft;
    const previewSizeKB = (draft.photoPreview?.length || 0) / 1024;
    if (previewSizeKB > 500) {
      console.log("[Draft] PhotoPreview too large (" + previewSizeKB.toFixed(0) + "KB), storing in memory only");
      // Store full draft in memory, minimal draft in Preferences
      memoryDraft = { draft, savedAt: Date.now(), account: getAccount() };
      draftToSave = { ...draft, photoPreview: "__MEMORY__" };
    }

    const payload = JSON.stringify({
      ...draftToSave,
      savedAt: Date.now(),
    });
    console.log("[Draft] Payload size:", (payload.length / 1024).toFixed(1), "KB");

    if (isNativePlatform()) {
      // Use Capacitor Preferences for native
      await Preferences.set({ key: draftKey(), value: payload });
      console.log("[Draft] Save successful (Capacitor Preferences)");
    } else {
      // Use localStorage for web
      localStorage.setItem(draftKey(), payload);
      console.log("[Draft] Save successful (localStorage)");
    }
  } catch (e) {
    console.error("[Draft] Failed to save form draft:", e);
    // Always save to memory as fallback
    memoryDraft = { draft, savedAt: Date.now(), account: getAccount() };
    console.log("[Draft] Saved to memory as fallback");
  }
}

// Sync wrapper for backwards compatibility
export function saveCatchFormDraft(draft: CatchFormDraft): void {
  // Fire and forget the async version
  saveCatchFormDraftAsync(draft).catch(e => {
    console.error("[Draft] Async save failed:", e);
  });
  // Also store in memory immediately as backup
  memoryDraft = { draft, savedAt: Date.now(), account: getAccount() };
}

export async function loadCatchFormDraftAsync(): Promise<CatchFormDraft | null> {
  dropForeignDraft();
  try {
    let stored: string | null = null;

    if (isNativePlatform()) {
      const result = await Preferences.get({ key: draftKey() });
      stored = result.value;
      console.log("[Draft] Loading from Capacitor Preferences, stored:", !!stored);
    } else {
      stored = localStorage.getItem(draftKey());
      console.log("[Draft] Loading from localStorage, stored:", !!stored);
    }

    // Check memory draft first if storage is empty or failed
    if (!stored && memoryDraft) {
      console.log("[Draft] Using memory fallback");
      if (Date.now() - memoryDraft.savedAt <= DRAFT_EXPIRY_MS) {
        const draft = memoryDraft.draft;
        memoryDraft = null;
        return draft;
      }
      memoryDraft = null;
      return null;
    }

    if (!stored) return null;

    const parsed = JSON.parse(stored);

    // Check expiry
    if (Date.now() - parsed.savedAt > DRAFT_EXPIRY_MS) {
      console.log("[Draft] Draft expired");
      await clearCatchFormDraftAsync();
      return null;
    }

    // Remove savedAt from the returned object
    const { savedAt, ...draft } = parsed;

    // If photoPreview was stored in memory, restore it
    if (draft.photoPreview === "__MEMORY__" && memoryDraft) {
      console.log("[Draft] Restoring photoPreview from memory");
      draft.photoPreview = memoryDraft.draft.photoPreview;
      memoryDraft = null;
    }

    console.log("[Draft] Loaded draft:", {
      hasPhotoUrl: !!draft.photoUrl,
      photoUrlLength: draft.photoUrl?.length || 0,
      hasPhotoPreview: !!draft.photoPreview,
      photoPreviewLength: draft.photoPreview?.length || 0,
      lakeName: draft.lakeName,
    });
    return draft as CatchFormDraft;
  } catch (e) {
    console.error("[Draft] Failed to load form draft:", e);
    // Try memory fallback
    if (memoryDraft && Date.now() - memoryDraft.savedAt <= DRAFT_EXPIRY_MS) {
      console.log("[Draft] Using memory fallback after error");
      const draft = memoryDraft.draft;
      memoryDraft = null;
      return draft;
    }
    return null;
  }
}

// Sync wrapper - returns null, caller should use async version
export function loadCatchFormDraft(): CatchFormDraft | null {
  dropForeignDraft();
  // For sync access, only memory draft is available
  if (memoryDraft && Date.now() - memoryDraft.savedAt <= DRAFT_EXPIRY_MS) {
    console.log("[Draft] Sync load: returning memory draft");
    const draft = memoryDraft.draft;
    return draft;
  }
  console.log("[Draft] Sync load: no memory draft available");
  return null;
}

export async function clearCatchFormDraftAsync(): Promise<void> {
  try {
    memoryDraft = null;
    if (isNativePlatform()) {
      await Preferences.remove({ key: draftKey() });
    } else {
      localStorage.removeItem(draftKey());
    }
  } catch (e) {
    console.error("[Draft] Failed to clear form draft:", e);
  }
}

export function clearCatchFormDraft(): void {
  memoryDraft = null;
  clearCatchFormDraftAsync().catch(e => {
    console.error("[Draft] Async clear failed:", e);
  });
}

export async function hasCatchFormDraftAsync(): Promise<boolean> {
  dropForeignDraft();
  try {
    if (memoryDraft && Date.now() - memoryDraft.savedAt <= DRAFT_EXPIRY_MS) {
      return true;
    }

    let stored: string | null = null;
    if (isNativePlatform()) {
      const result = await Preferences.get({ key: draftKey() });
      stored = result.value;
    } else {
      stored = localStorage.getItem(draftKey());
    }

    if (!stored) return false;
    const parsed = JSON.parse(stored);
    return Date.now() - parsed.savedAt <= DRAFT_EXPIRY_MS;
  } catch {
    return memoryDraft !== null && Date.now() - memoryDraft.savedAt <= DRAFT_EXPIRY_MS;
  }
}

export function hasCatchFormDraft(): boolean {
  dropForeignDraft();
  return memoryDraft !== null && Date.now() - memoryDraft.savedAt <= DRAFT_EXPIRY_MS;
}
