// src/lib/lure-art.ts
//
// Lure images from ChatGPT's versioned lure sets (Dec 30 2026 contract: public/images/lures/<version>/
// manifest.json + finishes.json; schema in src/data/lure-contract/). Pure: which image to show for a
// lure and the finish a plan asked for.
//
//   exact    an approved master in the requested finish
//   master   an approved master, no finish requested (Library, picker): no label needed
//   example  an approved master in a different finish: shown as "Example finish" beside the
//            requested swatch, never passed off as the requested colour
//   null     nothing approved for this lure: the caller keeps today's photo
//
// Production shows status "approved" only; development can opt in to "review" (see allowReview).
// Recolouring (approvedRecolors) is not painted yet, so a finish without its own image is an example.
//
// v3 (wet stone): large views draw `full` (plate + shadow + cutout + droplets baked in); small views
// stack the calm plate (`surfaceSmall`), the multiplied shadow and the dry cutout, without droplets.

export type LureMaster = {
  lure: string; finish: string; file: string; cutout: string; shadow: string;
  bbox: { x: number; y: number; w: number; h: number }; alt: string; phase: number;
  finishRef: string; regions: string[]; status: "review" | "approved" | string; approvedRecolors: string[];
  droplets?: string;
};
export type LureManifest = {
  version: string; surface: string; surfaceSmall?: string; finishDefinitions: string; masters: Record<string, LureMaster>;
};

export type LureArt = {
  kind: "exact" | "master" | "example";
  key: string;
  /** Absolute URLs. */
  full: string; cutout: string; shadow: string; surface: string;
  /** The calm plate for small views (falls back to the main plate). */
  surfaceSmall: string;
  droplets: string | null;
  bbox: LureMaster["bbox"];
  alt: string;
  /** The finish the image actually shows. */
  shownFinish: string;
};

/** "chartreuse/black" -> "chartreuse-black", "peanut butter & jelly" -> "peanut-butter-jelly". */
export const finishSlug = (f: string) => f.toLowerCase().replace(/[/&\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

/** A dropshot rigged with a minnow-type plastic is a different picture from the worm master
 *  (server: pools.get_color_pool_for_lure). The worm is never shown for a minnow. */
const MINNOW = ["minnow", "fluke", "jerk", "shad", "swimbait", "fish"];
export const isMinnowDropshot = (lureId: string, plastic?: string | null) =>
  lureId === "dropshot" && !!plastic && MINNOW.some((k) => plastic.toLowerCase().includes(k));

export function resolveLureArt(
  manifest: LureManifest | null,
  lureId: string,
  finish: string | null | undefined,
  opts: { allowReview?: boolean; plastic?: string | null; base?: string } = {},
): LureArt | null {
  if (!manifest || !lureId) return null;
  if (isMinnowDropshot(lureId, opts.plastic)) return null;      // no minnow variant art yet
  const visible = (m: LureMaster) => m.status === "approved" || (opts.allowReview && m.status === "review");
  const entries = Object.entries(manifest.masters).filter(([, m]) => m.lure === lureId && visible(m));
  if (!entries.length) return null;
  const want = finish ? finishSlug(finish) : null;
  const exact = want ? entries.find(([, m]) => finishSlug(m.finish) === want) : undefined;
  const [key, m] = exact ?? entries[0];
  const base = (opts.base ?? `/images/lures/${manifest.version}/`).replace(/\/?$/, "/");
  return {
    kind: exact ? "exact" : want ? "example" : "master",
    key,
    full: base + m.file, cutout: base + m.cutout, shadow: base + m.shadow, surface: base + manifest.surface,
    surfaceSmall: base + (manifest.surfaceSmall ?? manifest.surface), droplets: m.droplets ? base + m.droplets : null,
    bbox: m.bbox, alt: m.alt, shownFinish: m.finish,
  };
}
