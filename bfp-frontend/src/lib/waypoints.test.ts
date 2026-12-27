import { beforeEach, describe, expect, it } from "vitest";
import { __getStateForTests, __setStateForTests, applyChanges, applyResults, getWaypoints, type Waypoint } from "./waypoints";

function wp(id: string, t: string, extra: Partial<Waypoint> = {}): Waypoint {
  return {
    id, lat: 33.97, lng: -84.38, name: id, category: "dock", tags: [], note: null, source: "manual",
    source_id: null, import_id: null, session_id: null, lake_type: "unidentified", lake_id: null, lake_name: null,
    depth_ft: null, depth_source: null, observed_at: t, client_updated_at: t, deleted: false, ...extra,
  };
}

const T1 = "2027-01-01T10:00:00.000Z";
const T2 = "2027-01-01T10:05:00.000Z";
const T3 = "2027-01-01T10:09:00.000Z";

describe("waypoint sync merge", () => {
  beforeEach(() => __setStateForTests({ items: {}, pending: [], since: null, targetId: null }));

  it("created: clears pending and takes the lake the server matched", () => {
    __setStateForTests({ items: { a: wp("a", T1) }, pending: ["a"], since: null, targetId: null });
    applyResults([{ id: "a", result: "created", waypoint: wp("a", T1, { lake_type: "usgs", lake_id: "34973819", lake_name: "Bull Sluice Lake" }) }],
      new Map([["a", T1]]));
    const s = __getStateForTests();
    expect(s.pending).toEqual([]);
    expect(s.items.a.lake_name).toBe("Bull Sluice Lake");
  });

  it("an edit made during the request stays pending", () => {
    __setStateForTests({ items: { a: wp("a", T2, { name: "renamed" }) }, pending: ["a"], since: null, targetId: null });
    applyResults([{ id: "a", result: "created", waypoint: wp("a", T1) }], new Map([["a", T1]]));
    const s = __getStateForTests();
    expect(s.pending).toEqual(["a"]);
    expect(s.items.a.name).toBe("renamed");
  });

  it("stale: the server's newer version wins; a server delete removes it and clears the target", () => {
    __setStateForTests({ items: { a: wp("a", T1), b: wp("b", T1) }, pending: ["a", "b"], since: null, targetId: "b" });
    applyResults([
      { id: "a", result: "stale", waypoint: wp("a", T3, { name: "from other phone" }) },
      { id: "b", result: "stale", waypoint: wp("b", T3, { deleted: true }) },
    ], new Map([["a", T1], ["b", T1]]));
    const s = __getStateForTests();
    expect(s.items.a.name).toBe("from other phone");
    expect(s.items.b).toBeUndefined();
    expect(s.targetId).toBeNull();
    expect(s.pending).toEqual([]);
  });

  it("merged import: local copy replaced by the existing one, target follows", () => {
    __setStateForTests({ items: { tmp: wp("tmp", T1, { source: "import", source_id: "gpx:x:1" }) }, pending: ["tmp"], since: null, targetId: "tmp" });
    applyResults([{ id: "tmp", result: "merged", waypoint: wp("orig", T1, { source: "import", source_id: "gpx:x:1" }) }], new Map([["tmp", T1]]));
    const s = __getStateForTests();
    expect(Object.keys(s.items)).toEqual(["orig"]);
    expect(s.targetId).toBe("orig");
  });

  it("deleted result drops the tombstone; rejected is kept and flagged, not retried", () => {
    __setStateForTests({ items: { a: wp("a", T2, { deleted: true }), b: wp("b", T1) }, pending: ["a", "b"], since: null, targetId: null });
    applyResults([{ id: "a", result: "deleted" }, { id: "b", result: "rejected", error: "lat/lng out of range" }],
      new Map([["a", T2], ["b", T1]]));
    const s = __getStateForTests();
    expect(s.items.a).toBeUndefined();
    expect(s.items.b.rejected).toBe("lat/lng out of range");
    expect(s.pending).toEqual([]);
  });

  it("changes from other devices: add, update, delete; never overwrite a newer pending local edit", () => {
    __setStateForTests({
      items: { a: wp("a", T1), b: wp("b", T3, { name: "mine, newer" }), c: wp("c", T1) },
      pending: ["b"], since: 1, targetId: "c",
    });
    applyChanges([
      wp("a", T2, { name: "edited elsewhere" }),
      wp("b", T2, { name: "older remote" }),
      wp("c", T2, { deleted: true }),
      wp("d", T2, { name: "new elsewhere" }),
    ]);
    const s = __getStateForTests();
    expect(s.items.a.name).toBe("edited elsewhere");
    expect(s.items.b.name).toBe("mine, newer");
    expect(s.pending).toEqual(["b"]);
    expect(s.items.c).toBeUndefined();
    expect(s.targetId).toBeNull();
    expect(s.items.d.name).toBe("new elsewhere");
  });

  it("snapshot hides deleted points and resolves the target", () => {
    __setStateForTests({ items: { a: wp("a", T1), b: wp("b", T2, { deleted: true }) }, pending: ["b"], since: null, targetId: "a" });
    const snap = getWaypoints();
    expect(snap.waypoints.map((w) => w.id)).toEqual(["a"]);
    expect(snap.target?.id).toBe("a");
    expect(snap.pending).toBe(1);
  });
});
