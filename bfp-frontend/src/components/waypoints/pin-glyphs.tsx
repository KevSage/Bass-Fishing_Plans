// src/components/waypoints/pin-glyphs.tsx
//
// Waypoint pins (Dec 30 2026, Kevin chose option B): one symbol per category, white on a dark
// disc with a category-coloured ring. Dock and grass are cropped from ChatGPT's target tiles
// (160×72 viewBox); brush, rock and laydown are simpler redraws because the tile versions blur
// or misread at 28 px. One definition feeds both the map (a canvas image for Mapbox)
// and the lists (an inline SVG), so a dock looks the same everywhere.

import type mapboxgl from "mapbox-gl";

export type Glyph = { viewBox: [number, number, number, number]; d: string } | null;

export const PIN_GLYPHS: Record<string, Glyph> = {
  dock: { viewBox: [46.5, -7, 70, 70], d: "M74 10V34H51V46H112V34H86V10ZM61 35V45M100 35V45" },
  // a trunk lying from the bank into the water, branches up (the tile's branch read as a bird at 28 px)
  laydown: { viewBox: [0, 0, 24, 24], d: "M3.5 18.5H20.5M4.5 7.5L19 16M9 10.3L9.8 5.8M13 12.8L16.2 9.3M16 14.6L20 13.6" },
  brush: { viewBox: [0, 0, 24, 24], d: "M3.5 18.5H20.5M6 18L16 7.5M10 18L18.5 10M8.5 9.5L17.5 18" },
  grass: { viewBox: [8.5, -5, 48, 48], d: "M20 28q-2 -9 -8 -14M20 28l2 -18M20 28l9 -12M44 28q-2 -9 -8 -14M44 28l2 -18M44 28l9 -12" },
  rock: { viewBox: [0, 0, 24, 24], d: "M4.5 18.5L7 13L12.5 12L15.5 17L11.5 20ZM14.5 19.5L16.5 15.5L20 16.2L20.5 19.5ZM9.5 12L11.5 7.5L15.5 8L16.2 12" },
  other: null,   // a plain dot
};

const DISC = "rgba(4, 19, 33, 0.92)";
const LINE = 2.1;          // symbol line weight in CSS px, at any size

/** Small pin for lists and cards (same look as the map). */
export function PinIcon({ category, color, size = 20 }: { category: string; color: string; size?: number }) {
  const g = PIN_GLYPHS[category] ?? null;
  const inner = Math.round(size * 0.62);
  return (
    <span aria-hidden style={{ width: size, height: size, borderRadius: size / 2, flex: "none", display: "inline-flex",
      alignItems: "center", justifyContent: "center", background: DISC, boxShadow: `0 0 0 ${size >= 24 ? 2 : 1.5}px ${color}` }}>
      {g ? (
        <svg width={inner} height={inner} viewBox={g.viewBox.join(" ")} fill="none">
          <path d={g.d} stroke="#fff" strokeWidth={size >= 24 ? LINE : 1.8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <span style={{ width: size * 0.3, height: size * 0.3, borderRadius: "50%", background: "#fff" }} />
      )}
    </span>
  );
}

/** The map pin as pixels (28 px at 2×), drawn with the same symbol. */
function pinImage(g: Glyph, color: string, px = 28, scale = 2): ImageData | null {
  if (typeof document === "undefined") return null;
  const s = px * scale, pad = 3 * scale;                 // room for the ring and shadow
  const c = document.createElement("canvas");
  c.width = c.height = s + pad * 2;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const cx = c.width / 2, r = s / 2 - scale;              // ring sits on the edge
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 5 * scale;
  ctx.shadowOffsetY = 1.5 * scale;
  ctx.beginPath(); ctx.arc(cx, cx, r, 0, Math.PI * 2); ctx.fillStyle = DISC; ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2 * scale; ctx.strokeStyle = color; ctx.stroke();
  const inner = px * 0.62 * scale;
  if (g) {
    const [vx, vy, vw, vh] = g.viewBox;
    const k = inner / Math.max(vw, vh);
    ctx.save();
    ctx.translate(cx - inner / 2, cx - inner / 2);
    ctx.scale(k, k);
    ctx.translate(-vx, -vy);
    ctx.lineWidth = (LINE * scale) / k;                  // constant on-screen weight
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#fff";
    ctx.stroke(new Path2D(g.d));
    ctx.restore();
  } else {
    ctx.beginPath(); ctx.arc(cx, cx, px * 0.15 * scale, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
  }
  return ctx.getImageData(0, 0, c.width, c.height);
}

export const pinImageId = (category: string) => `wp-pin-${category}`;

/** Register every category's pin with the map (again after a style change drops them). */
export function ensurePinImages(map: mapboxgl.Map, colors: Record<string, string>) {
  for (const [cat, color] of Object.entries(colors)) {
    const id = pinImageId(cat);
    if (map.hasImage(id)) continue;
    const img = pinImage(PIN_GLYPHS[cat] ?? null, color);
    if (img) map.addImage(id, img, { pixelRatio: 2 });
  }
}
