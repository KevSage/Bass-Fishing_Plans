// src/design/tokens.ts
/**
 * Clarity 2.0 design tokens: one place for colour, type, spacing and radii so
 * every new screen reads as the same product. Dark ink surfaces, white type,
 * restrained action blue, amber only for earned/selected highlights.
 */

export const color = {
  ink: "#080F17",            // page
  surface: "#101A24",        // cards, sheets
  surface2: "#16222E",       // raised / pressed
  line: "rgba(238,242,247,0.08)",
  lineStrong: "rgba(238,242,247,0.16)",
  text: "#EEF2F7",
  muted: "rgba(238,242,247,0.62)",
  faint: "rgba(238,242,247,0.40)",
  blue: "#328BDC",
  blueSoft: "rgba(50,139,220,0.16)",
  cyan: "#38BDF8",
  amber: "#FBBF24",
  green: "#4ADE80",
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 18, pill: 999 } as const;

/** Type scale (px / weight / letter-spacing). */
export const type = {
  display: { fontSize: 34, fontWeight: 800, letterSpacing: "-0.02em", lineHeight: 1.08 },
  title: { fontSize: 22, fontWeight: 800, letterSpacing: "-0.01em", lineHeight: 1.2 },
  section: { fontSize: 19, fontWeight: 800, letterSpacing: "-0.01em" },
  body: { fontSize: 16, fontWeight: 500 },
  label: { fontSize: 14.5, fontWeight: 600 },
  caption: { fontSize: 13, fontWeight: 500, color: "rgba(238,242,247,0.62)" },
  micro: { fontSize: 11.5, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" as const },
} as const;

export const ACTIVITY_COLOR: Record<string, string> = {
  Defensive: "#94A3B8", Selective: "#7DD3FC", Opportunistic: "#60A5FA", Active: "#4ADE80", Aggressive: "#FBBF24",
};
