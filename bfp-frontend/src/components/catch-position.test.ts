import { describe, expect, it, vi } from "vitest";

vi.mock("mapbox-gl", () => ({ default: {} }));

describe("catch position for the API (no-GPS catches, Dec 28 2026)", async () => {
  const { positionForApi, apiRecordToEntry } = await import("./CatchLog");

  it("no position, half a position or the 0,0 stand-in is sent as none", () => {
    const none = { lat: null, lng: null, location_source: "none" };
    expect(positionForApi({})).toEqual(none);
    expect(positionForApi({ catchLat: 33.6, catchLng: null })).toEqual(none);
    expect(positionForApi({ catchLat: 0, catchLng: 0 })).toEqual(none);
  });

  it("a real position keeps its source", () => {
    expect(positionForApi({ catchLat: 33.6, catchLng: -83.6, locationSource: "photo" }))
      .toEqual({ lat: 33.6, lng: -83.6, location_source: "photo" });
    expect(positionForApi({ catchLat: 33.6, catchLng: -83.6 })).toEqual({ lat: 33.6, lng: -83.6 });
    expect(positionForApi({ catchLat: 33.6, catchLng: -83.6, locationSource: "none" })).toEqual({ lat: 33.6, lng: -83.6 });
  });

  it("a saved catch without a position reads back as none", () => {
    const e = apiRecordToEntry({ id: "c1", date: "2026-12-20", time: "07:10", species: "largemouth", weight: null,
      length: null, lure: "jig", color: null, notes: null, photo_url: null, lat: null, lng: null, lake_id: null,
      lake_type: "unresolved", lake_name: "Lake Oconee", city: null, state: "GA", source: "camera",
      created_at: "2026-12-20T12:10:00Z" });
    expect([e.catchLat, e.catchLng, e.locationSource]).toEqual([null, null, "none"]);
  });
});
