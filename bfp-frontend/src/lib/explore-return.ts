// src/lib/explore-return.ts
//
// How Explore's lake drawer opens when the angler comes back (Kevin, Dec 30 2026): from one of
// the lake's own pages (Lake Builder, fishfinder import) it stays where it was; from anywhere
// else (a plan, Insights, Account...) it opens collapsed, with the lake's weather only.

export const LAKE_SUBPAGE_KEY = "bc_explore_subpage";

/** Call just before opening one of the lake's own pages. */
export function markLakeSubpage(): void {
  try { sessionStorage.setItem(LAKE_SUBPAGE_KEY, "1"); } catch { /* storage unavailable */ }
}

/** Read and clear the mark (once per Explore visit). */
export function takeLakeSubpage(): boolean {
  try {
    const v = sessionStorage.getItem(LAKE_SUBPAGE_KEY) === "1";
    sessionStorage.removeItem(LAKE_SUBPAGE_KEY);
    return v;
  } catch {
    return false;
  }
}
