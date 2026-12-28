// src/data/lure-photos.ts — dark-background lure photos (the Clarity 2.0 look).
//
// One photo per lure, not per colour: the photo shows the lure, and the recommended
// colour is in the text beside it, so they won't always match. This set grows as new
// photos are made; a lure without one falls back to its Library photo (LURE_CATALOG.image).

const DARK: Record<string, string> = {
  lipless_crankbait: "/images/lures/dark/lipless_crankbait.jpg",
};

export function darkLurePhoto(lureId: string): string | null {
  return DARK[lureId] ?? null;
}
