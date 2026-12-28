// src/design/ActivityBadge.tsx
// Activity outlook badge (shared: Lake Home hero, plan shell in Slice 5). A glass
// pill with a glowing orb whose colour and pulse speed follow the level, the
// design from the original plan page. Tapping opens the explanation when a
// handler is given. Reduced-motion users get a steady orb.
import type { CSSProperties } from "react";
import { ACTIVITY_COLOR, ACTIVITY_PULSE } from "@/design/tokens";

export function ActivityBadge({ label, onClick }: { label: string; onClick?: () => void }) {
  const style = { "--activity-color": ACTIVITY_COLOR[label] || "#4A90E2",
    "--activity-pulse": ACTIVITY_PULSE[label] || "2s" } as CSSProperties;
  const inner = (
    <>
      <span className="c2-activity__orb" aria-hidden />
      <span className="c2-activity__text">
        <span className="c2-activity__label">Activity level</span>
        <span className="c2-activity__value">{label}</span>
      </span>
    </>
  );
  return onClick
    ? <button className="c2-activity" style={style} onClick={onClick} aria-label={`Activity level: ${label}. Details`}>{inner}</button>
    : <span className="c2-activity" style={style} role="img" aria-label={`Activity level: ${label}`}>{inner}</span>;
}
