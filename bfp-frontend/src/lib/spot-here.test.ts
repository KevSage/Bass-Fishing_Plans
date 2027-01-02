import { describe, expect, it } from "vitest";
import { guideOnTrip, spotOnWater, tripOf, type Trip } from "./spot-here";
import type { Waypoint } from "./waypoints";

const wp = (o: Partial<Waypoint>) => ({ id: "w", lat: 33.69, lng: -83.93, name: "Waypoint 2", lake_name: null, session_id: null, ...o }) as Waypoint;
const reservoir: Trip = { key: "preview:5", sessionId: null, lakeName: "Hard Labor Creek Reservoir", ring: null, at: { lat: 33.696, lng: -83.636 } };
const parkers = wp({ lake_name: "Parkers Lake" });

describe("spots on this water", () => {
  it("leaves out other lakes' spots, whether or not there's a position", () => {
    expect(spotOnWater(parkers, reservoir)).toBe(false);
    expect(spotOnWater(parkers, { ...reservoir, at: null })).toBe(false);
    // the state park's lake is a different lake, however close
    expect(spotOnWater(wp({ lake_name: "Hard Labor Creek Lake", lat: 33.696, lng: -83.636 }), reservoir)).toBe(false);
  });
  it("goes by name, by trip, by shoreline, and by distance for a spot with no lake yet", () => {
    expect(spotOnWater(wp({ lake_name: "hard labor creek reservoir" }), reservoir)).toBe(true);
    expect(spotOnWater(wp({ session_id: "t1", lake_name: "Parkers Lake" }), { ...reservoir, sessionId: "t1" })).toBe(true);
    const ring = [{ lat: 33, lng: -84 }, { lat: 34, lng: -84 }, { lat: 34, lng: -83 }, { lat: 33, lng: -83 }];
    expect(spotOnWater(wp({}), { ...reservoir, ring })).toBe(true);
    expect(spotOnWater(wp({ lat: 33.697 , lng: -83.637 }), reservoir)).toBe(true);
    expect(spotOnWater(wp({}), reservoir)).toBe(false);
    expect(spotOnWater(wp({}), { ...reservoir, at: null })).toBeNull();
  });
  it("gives each preview its own visit, and never matches spots by the shared preview id", () => {
    const s = { id: "preview", preview: true, startedAt: 5, identity: { lakeType: "known", lakeName: "Fox Lake" }, lastFix: null };
    expect(tripOf(s)).toMatchObject({ key: "preview:5", sessionId: null, lakeName: "Fox Lake" });
    expect(tripOf({ ...s, startedAt: 9 }).key).toBe("preview:9");
  });
});

describe("the Cast Guide target on a trip", () => {
  it("drops one left on the phone from another lake", () => expect(guideOnTrip(parkers, null, reservoir)).toBe("clear"));
  it("drops one from an earlier trip, even on the same lake", () =>
    expect(guideOnTrip(wp({ lake_name: "Hard Labor Creek Reservoir" }), "preview:1", reservoir)).toBe("clear"));
  it("keeps the one started on this trip wherever it is, so it survives a restart", () =>
    expect(guideOnTrip(parkers, "preview:5", reservoir)).toBe("keep"));
  it("carries in one picked beforehand on this lake", () =>
    expect(guideOnTrip(wp({ lake_name: "Hard Labor Creek Reservoir" }), null, reservoir)).toBe("adopt"));
  it("waits for a position when nothing else can tell", () => expect(guideOnTrip(wp({}), null, { ...reservoir, at: null })).toBe("wait"));
});
