import { describe, expect, it } from "vitest";
import { catalogToWater, officialToWater, outlineRing, pointInRing, resolveTapLocal, tokens } from "@/lib/explore-selection";
import { dragOwner, follow, snap, stops } from "@/lib/sheet-snap";
import type { Water } from "@/lib/my-waters";

const SQ = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }, { lat: 1, lng: 0 }];

describe("tap resolution", () => {
  const saved: Water[] = [{ lake_type: "custom", lake_id: "c1", lake_key: "custom:c1", name: "My Pond",
    outline: [[2, 2], [3, 2], [3, 3], [2, 3]], bbox: [2, 2, 3, 3] }];
  const catalog = [
    { name: "Big Lake", state: "GA", latitude: 0.5, longitude: 0.5, acres: 9000, anchors: SQ, bbox: [0, 0, 1, 1] as [number, number, number, number], catalog_id: "big-lake-ga" },
    { name: "Cove", state: "GA", latitude: 0.5, longitude: 0.5, acres: 40,
      anchors: [{ lat: 0.4, lng: 0.4 }, { lat: 0.4, lng: 0.6 }, { lat: 0.6, lng: 0.6 }, { lat: 0.6, lng: 0.4 }], catalog_id: "cove-ga" },
    { name: "Untraced", state: "GA", latitude: 5, longitude: 5 },
  ];

  it("a saved water's outline wins", () => {
    expect(resolveTapLocal({ lat: 2.5, lng: 2.5 }, saved, catalog)?.lake_key).toBe("custom:c1");
  });
  it("the innermost traced catalog lake", () => {
    expect(resolveTapLocal({ lat: 0.5, lng: 0.5 }, saved, catalog)?.lake_key).toBe("cat:cove-ga");
    expect(resolveTapLocal({ lat: 0.1, lng: 0.1 }, saved, catalog)?.lake_key).toBe("cat:big-lake-ga");
  });
  it("never by name or center point", () => {
    expect(resolveTapLocal({ lat: 5, lng: 5 }, saved, catalog)).toBeNull();
    expect(resolveTapLocal({ lat: 9, lng: 9 }, saved, catalog)).toBeNull();
  });
  it("a saved catalog lake comes back as the saved record", () => {
    const mine: Water = { lake_type: "known", lake_id: "Big Lake", lake_key: "cat:big-lake-ga", name: "Big Lake", is_home: true };
    expect(catalogToWater(catalog[0], [mine])).toBe(mine);
  });
  it("official water: saved record, else a usgs water with its outline", () => {
    const o = { usgsId: "123", name: null, acres: 50, normalPoolFt: null, bbox: [0, 0, 2, 2] as [number, number, number, number], anchors: SQ, islands: [] };
    const w = officialToWater(o, [], { city: "Madison", state: "GA" });
    expect([w.lake_key, w.name, w.lat, w.lng, w.city]).toEqual(["nhd:123", "Unnamed water", 1, 1, "Madison"]);
    expect(outlineRing(w.outline)).toHaveLength(4);
    const mine: Water = { lake_type: "usgs", lake_id: "123", lake_key: "gnis:9", name: "Mine" };
    expect(officialToWater(o, [mine])).toBe(mine);
  });
  it("ring test", () => {
    expect(pointInRing({ lat: 0.5, lng: 0.5 }, SQ)).toBe(true);
    expect(pointInRing({ lat: 1.5, lng: 0.5 }, SQ)).toBe(false);
  });
  it("only the newest tap may write", () => {
    const t = tokens();
    const a = t.next();
    const b = t.next();
    expect([t.current(a), t.current(b)]).toEqual([false, true]);
  });
});

describe("drawer", () => {
  const s = stops(800, 200);       // expanded 0, middle 320, collapsed 600
  it("stops", () => {
    expect(s).toEqual({ expanded: 0, middle: 320, collapsed: 600 });
    expect(stops(400, 380).middle).toBeLessThanOrEqual(stops(400, 380).collapsed);
  });
  it("rests at the nearest detent when released slowly", () => {
    expect(snap(590, 0, s)).toBe("collapsed");
    expect(snap(400, 0.1, s)).toBe("middle");
    expect(snap(100, -0.1, s)).toBe("expanded");
  });
  it("a flick moves one detent in its direction", () => {
    expect(snap(560, -0.8, s)).toBe("middle");
    expect(snap(300, -0.8, s)).toBe("expanded");
    expect(snap(20, 0.9, s)).toBe("middle");
    expect(snap(330, 0.9, s)).toBe("collapsed");
  });
  it("resists past the ends", () => {
    expect(follow(-40, s)).toBe(-10);
    expect(follow(680, s)).toBe(620);
    expect(follow(300, s)).toBe(300);
  });
  it("content scrolls only at full height, and hands a pull-down at its top back to the drawer", () => {
    expect(dragOwner("middle", 0, -5)).toBe("sheet");
    expect(dragOwner("expanded", 0, -5)).toBe("content");
    expect(dragOwner("expanded", 120, 5)).toBe("content");
    expect(dragOwner("expanded", 0, 5)).toBe("sheet");
  });
});

describe("zoom grip", async () => {
  const { gripZoom, DEAD_ZONE_PX, PX_PER_LEVEL } = await import("@/features/explore/ZoomPill");
  it("ignores the dead zone, then ~40 px per level, up = in", () => {
    expect(gripZoom(10, DEAD_ZONE_PX)).toBe(10);
    expect(gripZoom(10, -(DEAD_ZONE_PX + PX_PER_LEVEL))).toBeCloseTo(11);
    expect(gripZoom(10, DEAD_ZONE_PX + 2 * PX_PER_LEVEL)).toBeCloseTo(8);
  });
  it("stays within the map's range", () => {
    expect(gripZoom(17, -1000)).toBe(18);
    expect(gripZoom(3, 1000)).toBe(2);
  });
});
