// src/design/icons.tsx — one consistent stroke icon set for Clarity 2.0 screens.
import type { CSSProperties } from "react";

type P = { size?: number; color?: string; style?: CSSProperties; title?: string };
const base = (size: number, color: string, style?: CSSProperties) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth: 1.8,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, style, "aria-hidden": true,
});

export const SunCloud = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="8" cy="8" r="3" stroke="#FBBF24" /><path d="M8 2.5v1M2.5 8h1M4.2 4.2l.7.7M11.8 4.2l-.7.7" stroke="#FBBF24" />
    <path d="M7 19h10a3.5 3.5 0 000-7 5 5 0 00-9.6 1.6A2.7 2.7 0 007 19z" /></svg>
);
export const Cloud = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M6.5 19h11a4 4 0 000-8 5.5 5.5 0 00-10.6 1.8A3.1 3.1 0 006.5 19z" /></svg>
);
export const Sun = ({ size = 22, style }: P) => (
  <svg {...base(size, "#FBBF24", style)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
export const Rain = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M6.5 15h11a4 4 0 000-8 5.5 5.5 0 00-10.6 1.8A3.1 3.1 0 006.5 15z" /><path d="M8 18l-1 2M12 18l-1 2M16 18l-1 2" stroke="#7DD3FC" /></svg>
);
export const Wind = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3 9h11a3 3 0 10-3-3M3 15h15a3 3 0 11-3 3M3 12h8" /></svg>
);
export const Drop = ({ size = 18, color = "#7DD3FC", style }: P) => (
  <svg {...base(size, color, style)}><path d="M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z" /></svg>
);
export const Sonar = ({ size = 26, color = "#38BDF8", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="6" cy="12" r="1.5" fill={color} /><path d="M10 8a5.6 5.6 0 010 8M13.5 5a10 10 0 010 14M17 2.5a14 14 0 010 19" /></svg>
);
export const Chevron = ({ size = 18, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M9 6l6 6-6 6" /></svg>
);
export const ChevronDown = ({ size = 18, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M6 9l6 6 6-6" /></svg>
);
export const MapIcon = ({ size = 18, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M9 4L3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4zM9 4v13M15 6.5v13" /></svg>
);
/** Alerts (boards 24a–j): done, heads-up, failed, kept on the phone. */
export const CheckCircle = ({ size = 24, color = "var(--f-accent)", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="12" cy="12" r="9" /><path d="M8 12.3l2.8 2.8L16.2 9.5" /></svg>
);
export const InfoCircle = ({ size = 24, color = "var(--f-accent)", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6v.1" /></svg>
);
export const AlertMark = ({ size = 24, color = "#F87171", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="12" cy="12" r="9" /><path d="M12 7.3v5.6M12 16.3v.1" /></svg>
);
export const Phone = ({ size = 24, color = "var(--f-accent)", style }: P) => (
  <svg {...base(size, color, style)}><rect x="7" y="2.8" width="10" height="18.4" rx="2.4" /><path d="M11 18.2h2" /></svg>
);
export const Ruler = ({ size = 24, color = "var(--f-accent)", style }: P) => (
  <svg {...base(size, color, style)}><path d="M15.5 3.2l5.3 5.3L8.5 20.8l-5.3-5.3z" /><path d="M12.6 6.1l2 2M9.9 8.8l1.3 1.3M7.2 11.5l2 2M4.7 14l1.3 1.3" /></svg>
);
export const Close = ({ size = 18, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M6 6l12 12M18 6L6 18" /></svg>
);

/** Pick a sky icon from the weather text / cloud cover. */
export function SkyIcon({ sky, cloud, size = 22 }: { sky?: string; cloud?: number; size?: number }) {
  const s = (sky || "").toLowerCase();
  if (/rain|drizzle|storm|shower/.test(s)) return <Rain size={size} />;
  if (/clear/.test(s) || (cloud != null && cloud < 20)) return <Sun size={size} />;
  if (/overcast/.test(s) || (cloud != null && cloud > 80)) return <Cloud size={size} />;
  return <SunCloud size={size} />;
}
export const Swap = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4" /></svg>
);
export const Clock = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3.5 12a8.5 8.5 0 108.5-8.5A8.4 8.4 0 005.5 6.6" /><path d="M5 3v4h4M12 7.5V12l3 2" /></svg>
);
export const Gauge = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M4.2 17.5a9 9 0 1115.6 0" /><path d="M12 13l4-4" /><circle cx="12" cy="13" r="1.2" fill={color} /></svg>
);
export const Star = ({ size = 16, color = "currentColor", filled = false, style }: P & { filled?: boolean }) => (
  <svg {...base(size, color, style)} fill={filled ? color : "none"}><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" /></svg>
);
export const Plus = ({ size = 16, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M12 5v14M5 12h14" /></svg>
);
export const Arrow = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M4 12h15M13 6l6 6-6 6" /></svg>
);
export const Search = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
);
export const Pin = ({ size = 18, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0113 0c0 4.9-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></svg>
);
export const Layers = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M12 4l8.5 4.5L12 13 3.5 8.5z" /><path d="M3.5 12.5L12 17l8.5-4.5" /><path d="M3.5 16.5L12 21l8.5-4.5" /></svg>
);
export const Locate = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)} fill={color}><path d="M20 4L4 11l7 2 2 7z" /></svg>
);
export const Camera = ({ size = 24, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M4 8h3.2l1.6-2.5h6.4L16.8 8H20a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" /><circle cx="12" cy="13" r="3.6" /></svg>
);
export const Crosshair = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="12" cy="12" r="7" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" /></svg>
);
export const Minus = ({ size = 16, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M5 12h14" /></svg>
);
export const Doc = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M7 3h7l4 4v13a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></svg>
);
export const Book = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3 6c3-1.5 6-1.5 9 0v13c-3-1.5-6-1.5-9 0z" /><path d="M21 6c-3-1.5-6-1.5-9 0v13c3-1.5 6-1.5 9 0z" /></svg>
);
export const More = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)} fill={color}><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
);
export const Frame = ({ size = 20, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M4 9V5a1 1 0 011-1h4M15 4h4a1 1 0 011 1v4M20 15v4a1 1 0 01-1 1h-4M9 20H5a1 1 0 01-1-1v-4" /></svg>
);
/* Fish mode's own tabs (Jan 1 2027, ChatGPT Fish and Waters boards) */
export const Heading = ({ size = 24, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M20.5 3.5L3.5 10.6l7.3 2.6 2.6 7.3z" /></svg>
);
export const FishIcon = ({ size = 24, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3 12c2.5-4 6-5.5 9.5-5.5S18.5 9 21 12c-2.5 3-5 5.5-8.5 5.5S5.5 16 3 12z" /><path d="M21 8.5v7M7.5 11.5h.01" /></svg>
);
export const Sliders = ({ size = 24, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3.5 6.5h9M17 6.5h3.5M3.5 12h3M11 12h9.5M3.5 17.5h10M18 17.5h2.5" /><path d="M14.8 4.3v4.4M8.8 9.8v4.4M15.8 15.3v4.4" /></svg>
);
export const Flag = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M5.5 21V4M5.5 5c3-1.8 5.5 1.6 8.5.4 1.6-.6 3-.9 4.5-.4v8.6c-1.5-.5-2.9-.2-4.5.4-3 1.2-5.5-2.2-8.5-.4" /></svg>
);

/* Insights (Jan 1 2027, ChatGPT boards O1–O5, P1–P6) */
export const Trophy = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M7 4h10v6a5 5 0 01-10 0zM7 6H3.5v1.5A3.5 3.5 0 007 11M17 6h3.5v1.5A3.5 3.5 0 0117 11M12 15v3M8 20.5h8M9.5 20.5c0-1.6 1-2.5 2.5-2.5s2.5.9 2.5 2.5" /></svg>
);
export const Calendar = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M8 3v4M16 3v4M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" /></svg>
);
export const CalendarCheck = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M8 3v4M16 3v4M3.5 10h17M9 15l2 2 4-4" /></svg>
);
export const CalendarSearch = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M20.5 11V7.5A2.5 2.5 0 0018 5H6a2.5 2.5 0 00-2.5 2.5V18A2.5 2.5 0 006 20.5h5M8 3v4M16 3v4M3.5 10h17" /><circle cx="16.5" cy="16.5" r="3" /><path d="M18.8 18.8L21 21" /></svg>
);
export const ImageOff = ({ size = 24, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3 3l18 18M8 4h9.5A2.5 2.5 0 0120 6.5V16M4 6.5v11A2.5 2.5 0 006.5 20h11M4 16l4-4 7 7" /></svg>
);
export const Waves = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M3 7.5c3-2 6 2 9 0s6 2 9 0M3 12.5c3-2 6 2 9 0s6 2 9 0M3 17.5c3-2 6 2 9 0s6 2 9 0" /></svg>
);
export const Award = ({ size = 26, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><circle cx="12" cy="9" r="5.5" /><path d="M8.5 13.5L7 21l5-2.5L17 21l-1.5-7.5" /></svg>
);
export const Thermometer = ({ size = 22, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M14.5 13.8V5.5a2.5 2.5 0 00-5 0v8.3a4.5 4.5 0 105 0zM12 9v8" /></svg>
);
export const Lock = ({ size = 28, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 018 0v3M12 15v1.5" /></svg>
);
export const Bars = ({ size = 28, color = "currentColor", style }: P) => (
  <svg {...base(size, color, style)}><path d="M4 3.5v15A1.5 1.5 0 005.5 20H21M9 16v-3M13.5 16V7M18 16v-6" /></svg>
);
