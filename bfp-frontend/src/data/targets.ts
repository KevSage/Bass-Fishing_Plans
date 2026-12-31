// src/data/targets.ts
//
// The Targets library: the 18 places bass relate to that Clarity plans name (the same list
// as apps/api/app/canon/target_definitions.py). Facts (seasons, depth, wind/light, which
// lures suit it, sources) come from the researched knowledge (targets-knowledge.json, made
// by scripts/export-targets.py); the words below explain them for anglers. Photos are
// generic examples (public/images/targets, Dec 30 2026), never a picture of your water.

import type { CSSProperties } from "react";
import knowledge from "./targets-knowledge.json";

export type Season = "winter" | "prespawn" | "spawn" | "postspawn" | "summer" | "fall";
export type Rating = "strong" | "conditional" | "avoid" | "unknown";

export type TargetPhoto = {
  src: string;
  alt: string;
  /** Subject centre (fractions), used to crop strips and cards around it. */
  focus: { x: number; y: number };
  view: "above" | "below" | "split";
};

export type TargetEntry = {
  id: string;
  name: string;
  /** One line: what it is. */
  what: string;
  /** Why bass use it. */
  why: string;
  /** How to fish it (short, general; a plan gives the exact presentation). */
  how: string[];
  /** How to find it: map, sonar, from the bank. */
  find: string[];
  photo: TargetPhoto;
  /** Another kind of the same target, shown on its page (offshore points → secondary points). */
  also?: { name: string; what: string; photo: TargetPhoto };
  /** Fishable from the bank (target_definitions bank_friendly). */
  bank: boolean;
  seasons: Record<Season, Rating>;
  depthFt: [number, number] | null;
  wind: Record<string, number>;
  light: Record<string, number>;
  lures: string[];
  sources: { id: string; url: string }[];
};

type Know = { seasons: Record<Season, Rating>; depth_ft: [number, number] | null; wind: Record<string, number>;
  light: Record<string, number>; lures: string[]; sources: { id: string; url: string }[] };
const K = knowledge as unknown as Record<string, Know>;

const photo = (id: string, alt: string, x: number, y: number, view: TargetPhoto["view"]): TargetPhoto =>
  ({ src: `/images/targets/${id}.webp`, alt, focus: { x, y }, view });

type Copy = Omit<TargetEntry, "id" | "seasons" | "depthFt" | "wind" | "light" | "lures" | "sources">;

