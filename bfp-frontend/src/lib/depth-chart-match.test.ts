import { describe, expect, it } from "vitest";
import { chartForWater } from "./depth-chart-match";

const poynter = { id: "00320229", gnis_id: "00320229", name: "Randy Poynter Lake", bbox: [-83.9568, 33.7288, -83.9277, 33.7625] } as any;
const scan = { id: "p1", gnis_id: "", name: "My cove", personal: true, bbox: [-84.351, 34.001, -84.349, 34.003] } as any;
const water = (o: object) => ({ lake_type: "known", lake_id: "x", lake_key: "cat:x", name: "X", ...o }) as any;

describe("chartForWater", () => {
  it("matches the official id, and never a different one", () => {
    expect(chartForWater([poynter], water({ lake_key: "gnis:00320229" }))).toBe(poynter);
    expect(chartForWater([poynter], water({ lake_key: "gnis:999", bbox: poynter.bbox }))).toBeNull();
  });
  it("matches a catalog lake covering the same area", () => {
    expect(chartForWater([poynter], water({ bbox: [-83.957, 33.729, -83.928, 33.762] }))).toBe(poynter);
  });
  it("doesn't give a pond inside the box the big lake's chart", () => {
    expect(chartForWater([poynter], water({ bbox: [-83.945, 33.740, -83.943, 33.742] }))).toBeNull();
  });
  it("gives Hard Labor Creek Reservoir its chart, and the state park's lake none", () => {
    const hlc = { id: "hard-labor-creek-reservoir-ga", gnis_id: "", name: "Hard Labor Creek Reservoir", bbox: [-83.6715, 33.6706, -83.6273, 33.7283] } as any;
    expect(chartForWater([poynter, hlc], water({ lake_key: "cat:hard-labor-creek-reservoir-ga", name: "Hard Labor Creek Reservoir",
      bbox: [-83.67096, 33.6722, -83.6284, 33.72593] }))).toBe(hlc);
    expect(chartForWater([poynter, hlc], water({ lake_key: "gnis:00322024", name: "Hard Labor Creek Lake",
      bbox: [-83.5977, 33.63826, -83.57858, 33.65644] }))).toBeNull();
  });
  it("matches your own scan of one cove", () => {
    expect(chartForWater([scan, poynter], water({ bbox: [-84.36, 33.99, -84.33, 34.02] }))).toBe(scan);
  });
  it("with no box, needs the same name and place", () => {
    expect(chartForWater([poynter], water({ name: "Randy Poynter Lake", lat: 33.74, lng: -83.94 }))).toBe(poynter);
    expect(chartForWater([poynter], water({ name: "Other Pond", lat: 33.74, lng: -83.94 }))).toBeNull();
  });
});
