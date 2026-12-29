// src/components/PlanGenerationLoader.tsx
//
// While a plan is generated: calm and honest (Kevin, Dec 27 2026). It names the steps that
// really happen, without pretending to know which one is running or counting through
// invented "telemetry"; no fake progress bar. It ends when the plan arrives (the caller
// swaps it out); after 45 s it says so plainly instead of making things up.

import { useEffect, useState } from "react";
import { MapOrb } from "@/components/MapOrb";

interface PlanGenerationLoaderProps {
  lakeName: string;
  /** Kept for compatibility; the loader never ends the wait itself. */
  onComplete?: () => void;
}

const STEPS = [
  "Reading the forecast and today's conditions",
  "Choosing targets and lures for the season",
  "Writing your plan",
];

export function PlanGenerationLoader({ lakeName }: PlanGenerationLoaderProps) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 45000);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="c2" role="status" aria-live="polite"
      style={{ position: "fixed", inset: 0, zIndex: 4000, display: "grid", placeItems: "center", padding: 24 }}>
      <div style={{ maxWidth: 360, width: "100%", textAlign: "center", display: "grid", gap: 18, justifyItems: "center" }}>
        <MapOrb size={64} active />
        <div>
          <div className="c2-sheet__title" style={{ margin: 0 }}>Building your plan</div>
          <div className="c2-muted">{lakeName}</div>
        </div>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8, textAlign: "left" }}>
          {STEPS.map((s) => (
            <li key={s} className="c2-muted" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <span style={{ width: 6, height: 6, borderRadius: 3, background: "var(--blue)", flex: "0 0 auto" }} />{s}
            </li>
          ))}
        </ul>
        <p className="c2-caption" style={{ margin: 0 }}>
          {slow ? "Still working. The plan writer is slower than usual right now." : "Usually 15–30 seconds."}
        </p>
      </div>
    </div>
  );
}

export default PlanGenerationLoader;