const COPY: Record<string, Copy> = {
  depth_breaks: {
    name: "Depth breaks", bank: true,
    what: "Any place the bottom drops from shallow to noticeably deeper water.",
    why: "Bass move up and down a break instead of travelling across open water, so the edge is where they stop to feed and rest, especially as water warms in spring and cools in fall.",
    how: ["Cast past the edge and bring the bait back along the lip.", "If you lose bottom contact, angle closer to the shelf.", "Fish the top of the break first, then the deep side."],
    find: ["On the map, look where depth lines bunch together.", "On sonar, the bottom line steps down sharply.", "From the bank, the water colour turns darker a short cast out."],
    photo: photo("depth_breaks", "An underwater rock shelf drops abruptly from a sunlit flat into deeper green water.", 0.53, 0.43, "below"),
  },
  riprap: {
    name: "Riprap", bank: true,
    what: "Banks of broken rock laid along dams, causeways, bridges and roads.",
    why: "Rock warms in the sun and holds crawfish and baitfish. Big bass use it in late winter and prespawn, and a breeze on rock makes it better.",
    how: ["Cast parallel to the rocks so the bait stays in the strike zone.", "Let crankbaits bump the rock and pause when they deflect.", "In the afternoon, fish the side that has had sun."],
    find: ["Look along dams, bridges and road crossings.", "On satellite view, riprap shows as a straight grey edge.", "The best stretches run close to deep water."],
    photo: photo("riprap", "Small angular stones form a continuous sloping bank along the waterline.", 0.61, 0.46, "above"),
  },
  laydowns: {
    name: "Laydowns", bank: true,
    what: "Trees that have fallen from the bank into the water.",
    why: "Wood gives bass shade and an ambush point. It's often the first cover they reach on the way to spawning areas, and it holds fish in shallow shade in summer.",
    how: ["Fish the outside branches first, then work toward the trunk.", "Pitch a jig or Texas rig into the gaps.", "Older laydowns that reach out into deeper water are usually best."],
    find: ["Scan steep banks after storms or high water.", "Look for trees lying perpendicular to the bank.", "On sonar, branches show as spiky returns near the bank."],
    photo: photo("laydowns", "A fallen tree stretches out from the right bank with its branches dipping into the lake.", 0.57, 0.52, "above"),
  },
  brush_piles: {
    name: "Brush piles", bank: true,
    what: "Sunken brush or cut trees on the bottom, often placed by anglers or wildlife agencies.",
    why: "A brush pile is the only cover in an open area, so it concentrates fish. Bass use shallow brush in spring and deeper brush in summer and winter.",
    how: ["Make long casts past the pile and work back over it.", "Keep the bait in the branches; bites often come as it comes free.", "Make several casts from different angles before moving on."],
    find: ["On sonar, brush shows as a clump rising off the bottom.", "Check near docks, points and channel edges.", "Many states publish fish attractor maps."],
    photo: photo("brush_piles", "A tangle of submerged logs and branches rests on an otherwise open lake bottom.", 0.61, 0.51, "below"),
  },
  channel_swings: {
    name: "Channel swings", bank: true,
    what: "Where an old creek or river channel bends close to a bank or point.",
    why: "The channel gives bass fast access to deep water. When a cold front hits, fish pull off nearby flats to these bends, and they stage here in fall before moving to the main lake.",
    how: ["Fish the steep outside bend where the channel swings in.", "Work the flat inside edge when fish are active.", "Slow down after a front; keep the bait near the bottom."],
    find: ["On the map, look where a creek channel line touches the bank.", "On sonar, the bottom drops quickly on one side.", "From the bank, look for a steep bank across from a flat one."],
    photo: photo("channel_swings", "A submerged channel bends between a broad flat inside bank and a steep clay slope on the outside.", 0.65, 0.48, "below"),
  },
  creek_channels: {
    name: "Creek channels", bank: false,
    what: "Old creek beds on the lake bottom, winding from deep water up into coves.",
    why: "Bass follow channels like highways between deep water and the shallows, and some stay in them all winter. Bends with brush or rock are the best stops.",
    how: ["Follow the channel edge and fish the bends hardest.", "Drag a bottom bait along the lip.", "In fall, follow the bait up the channel into the creek."],
    find: ["On the map, follow the deeper line running up a cove.", "On sonar, look for a U-shaped dip in the bottom.", "Channels meet points and flats at the mouths of coves."],
    photo: photo("creek_channels", "A dark winding creek bed cuts through the gently sloping lake bottom.", 0.62, 0.48, "below"),
  },
  current_breaks: {
    name: "Current breaks", bank: true,
    what: "Anything that blocks moving water, leaving a calm pocket behind it.",
    why: "In river-run lakes and below dams, bass sit out of the current behind pillars, boulders, points and laydowns and ambush bait that washes past. Some spots turn on only when the dam starts generating.",
    how: ["Cast upstream and let the bait swing into the calm pocket.", "Work the seam where fast water meets slow water.", "Check generation times: moving water is often when they eat."],
    find: ["Look below dams, around bridge pillars and on river bends.", "Watch the surface for a seam line or a slick.", "Only lakes with real current have these."],
    photo: photo("current_breaks", "A seam of ripples separates the slow current from a smooth pocket of water behind a concrete pier below a dam.", 0.61, 0.51, "above"),
  },
  deep_offshore_structure: {
    name: "Deep offshore structure", bank: false,
    what: "Humps, ledges, deep points and roadbeds well away from the bank.",
    why: "In summer and winter many bass live offshore, where water is most stable. Clearer water and later summer make ledges especially good.",
    how: ["Find the fish on sonar before you cast.", "Use deep cranks, football jigs or Carolina rigs on the top and edges.", "Position the boat so you cast up onto the structure."],
    find: ["On the map, look for rings of contour lines in open water.", "On sonar, watch for the bottom rising and for bait or fish on it.", "Needs a boat; this is not bank water."],
    photo: photo("deep_offshore_structure", "A rounded hump rises from a dark basin into shafts of sunlight.", 0.61, 0.41, "below"),
  },
  docks: {
    name: "Docks", bank: true,
    what: "Boat docks, piers and boathouses.",
    why: "Docks give shade and often have brush underneath. In spring, black floats warm the water around them, and after the spawn bass use the overhead cover to recover.",
    how: ["Skip or pitch into the shade under the deck.", "Hit the corner posts and the shady side first.", "Bright sun pushes bass deeper under the dock."],
    find: ["Docks with deeper water at the end are usually best.", "Look for docks near channel swings or points.", "From the bank, fish public piers and the dock edges you can reach."],
    photo: photo("docks", "A wooden dock extends from a wooded bank and casts a broad patch of shade between its pilings.", 0.56, 0.51, "above"),
  },
  flats: {
    name: "Flats", bank: true,
    what: "Wide shallow areas with a fairly even bottom.",
    why: "Bass spawn on sunny, protected flats in the backs of creeks and bays, and return to them in fall when the water reaches the low 60s. A cold front pushes them off to nearby channel swings.",
    how: ["Cover water with moving baits to find active fish.", "In prespawn, fish the outside edge, not the flat itself.", "Low light is best; slow down after a front."],
    find: ["Look in the backs of creeks and coves.", "On the map, wide spaces between contour lines are flat.", "Flats next to deeper water hold more fish."],
    photo: photo("flats", "Sunlight reveals a broad shallow bottom beneath the calm water of a sheltered cove.", 0.56, 0.54, "above"),
  },
  grass_edges: {
    name: "Grass edges", bank: true,
    what: "The line where underwater or emergent grass meets open water.",
    why: "The outside edge of a deep grass line is a summer highway for bass. In low light they cruise the edge to feed.",
    how: ["Run baits along the outside edge, parallel to it.", "Rip a lipless or swim jig free when it ticks the grass.", "Fish holes and points along the line."],
    find: ["From the bank, grass tops show as darker water or surface patches.", "On sonar, grass shows as a fuzzy layer above the bottom.", "Only lakes with grass have these."],
    photo: photo("grass_edges", "A view across the waterline shows dense submerged grass ending beside deeper open water in a wooded cove.", 0.54, 0.46, "split"),
  },
  hard_bottom_transitions: {
    name: "Hard-bottom transitions", bank: true,
    what: "Where a soft mud bottom changes to gravel, rock or shell.",
    why: "Hard bottom forms where current is strongest and holds crawfish. Shell beds near old river channels and on bars are prime summer spots.",
    how: ["Drag a bait slowly across the change.", "Feel for the bottom turning from soft to crunchy.", "Make several passes once you find the hard spot."],
    find: ["On sonar, hard bottom gives a thicker, brighter bottom line.", "Feel it through the rod with a weighted bait.", "Look near channels, bars and points with current."],
    photo: photo("hard_bottom_transitions", "A distinct curving seam separates smooth mud on the left from gravel and rounded stones on the right.", 0.52, 0.5, "below"),
  },
  isolated_cover: {
    name: "Isolated cover", bank: true,
    what: "One piece of cover on its own: a lone stump, bush, rock or tree.",
    why: "When it's the only cover around, it gathers fish. Prespawn bass stage on isolated cover in front of spawning banks.",
    how: ["Make your first cast count: the best fish is often there.", "Hit it from more than one angle.", "Fish the shady side and the side facing deeper water."],
    find: ["Look along otherwise bare banks and flats.", "On sonar or side imaging, watch for single objects.", "Low water exposes stumps you can remember."],
    photo: photo("isolated_cover", "A low weathered stump stands alone in open water off a grassy bank.", 0.64, 0.48, "above"),
  },
  offshore_points: {
    name: "Offshore points", bank: false,
    what: "Points that run from the bank out into deep water, on the main lake or in creek arms.",
    why: "Points are stops on the way between deep water and the shallows. Bass use deep points in winter, move from secondary to main-lake points after the spawn, and hold on point edges in summer.",
    how: ["Fish the tip and the sides where the point drops off.", "Work from shallow to deep to find the depth fish are using.", "Wind blowing onto a point often turns it on."],
    find: ["On the map, contour lines bend out into the lake.", "On sonar, follow the ridge as it tapers off.", "Secondary points (inside creek arms) are often bank-reachable."],
    photo: photo("offshore_points", "A gravel ridge extends from a wooded point and tapers into deeper open water.", 0.62, 0.52, "split"),
    also: {
      name: "Secondary points", what: "Smaller points inside creek arms and coves, often the first stop after the spawn.",
      photo: photo("secondary_points", "A low wooded point slopes into a sheltered creek arm with water curving behind it.", 0.58, 0.49, "above"),
    },
  },
  shaded_banks: {
    name: "Shaded banks", bank: true,
    what: "Banks where trees or bluffs throw shade on the water.",
    why: "In heat and bright sun, bass tuck into shade to stay cool and hide. In cold weather they want sun instead.",
    how: ["Cast tight to the shade line and into the dark water.", "Fish shade early and late, then deeper shade at midday.", "Skip under overhanging branches."],
    find: ["Look for the bank opposite the sun.", "Overhanging trees, bluffs and docks all make shade.", "Best on bright, hot days."],
    photo: photo("shaded_banks", "A sharp line separates the dark water under overhanging trees from the bright sunlit water along the bank.", 0.57, 0.57, "above"),
  },
  standing_timber: {
    name: "Standing timber", bank: true,
    what: "Dead trees still standing in the water, left when the lake was flooded.",
    why: "Tall timber on clear lakes holds bass offshore in summer. Branches and fallen pieces usually hold more fish than bare trunks.",
    how: ["Fish the trees on the edge of the timber first.", "Work baits down the trunk and through the branches.", "Use heavier line; timber eats tackle."],
    find: ["Trunks breaking the surface show where it is.", "On sonar, timber shows as tall vertical lines.", "Often along old creek channels."],
    photo: photo("standing_timber", "Bare trunks rise through deep green water and break the surface against a wooded hillside.", 0.66, 0.41, "split"),
  },
  transitions: {
    name: "Transitions", bank: true,
    what: "Where the bank or bottom changes type: clay to rock, steep to flat.",
    why: "Changes in bank type concentrate bass moving between seasonal spots in spring and fall.",
    how: ["Fish the change point itself hardest.", "Slow down where two kinds of bank meet.", "Note which side the bites come from."],
    find: ["Watch the bank as you move: colour and rock size change.", "A steep bank flattening out is a transition.", "On sonar, the bottom hardness changes."],
    photo: photo("transitions", "Exposed red clay meets a slope of broken rock at the waterline.", 0.46, 0.58, "above"),
  },
  wind_blown_banks: {
    name: "Wind-blown banks", bank: true,
    what: "Banks taking a steady wind and waves.",
    why: "Wind pushes plankton, then baitfish, then bass. In prespawn it mixes in warmer water. Too much wind on clay muddies it up, and spawning fish avoid rough water.",
    how: ["Fish moving baits along the windy bank.", "Cast with the wind or across it.", "Best around 10 to 15 mph; too rough is harder."],
    find: ["Check the wind direction and fish the bank it blows into.", "Points and rock banks on the windy side are best.", "Needs at least a steady breeze."],
    photo: photo("wind_blown_banks", "Choppy waves break in a line of white foam against a bank of windblown grass.", 0.61, 0.56, "above"),
  },
};

