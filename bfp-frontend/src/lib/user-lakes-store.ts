import { onAccountChange } from "@/lib/account-scope";
/**
 * The signed-in user's custom lakes, shared across screens.
 *
 * The map page fetches custom lakes from the API and publishes them here; the
 * lake search reads them so "My lakes" show up alongside the catalog. A copy is
 * kept in localStorage so search works on other screens and offline.
 */
import type { CustomLake } from "@/lib/catches-api";

export type UserLake = Pick<CustomLake, "id" | "name" | "lat" | "lng" | "city" | "state">;

const STORAGE_KEY = "bc_user_lakes_cache";

let memory: UserLake[] | null = null;

export function setUserLakes(lakes: CustomLake[] | UserLake[]): void {
  memory = (lakes || []).map((l) => ({
    id: l.id,
    name: l.name,
    lat: l.lat,
    lng: l.lng,
    city: l.city ?? null,
    state: l.state ?? null,
  }));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // storage full or unavailable: in-memory copy still works this session
  }
}

export function getUserLakesSync(): UserLake[] {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    memory = raw ? (JSON.parse(raw) as UserLake[]) : [];
  } catch {
    memory = [];
  }
  return memory;
}

/** Call on sign-out so the next user doesn't see these lakes. */
export function clearUserLakes(): void {
  memory = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

// Custom lakes are personal: forget them whenever the signed-in account changes
// (web sign-out included; native sign-out also clears them in NativeAuthContext).
onAccountChange((next, previous) => {
  if (previous && next !== previous) clearUserLakes();
});
