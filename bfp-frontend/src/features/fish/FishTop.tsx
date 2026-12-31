// src/features/fish/FishTop.tsx
//
// Fish mode top bar (Dec 31 2026, ChatGPT Fish boards 01, 07, 18): the lake name and the
// "● Fishing 1 h 41 m ⌄" row, which opens Trip controls (it never ends the trip itself). •••
// opens other parts of the app while the trip keeps recording. Preview says so and records nothing.

import { ChevronDown, More } from "@/design/icons";
import { fishingTime } from "./fish-view";
import { setFishSheet } from "./fish-ui";

export type ViewMode = "instruments" | "hybrid" | "map";

export function FishTop({ lakeName, status, preview, fishingSeconds }: {
  lakeName: string; status: "active" | "paused"; preview: boolean; fishingSeconds: number;
}) {
  const state = preview ? "Preview" : status === "paused" ? "Paused" : "Fishing";
  const tone = preview ? "is-preview" : status === "paused" ? "is-paused" : "is-on";
  return (
    <div className="c2 c2-fish-top">
      <div className="c2-fish-top__text">
        <h1 className="c2-fish-top__lake">{lakeName}</h1>
        {preview ? (
          <div className={`c2-fish-top__status ${tone}`} role="status"><span className="c2-fish-top__dot" /><strong>{state}</strong><span>Recording off</span></div>
        ) : (
          <button className={`c2-fish-top__status ${tone}`} onClick={() => setFishSheet("trip")}
            aria-label={`${state}, ${fishingTime(fishingSeconds)}. Trip controls`} aria-haspopup="dialog">
            <span className="c2-fish-top__dot" /><strong>{state}</strong><span>{fishingTime(fishingSeconds).replace(/(\d)([hms])/g, "$1 $2")}</span>
            <ChevronDown size={18} />
          </button>
        )}
      </div>
      <button className="c2-fish-top__more" onClick={() => setFishSheet("goto")} aria-label="More"><More /></button>
    </div>
  );
}