export const TARGETS: TargetEntry[] = Object.entries(COPY).map(([id, c]) => {
  const k = K[id];
  return {
    id, ...c,
    seasons: k?.seasons ?? { winter: "unknown", prespawn: "unknown", spawn: "unknown", postspawn: "unknown", summer: "unknown", fall: "unknown" },
    depthFt: k?.depth_ft ?? null, wind: k?.wind ?? {}, light: k?.light ?? {}, lures: k?.lures ?? [], sources: k?.sources ?? [],
  };
});
export const TARGET_BY_ID: Record<string, TargetEntry> = Object.fromEntries(TARGETS.map((t) => [t.id, t]));

/** Older or alternative names plans use (target_definitions REMOVED_TARGETS). */
const ALIASES: Record<string, string> = {
  "chunk rock banks": "riprap", "rock": "riprap", "points": "offshore_points", "main lake points": "offshore_points",
  "secondary points": "offshore_points", "wind blown points": "offshore_points", "grass lines": "grass_edges",
  "edges of vegetation": "grass_edges", "vegetation": "grass_edges", "shallow flats": "flats", "flats adjacent to deep water": "flats",
  "spawning pockets": "flats", "shallow warm pockets": "flats", "pockets": "flats", "docks and man made structure": "docks",
  "deep docks": "docks", "first depth break": "depth_breaks", "breaks": "depth_breaks", "drop offs": "depth_breaks",
  "ledges": "depth_breaks", "steeper breaks": "depth_breaks", "inside turns": "channel_swings", "outside bends": "channel_swings",
  "channel bends": "channel_swings", "current seams": "current_breaks", "current influenced areas": "current_breaks",
  "eddies": "current_breaks", "humps": "deep_offshore_structure", "saddles": "deep_offshore_structure",
  "roadbeds": "deep_offshore_structure", "main lake structure": "deep_offshore_structure", "mid lake structure": "deep_offshore_structure",
  "basin adjacent structure": "deep_offshore_structure", "shade lines and shadow edges": "shaded_banks", "timber": "standing_timber",
  "stumps": "isolated_cover",
};
const norm = (s: string) => s.toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
const BY_NAME: Record<string, string> = Object.fromEntries(TARGETS.flatMap((t) => [[norm(t.name), t.id], [norm(t.id), t.id]]));

