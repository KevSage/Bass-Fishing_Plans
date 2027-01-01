// src/features/fish/FishConditions.tsx
//
// Fish mode's weather tiles open the 2.0 Conditions page for the session's water (Kevin, Jan 1:
// they opened the v1 Live Conditions card). Same page and data as Explore's "Today": Conditions
// Pro, or the Today sheet when the hourly forecast is locked or missing. The spot is taken once,
// when the page opens, so walking the bank doesn't refetch it.

import { useState } from "react";
import { useLakeHome } from "@/lib/lake-home-api";
import { ConditionsPro } from "@/features/conditions/ConditionsPro";
import { TodaySheet } from "@/features/explore/LakeModules";
import { Overlay } from "@/design/Overlay";
import { Close } from "@/design/icons";
import type { SessionIdentity } from "@/lib/session/session-service";

type Props = { identity: SessionIdentity | null; at: { lat: number; lng: number } | null; onClose: () => void };

export function FishConditions({ identity, at, onClose }: Props) {
  const [spot] = useState(at);
  const name = identity?.lakeName || "This water";
  const key = identity?.lakeId ? `${identity.lakeType}:${identity.lakeId}` : spot ? `spot:${spot.lat.toFixed(3)},${spot.lng.toFixed(3)}` : null;
  const home = useLakeHome(key, name, spot?.lat, spot?.lng);

  if (home.data) {
    return home.data.hourly_locked || !home.data.hourly
      ? <Overlay><TodaySheet data={home.data} onClose={onClose} /></Overlay>
      : <ConditionsPro data={home.data} lakeName={name} onClose={onClose} />;
  }
  return (
    <Overlay>
      <div role="dialog" aria-label={`${name} conditions`} className="c2-sheet-backdrop" onClick={onClose}>
        <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="c2-row-between">
            <div className="c2-sheet__title" style={{ margin: 0 }}>{name}</div>
            <button className="c2-icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
          </div>
          <p className="c2-muted" role="status" style={{ margin: "12px 0 4px" }}>
            {home.error ? "Conditions aren't available right now. Check your connection and try again." : "Loading conditions…"}
          </p>
        </div>
      </div>
    </Overlay>
  );
}
