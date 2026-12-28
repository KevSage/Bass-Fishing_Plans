import { describe, expect, it, vi } from "vitest";
vi.mock("@capacitor/geolocation", () => ({ Geolocation: { getCurrentPosition: vi.fn() } }));
import { offWaterIdentity, unassigned } from "@/lib/session/start-flow";

describe("starting off mapped water", () => {
  const lake = { name: "Bull Sluice Lake", lat: 34.0045, lng: -84.3475 };
  it("keeps the chosen lake when you're within 1 km of it", () => {
    expect(offWaterIdentity({ lat: 34.008, lng: -84.3475 }, lake)).toMatchObject({ lakeName: "Bull Sluice Lake", source: "selected", lakeId: null });
  });
  it("otherwise starts with no lake, never the nearest guess", () => {
    expect(offWaterIdentity({ lat: 34.05, lng: -84.3475 }, lake)).toEqual(unassigned());
    expect(offWaterIdentity({ lat: 34.0045, lng: -84.3475 }, null)).toEqual(unassigned());
  });
});