/** A plan's target words ("Channel swings", "first depth break") → the library entry, or null. */
export function targetFor(name: string | null | undefined): TargetEntry | null {
  if (!name) return null;
  const n = norm(name);
  const id = BY_NAME[n] || ALIASES[n] || BY_NAME[n.replace(/s$/, "")] || BY_NAME[n + "s"];
  return id ? TARGET_BY_ID[id] : null;
}

/** The photo for a plan's target: secondary points get their own picture. */
export function photoFor(name: string | null | undefined): TargetPhoto | null {
  const t = targetFor(name);
  if (!t) return null;
  if (t.also && name && /secondary/i.test(name)) return t.also.photo;
  return t.photo;
}

/** The target's contour icon (ChatGPT's 160×72 tiles, public/images/targets/icons): used wherever a
 *  target is mentioned (plans, Timeline, lists); the full photo is on the target's Library entry. */
export function iconFor(name: string | null | undefined): string | null {
  const t = targetFor(name);
  if (!t) return null;
  const id = t.also && name && /secondary/i.test(name) ? "secondary_points" : t.id;
  return `/images/targets/icons/${id}.svg`;
}

/** CSS background for a photo cropped around its subject. */
export function photoStyle(p: TargetPhoto): CSSProperties {
  return { backgroundImage: `url(${p.src})`, backgroundSize: "cover", backgroundPosition: `${p.focus.x * 100}% ${p.focus.y * 100}%` };
}

