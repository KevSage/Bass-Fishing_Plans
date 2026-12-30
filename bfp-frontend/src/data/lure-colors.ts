// src/data/lure-colors.ts — swatch colors for lure color names (shared by the plan screens).

export function getColorHex(colorName: string): string {
  const colorMap: Record<string, string> = {
    "green pumpkin": "#4a5a3a",
    watermelon: "#6b8a5a",
    "watermelon red": "#c97777",
    smoke: "#9e9e9e",
    "natural shad": "#d4d4d4",
    "ghost shad": "#e8e8e8",
    baitfish: "#c9c9c9",
    shad: "#c0c0c0",
    white: "#f5f5f5",
    pearl: "#f0f0e8",
    bone: "#e3dac9",
    "black/blue": "#1a1a2e",
    "green pumpkin blue": "#3d5a4a",
    bluegill: "#6b8e7f",
    brown: "#8b4513",
    "orange belly": "#ff8c42",
    chartreuse: "#dfff00",
    "chartreuse/white": "#dfff00",
    firetiger: "#ff6b35",
    gold: "#ffd700",
    bronze: "#cd7f32",
    silver: "#c0c0c0",
    junebug: "#2d1b2e",
    "peanut butter": "#c4a15c",
    craw: "#8b4726",
    clear: "rgba(255,255,255,0.3)",
    black: "#1a1a1a",
    blue: "#2c5aa0",
    purple: "#663399",
    copper: "#b87333",
    "red craw": "#8b2e1a",
    "baby bass": "#7a8f6a",
    "green pumpkin orange": "#6b5a33",
    "peanut butter & jelly": "#5b2a5e",
    "sexy shad": "#bfc6cf",
    "chartreuse/black back": "#b5d800",
    "citrus shad": "#bcd94a",
    chrome: "#c0c0c0",
    "pro blue": "#3b5aa6",
    "table rock": "#7a6bd1",
    "ghost minnow": "#dfe6ee",
    transparent: "rgba(255,255,255,0.18)",
    translucent: "rgba(255,255,255,0.18)",
    green: "#3f7a3a",
    yellow: "#d9c300",
    // Proposed by ChatGPT with the lure contract (images/lures/v2-b1/finishes.json, Dec 30 2026):
    // these five plan finishes had no swatch and fell back to the default blue
    "chartreuse shad": "#D8F44E",
    "electric shad": "#91BBDA",
    "morning dawn": "#EA92B7",
    "motor oil": "#856021",
    "tennessee shad": "#ADA480",
    default: "#4A90E2",
  };
  const normalized = colorName.toLowerCase().replace(/\s+/g, " ");
  return colorMap[normalized] || colorMap["default"];
}

function normalizeColorToken(token: string): string {
  return token.toLowerCase().trim().replace(/\s+/g, " ");
}

function normalizeComboPart(part: string): string {
  const p = normalizeColorToken(part);
  if (p === "black back") return "black";
  if (p === "blue back") return "blue";
  return p;
}

export function getSwatchBackground(colorToken: string): string {
  const normalized = normalizeColorToken(colorToken);
  if (normalized.includes("/")) {
    const [rawA, rawB] = normalized.split("/", 2);
    const a = getColorHex(normalizeComboPart(rawA));
    const b = getColorHex(normalizeComboPart(rawB));
    return `linear-gradient(135deg, ${a} 0%, ${a} 50%, ${b} 50%, ${b} 100%)`;
  }
  return getColorHex(normalized);
}
