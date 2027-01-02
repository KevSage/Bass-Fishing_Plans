// src/features/insights/topics.ts — the ten things Patterns can look at, in the boards' order (P1).
import type { Dim } from "@/lib/insights/engine";

export const DIM_META: Record<Dim, { group: string; title: string; chip: string }> = {
  lure: { group: "What I threw", title: "Lure", chip: "Lure" },
  color: { group: "What I threw", title: "Color", chip: "Color" },
  technique: { group: "What I threw", title: "Technique", chip: "Technique" },
  water: { group: "Conditions", title: "Water temperature", chip: "Water temp" },
  air: { group: "Conditions", title: "Air temperature", chip: "Air temp" },
  wind: { group: "Conditions", title: "Wind", chip: "Wind" },
  sky: { group: "Conditions", title: "Sky", chip: "Sky" },
  pressure: { group: "Conditions", title: "Pressure", chip: "Pressure" },
  time: { group: "When & how big", title: "Time of day", chip: "Time of day" },
  weight: { group: "When & how big", title: "Weight", chip: "Weight" },
};
export const TOPIC_GROUPS: { title: string; dims: Dim[] }[] = [
  { title: "What I threw", dims: ["lure", "color", "technique"] },
  { title: "Conditions", dims: ["water", "air", "wind", "sky", "pressure"] },
  { title: "When & how big", dims: ["time", "weight"] },
];
export const CONDITIONS: Dim[] = ["water", "air", "pressure", "wind", "sky"];
