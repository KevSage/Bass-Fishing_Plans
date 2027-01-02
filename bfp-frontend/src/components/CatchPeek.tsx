// src/components/CatchPeek.tsx
//
// The catch under your finger: shown while a pin is held, gone when it's let go (lib/pin-hold.ts). It
// only shows; opening, editing and sharing a catch happen in Catches, the lake drawer and Insights.

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { formatCatchTime, formatLureName, getSpeciesLabel, type CatchEntry } from "@/components/CatchLog";
import { useCatchMedia } from "@/features/highlights/CatchMedia";
import { sizeText } from "@/lib/bag";

type Peek = { entry: CatchEntry; x: number; y: number } | null;
let peek: Peek = null;
const listeners = new Set<() => void>();
export function showCatchPeek(entry: CatchEntry | null, at?: { x: number; y: number }) {
  peek = entry && at ? { entry, ...at } : null;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); if (!listeners.size) peek = null; }; };

export function CatchPeekHost() {
  const p = useSyncExternalStore(subscribe, () => peek, () => peek);
  return p ? createPortal(<Card key={p.entry.id} {...p} />, document.body) : null;
}

function Card({ entry, y }: NonNullable<Peek>) {
  const media = useCatchMedia(entry.source === "demo" ? null : entry.id, entry.clientId, entry.imageData || entry.photoUrl || null);
  const first = media.slides.find((s) => s.image);
  const title = [getSpeciesLabel(entry.species), sizeText(entry)].filter(Boolean).join(" · ");
  const day = new Date(entry.caughtAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const more = media.slides.length - 1;
  // Clear of the finger: above it on the lower half of the screen, below it on the upper half
  const H = window.innerHeight, above = y > H / 2;
  const room = Math.round((above ? y : H - y) - 48);
  return (
    <div className="c2 c2-peek" role="status" style={{ ...(above ? { bottom: H - y + 36 } : { top: y + 36 }), maxHeight: `calc(${room}px - env(safe-area-inset-${above ? "top" : "bottom"}, 0px))` }}>
      {first?.image && <div className="c2-peek__pic"><img src={first.image} alt="" />{first.kind === "video" && <i aria-hidden>▶</i>}{more > 0 && <span>+{more}</span>}</div>}
      <div className="c2-peek__text">
        <strong>{title}</strong>
        <span>{[day, formatCatchTime(entry.caughtAt), entry.lure ? formatLureName(entry.lure) : null].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
  );
}
