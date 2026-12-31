// src/features/lures/LureImage.tsx
//
// The one place lure pictures come from (Dec 30 2026). Uses the current approved lure set
// (lib/lure-art.ts); without an approved master it keeps today's photo (dark photo, else the
// Library photo), so phones change only as ChatGPT's masters are approved.
//
// Development review: ?lurereview=1 once (or localStorage bc_lure_review = "1") also shows
// masters marked "review". Production never does.

import { useEffect, useSyncExternalStore, type CSSProperties } from "react";
import { LURE_CATALOG } from "@/data/lures";
import { darkLurePhoto } from "@/data/lure-photos";
import { resolveLureArt, type LureArt, type LureManifest } from "@/lib/lure-art";

/** The lure set the app uses. A new delivery gets a new folder and this changes with it. */
export const CURRENT_LURE_SET = "v3-b2";

let manifest: LureManifest | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load() {
  if (manifest || loading) return;
  loading = fetch(`/images/lures/${CURRENT_LURE_SET}/manifest.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((m: LureManifest | null) => { manifest = m && m.masters ? m : null; listeners.forEach((l) => l()); })
    .catch(() => { /* no set: today's photos */ })
    .finally(() => { loading = null; });
}

function allowReview(): boolean {
  if (!import.meta.env.DEV) return false;
  try {
    if (new URLSearchParams(window.location.search).get("lurereview") === "1") localStorage.setItem("bc_lure_review", "1");
    return localStorage.getItem("bc_lure_review") === "1";
  } catch {
    return false;
  }
}

export function useLureManifest(): LureManifest | null {
  useEffect(load, []);
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => manifest, () => manifest);
}

export type LureImageInfo = { src: string | null; alt: string; art: LureArt | null; example: boolean };

/** Which picture to show for a lure, and whether it's only an example of the asked-for finish. */
export function useLureImage(lureId: string, finish?: string | null, plastic?: string | null): LureImageInfo {
  const m = useLureManifest();
  const art = resolveLureArt(m, lureId, finish, { allowReview: allowReview(), plastic });
  if (art) return { src: art.full, alt: art.alt, art, example: art.kind === "example" };
  const legacy = darkLurePhoto(lureId) || LURE_CATALOG[lureId]?.image || null;
  return { src: legacy, alt: LURE_CATALOG[lureId]?.display_name?.split(" (")[0] || "", art: null, example: false };
}

/** <img> for a lure, with the "Example finish" tag when the picture isn't the asked-for colour.
 *  size "small" (Timeline, picker, Library grid): the calm stone, shadow and dry cutout, no droplets.
 *  size "large" (default: plan hero, Lake Home, lure sheet, Library detail): the full wet picture. */
export function LureImage({ id, finish, plastic, className, style, decorative = true, tagClassName = "c2-lure-example", loading: lazy, size = "large" }: {
  id: string; finish?: string | null; plastic?: string | null; className?: string; style?: CSSProperties;
  decorative?: boolean; tagClassName?: string; loading?: "lazy" | "eager"; size?: "large" | "small";
}) {
  const info = useLureImage(id, finish, plastic);
  if (!info.src) return null;
  if (size === "small" && info.art) {
    const a = info.art;
    return (
      <>
        <span className={`c2-lurestack c2-lurestack--small ${className || ""}`} style={style}
          role={decorative ? undefined : "img"} aria-label={decorative ? undefined : a.alt} aria-hidden={decorative || undefined}>
          <img src={a.surfaceSmall} alt="" loading={lazy} />
          <img className="c2-lurestack__shadow" src={a.shadow} alt="" loading={lazy} />
          <img src={a.cutout} alt="" loading={lazy} />
        </span>
        {info.example && <span className={tagClassName}>Example finish</span>}
      </>
    );
  }
  return (
    <>
      <img className={className} style={style} src={info.src} alt={decorative ? "" : info.alt} loading={lazy} />
      {info.example && <span className={tagClassName}>Example finish</span>}
    </>
  );
}
