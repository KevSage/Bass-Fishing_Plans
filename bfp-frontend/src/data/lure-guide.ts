// src/data/lure-guide.ts
//
// The Library's lure page splits each lure's catalogue description (data/lures.ts) into the two
// questions anglers ask (Dec 30 2026 Library redesign): when does it shine, and how do I fish it.
// Every sentence comes from that description, shortened; nothing new is claimed here.

export type LureGuide = { when: string; how: string };

export const LURE_GUIDE: Record<string, LureGuide> = {
  shallow_crankbait: {
    when: "Stained water and wind-blown shallows in spring and fall, when bass hold tight to wood, rock or riprap.",
    how: "Grind it steadily so it keeps hitting the bottom and cover. The deflections off objects trigger the strike.",
  },
  mid_crankbait: {
    when: "The 6–12 ft zone around ledges, channel swings and grass lines, especially in pre-spawn and post-spawn, in stained water or wind.",
    how: "Retrieve steadily and add short pauses or speed changes to turn followers into biters.",
  },
  deep_crankbait: {
    when: "Summer and winter, when bass school on offshore ledges, humps and channel bends 15–25 ft down.",
    how: "Make long casts on lighter line and grind it into the bottom to kick up silt and deflect off structure.",
  },
  lipless_crankbait: {
    when: "Covering big flats and submerged grass quickly, from 1 ft down to about 15 ft.",
    how: "Yo-yo it (lift and drop) in cold water; burn it fast in warm water. Rip it free whenever it ticks grass.",
  },
  flat_sided_crankbait: {
    when: "Cold water below 55°F, clear to stained, when bass won't chase aggressive baits.",
    how: "Fish rocky banks, riprap and transitions with a slow-to-medium retrieve and let its tight wobble work.",
  },
  chatterbait: {
    when: "Wind-blown banks and stained water around grass, wood and docks, particularly in pre-spawn.",
    how: "Retrieve steadily, and pulse or flare it when it touches cover.",
  },
  swim_jig: {
    when: "Shallow grass and docks under bright skies or calm conditions, when flashier baits spook fish.",
    how: "Keep it moving with a steady retrieve and gentle rod-tip pulses that flare the skirt.",
  },
  spinnerbait: {
    when: "Windy, cloudy or stained conditions when bass are aggressive, on big flats and wind-blown points.",
    how: "Vary the retrieve from a slow roll along the bottom to burning it just below the surface. Roll it through timber, brush and sparse grass.",
  },
  underspin: {
    when: "Clear, pressured water in winter and summer, when bass suspend around bait balls in open water.",
    how: "A slow, steady retrieve through the middle of the water column or along deep edges.",
  },
  paddle_tail_swimbait: {
    when: "Matching shad, bluegill or perch at any depth, in clear to stained water.",
    how: "Retrieve steadily and let the tail do the work, from buzzing surface grass to slow-rolling deep ledges.",
  },
  jerkbait: {
    when: "Cold water below 50°F and clear water year-round, over points, deep grass edges and bluff walls where bass suspend.",
    how: "Twitch, twitch, pause. The pause is the trigger, so let it hang.",
  },
  blade_bait: {
    when: "Winter, deep holes and deep structure, and windy days when you need a long cast.",
    how: "Short, sharp lifts of the rod tip, then a semi-slack fall. Most bites come on the drop or right as you lift.",
  },
  jighead_minnow: {
    when: "Cold water and pressured deep reservoirs, when bass suspend over small baitfish you can see on sonar.",
    how: "Hold it level and nearly still above the fish, with only a subtle shake or glide.",
  },
  texas_rig: {
    when: "Every season and depth, especially inactive bass holding tight to heavy cover.",
    how: "Drag, hop or pitch it into cover. Peg the weight in heavy cover; leave it free in open water for a natural fall.",
  },
  carolina_rig: {
    when: "Summer and post-spawn, when bass move to offshore flats, long points and shell beds.",
    how: "Drag it sideways with the rod so the weight keeps bottom contact while the bait drifts behind it.",
  },
  football_jig: {
    when: "Deep summer and winter fishing on ledges, humps and gravel points.",
    how: "Drag it slowly across hard bottom so it bangs into rocks and stirs up silt like a crawling crawfish.",
  },
  casting_jig: {
    when: "Around docks, laydowns, brush piles and rocky banks, shallow or deep, especially wood and transitions.",
    how: "Pitch it into cover, then fish it with short hops or a slow drag.",
  },
  shaky_head: {
    when: "Inactive or pressured bass on rock piles, docks and hard bottom, when power techniques fail.",
    how: "Keep it on the bottom and shake the rod tip on semi-slack line so the tail moves but the head stays put.",
  },
  ned_rig: {
    when: "Tough conditions: cold water, high pressure, or any time you need a bite.",
    how: "Do almost nothing: deadstick it, drag it slightly, or make tiny hops.",
  },
  neko_rig: {
    when: "Deep docks, ledges and offshore structure, for deep, neutral fish.",
    how: "Let it fall and stand up on the bottom, then work it a little faster than a plain wacky rig.",
  },
  wacky_rig: {
    when: "Shallow, pressured bass during the spawn and post-spawn, under docks and overhanging trees.",
    how: "Skip it into cover and let it fall on slack line. Most bites come on the first fall.",
  },
  soft_jerkbait: {
    when: "Schooling fish, clear water and grass patches where hard baits would snag.",
    how: "Twitch it to dart and glide near the surface, or let it sink slowly like a dying shad.",
  },
  dropshot: {
    when: "Clear water and pressured fish on deep structure, brush piles and beds, and bass suspended off the bottom.",
    how: "Shake the bait in place without moving the weight, so it stays in the strike zone.",
  },
  walking_bait: {
    when: "Low light, overcast days and chop, over open water, points and clear lakes, and for schooling fish.",
    how: "Walk the dog: rhythmic rod twitches make it zig-zag side to side like a wounded baitfish.",
  },
  buzzbait: {
    when: "Low-light mornings around shallow wood, docks and grass edges, even in muddy water.",
    how: "Retrieve it continuously so it stays on top and keeps up its commotion.",
  },
  whopper_plopper: {
    when: "Calm mornings through heavy chop, when you want to cover water and call big fish up.",
    how: "A straight retrieve; stop it and let it float for a pause near cover.",
  },
  wake_bait: {
    when: "Clear to stained water over shallow flats and grass, when bass are looking up but won't chase a buzzbait.",
    how: "A slow, steady retrieve that bulges the surface into a rolling V wake.",
  },
  hollow_body_frog: {
    when: "Summer and fall, when slop, lily pads and matted vegetation are at their peak.",
    how: "Walk it in place or chug it across the mat. Wait to feel the fish's weight before you set the hook.",
  },
  popping_frog: {
    when: "Stained water or low light, in open pockets of grass and under docks.",
    how: "Pop it slowly through the pockets; skip it under docks or walk it in open water. Use heavy tackle.",
  },
  popper: {
    when: "Calm conditions during the shad spawn or when bream are active near the surface, at pockets, dock corners and laydowns.",
    how: "Twitch it so the cupped face spits water, and keep it in the strike zone.",
  },
};