export const SEASON_LABEL: Record<Season, string> = {
  winter: "Winter", prespawn: "Prespawn", spawn: "Spawn", postspawn: "Postspawn", summer: "Summer", fall: "Fall",
};
export const RATING_LABEL: Record<Rating, string> = { strong: "Strong", conditional: "At times", avoid: "Rarely", unknown: "Not researched" };

/** "Best in bright sun", "Needs wind": from the researched wind/light scores (−2..+2). */
export function conditionNotes(t: TargetEntry): string[] {
  const out: string[] = [];
  const { bright_sun: sun = 0, low_light: low = 0 } = t.light;
  if (sun >= 2) out.push("Best in bright sun");
  else if (sun === 1) out.push("Better in bright sun");
  if (low >= 1) out.push("Better in low light");
  else if (low < 0) out.push("Weaker in low light");
  const { calm = 0, breezy = 0, windy = 0 } = t.wind;
  if (calm <= -2) out.push("Needs wind");
  else if (breezy > 0 || windy > 0) out.push("Better with wind");
  return out;
}

/** How the Library groups targets (Dec 30 2026 redesign, ChatGPT screen 07). */
export type TargetGroup = "Structure" | "Cover" | "Banks & current";
export const TARGET_GROUPS: TargetGroup[] = ["Structure", "Cover", "Banks & current"];
export const TARGET_GROUP: Record<string, TargetGroup> = {
  offshore_points: "Structure", depth_breaks: "Structure", channel_swings: "Structure", creek_channels: "Structure",
  deep_offshore_structure: "Structure", flats: "Structure", hard_bottom_transitions: "Structure", transitions: "Structure",
  brush_piles: "Cover", laydowns: "Cover", docks: "Cover", grass_edges: "Cover", standing_timber: "Cover", isolated_cover: "Cover",
  riprap: "Banks & current", wind_blown_banks: "Banks & current", shaded_banks: "Banks & current", current_breaks: "Banks & current",
};
