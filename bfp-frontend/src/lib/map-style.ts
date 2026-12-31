// src/lib/map-style.ts
//
// The one map-style choice, shared by Explore's Layers, Fish mode's Layers and Account
// (Dec 30 2026). Reading never writes: an unknown or legacy saved value reads as Clarity
// but stays untouched until the angler picks a style. (Account used to write its own
// default on open, which reset Satellite to Dark.) The old "Dark" style is the Clarity style.

export type MapStyleId = "clarity" | "satellite" | "outdoors";
export const MAP_STYLES: { id: MapStyleId; label: string; url: string; description: string }[] = [
  { id: "clarity", label: "Clarity", url: "mapbox://styles/kaiwenphoenix/cmlssh825005w01s6awzzdncn", description: "Dark water and high-contrast labels." },
  { id: "satellite", label: "Satellite", url: "mapbox://styles/mapbox/satellite-streets-v12", description: "Aerial imagery with roads and place names." },
  { id: "outdoors", label: "Outdoors", url: "mapbox://styles/mapbox/outdoors-v12", description: "Terrain, trails and natural features." },
];
export const MAP_STYLE_KEY = "bc_mapbox_style";

/** The saved style, as an index into MAP_STYLES (Clarity when nothing valid is saved). */
export function mapStyleIndex(): number {
  let saved: string | null = null;
  try { saved = localStorage.getItem(MAP_STYLE_KEY); } catch { /* storage unavailable */ }
  return Math.max(0, MAP_STYLES.findIndex((s) => s.url === saved));
}

export const mapStyleUrl = (): string => MAP_STYLES[mapStyleIndex()].url;

/** Only an explicit choice saves. Returns false when the device wouldn't store it. */
export function saveMapStyle(i: number): boolean {
  const s = MAP_STYLES[i];
  if (!s) return false;
  try { localStorage.setItem(MAP_STYLE_KEY, s.url); return true; } catch { return false; }
}
