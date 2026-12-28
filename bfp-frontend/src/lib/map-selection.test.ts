import { describe, expect, it } from "vitest";
import { selectionToWater } from "./map-selection";

const saved: any[] = [
  { lake_type: "known", lake_id: "Fox Lake", lake_key: "cat:fox-lake-ga", name: "Fox Lake", is_home: true },
  { lake_type: "custom", lake_id: "c1", lake_key: "custom:c1", name: "Bull Sluice Lake" },
];
const catalog: any[] = [
  { name: "Lake Marion", state: "SC", latitude: 33.5, longitude: -80.4, catalog_id: "lake-marion-sc", bbox: [-80.6, 33.3, -80.2, 33.7] },
  { name: "Lake Marion", state: "FL", latitude: 28.1, longitude: -81.6, catalog_id: "lake-marion-fl" },
  { name: "Fox Lake", state: "GA", latitude: 33.45, longitude: -83.73, catalog_id: "fox-lake-ga" },
];
const official = { usgsId: "120020", name: "Black Shoals Reservoir", acres: 578, bbox: [-84.01, 33.68, -83.99, 33.70] as [number, number, number, number] };

describe("map selection → water", () => {
  it("a saved lake opened on the map is that saved water", () => {
    expect(selectionToWater({ name: "Bull Sluice", lat: 34, lng: -84.3, favoriteId: "c1" }, saved, catalog, null)!.lake_key)
      .toBe("custom:c1");
  });

  it("same-name catalog lakes in two states stay distinct by position", () => {
    expect(selectionToWater({ name: "Lake Marion", lat: 28.12, lng: -81.61 }, saved, catalog, null)!.lake_key).toBe("cat:lake-marion-fl");
    expect(selectionToWater({ name: "Lake Marion", lat: 33.48, lng: -80.41 }, saved, catalog, null)!.lake_key).toBe("cat:lake-marion-sc");
  });

  it("a catalog lake the angler already saved comes back as the saved record", () => {
    expect(selectionToWater({ name: "fox lake", lat: 33.45, lng: -83.73 }, saved, catalog, null)!.is_home).toBe(true);
  });

  it("a name far from any catalog lake falls through to the official water", () => {
    const w = selectionToWater({ name: "Lake Marion", lat: 33.69, lng: -84.0 }, saved, catalog, official)!;
    expect([w.lake_type, w.lake_id, w.name]).toEqual(["usgs", "120020", "Black Shoals Reservoir"]);
  });

  it("an unnamed spot with no official water is nothing (can't be saved)", () => {
    expect(selectionToWater({ name: null, lat: 33, lng: -84 }, saved, catalog, null)).toBeNull();
  });
});
