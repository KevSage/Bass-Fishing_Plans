// src/lib/safe-area.ts — the device's top safe-area inset in CSS px (0 in a normal browser).
// Explore has no header (Dec 30 2026), so the map runs under the status bar and code that
// frames the lake or stops the sheet needs to know how tall that bar is.

export function safeTop(): number {
  if (typeof document === "undefined") return 0;
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top, 0px)";
  document.body.appendChild(d);
  const v = parseFloat(getComputedStyle(d).paddingTop) || 0;
  d.remove();
  return v;
}
