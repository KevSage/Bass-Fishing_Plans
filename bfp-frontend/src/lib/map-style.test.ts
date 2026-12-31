import { beforeEach, describe, expect, it } from "vitest";
import { MAP_STYLE_KEY, MAP_STYLES, mapStyleIndex, mapStyleUrl, saveMapStyle } from "./map-style";

// A plain in-memory localStorage (the tests run in Node).
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k), clear: () => store.clear(),
};

describe("the shared map style", () => {
  beforeEach(() => localStorage.clear());

  it("reads Clarity when nothing is saved, without writing", () => {
    expect(mapStyleIndex()).toBe(0);
    expect(localStorage.getItem(MAP_STYLE_KEY)).toBeNull();
  });

  it("keeps Satellite through any number of reads (opening Account used to reset it)", () => {
    localStorage.setItem(MAP_STYLE_KEY, MAP_STYLES[1].url);
    for (let i = 0; i < 3; i++) expect(MAP_STYLES[mapStyleIndex()].label).toBe("Satellite");
    expect(localStorage.getItem(MAP_STYLE_KEY)).toBe(MAP_STYLES[1].url);
  });

  it("reads an unknown value as Clarity but leaves it untouched", () => {
    localStorage.setItem(MAP_STYLE_KEY, "mapbox://styles/someone/retired");
    expect(mapStyleUrl()).toBe(MAP_STYLES[0].url);
    expect(localStorage.getItem(MAP_STYLE_KEY)).toBe("mapbox://styles/someone/retired");
  });

  it("the legacy Dark style is the Clarity style", () => {
    localStorage.setItem(MAP_STYLE_KEY, "mapbox://styles/kaiwenphoenix/cmlssh825005w01s6awzzdncn");
    expect(MAP_STYLES[mapStyleIndex()].label).toBe("Clarity");
  });

  it("saves only an explicit, valid choice", () => {
    expect(saveMapStyle(2)).toBe(true);
    expect(MAP_STYLES[mapStyleIndex()].label).toBe("Outdoors");
    expect(saveMapStyle(9)).toBe(false);
    expect(MAP_STYLES[mapStyleIndex()].label).toBe("Outdoors");
  });
});
