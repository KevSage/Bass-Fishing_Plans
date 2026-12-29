// src/data/lure-categories.ts — the lure families anglers choose from (plan builder, old map panel).
// Names are the plan server's lure names (see features/plans/trip.ts serverLureName).

export const LURE_CATEGORIES = [
  {
    name: "Horizontal Reaction",
    lures: [
      "shallow crankbait",
      "mid crankbait",
      "deep crankbait",
      "lipless crankbait",
      "flat-sided crankbait",
      "chatterbait",
      "swim jig",
      "spinnerbait",
      "underspin",
      "paddle tail swimbait",
    ],
  },
  {
    name: "Vertical Reaction",
    lures: ["jerkbait", "blade bait", "jighead minnow"],
  },
  {
    name: "Bottom Contact",
    lures: [
      "texas rig",
      "carolina rig",
      "football jig",
      "casting jig",
      "shaky head",
      "ned rig",
    ],
  },
  {
    name: "Finesse",
    lures: ["neko rig", "wacky rig", "soft jerkbait", "dropshot"],
  },
  {
    name: "Topwater",
    lures: [
      "walking bait",
      "buzzbait",
      "whopper plopper",
      "wake bait",
      "hollow body frog",
      "popping frog",
      "popper",
    ],
  },
];

export type LureCategory = (typeof LURE_CATEGORIES)[number];
