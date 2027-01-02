// src/features/fish/FishTop.tsx
//
// Fish mode's header (Jan 1 2027, ChatGPT Fish and Waters boards 01–13): leave Fish with the trip
// still running (the chevron), the lake and one status, the timer (opens trip controls, never ends
// the trip itself), and Locate. A preview says it records nothing and offers Fit lake instead.

import { ChevronDown, Crosshair, Frame } from "@/design/icons";
import { fishingTime } from "./fish-view";
import { setFishSheet } from "./fish-ui";

export type FishStatus = { text: string; tone: "live" | "preview" | "warn" };

export function FishTop({ lakeName, status, preview, seconds, following, onLeave, onLocate, onFit }: {
  lakeName: string; status: FishStatus; preview: boolean; seconds: number; following: boolean;
  onLeave: () => void; onLocate: () => void; onFit: () => void;
}) {
  const time = fishingTime(seconds);
  return (
    <header className="c2 c2-fish-top">
      <button className="c2-fish-top__leave" onClick={onLeave} aria-label={preview ? "Leave the preview open and go to Explore" : "Leave Fish. Your trip keeps recording"}>
        <ChevronDown size={26} />
      </button>
      <div className="c2-fish-top__text">
        <h1 className={`c2-fish-top__lake${lakeName.length > 18 ? " is-long" : ""}`}>{lakeName}</h1>
        <div className={`c2-fish-top__status is-${status.tone}`} role="status"><span className="c2-fish-top__dot" />{status.text}</div>
      </div>
      {preview ? <span className="c2-fish-top__norec">No recording</span> : (
        <button className="c2-fish-top__timer" onClick={() => setFishSheet("trip")} aria-haspopup="dialog" aria-label={`${time} fished. Trip controls`}>
          {time}<ChevronDown size={18} color="var(--muted)" />
        </button>
      )}
      {preview
        ? <button className="c2-fish-top__btn" onClick={onFit} aria-label="Fit lake"><Frame size={26} /></button>
        : <button className={`c2-fish-top__btn${following ? " is-on" : ""}`} onClick={onLocate} aria-pressed={following} aria-label="Locate me and follow"><Crosshair size={26} /></button>}
    </header>
  );
}
