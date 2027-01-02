import { describe, expect, it } from "vitest";
import { between } from "./band-shape";
import { DepthModel, type DepthLake } from "./depth-maps";

const box = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
const area = (r: number[][]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const size = (ps: number[][][][]) => ps.reduce((s, [o, ...h]) => s + area(o) - h.reduce((t, r) => t + area(r), 0), 0);

describe("the band between two edges", () => {
  it("cuts the deep water out, and fills a hump that rises back into the band", () => {
    const made = between([[box(0, 10)]], [[box(2, 8), box(4, 6)]]);
    expect(made).toHaveLength(2);
    expect(size(made)).toBe(100 - 36 + 4);
  });
  it("keeps an island inside the hump out of it", () => {
    expect(size(between([[box(0, 10), box(4.5, 5.5)]], [[box(2, 8), box(4, 6)]]))).toBe(100 - 36 + 4 - 1);
  });
});

/** A straight bank: 0.00001 degrees a cell, `ftPerCell` deeper with each column. */
function bank(ftPerCell: number, n = 60) {
  const e = 0.00001 * n;
  const lake = { id: "x", width: n, height: n, cell_m: 1, corners: [[0, e], [e, e], [e, 0], [0, 0]], bbox: [0, 0, e, e] } as unknown as DepthLake;
  const bed = new Float32Array(n * n).map((_, i) => 100 - (i % n) * ftPerCell);
  return new DepthModel(lake, bed, 100);
}
const cells = (m: DepthModel, a: number, b: number) =>
  size(((m.bandFill(a, b).features[0]?.geometry as GeoJSON.MultiPolygon)?.coordinates ?? []) as number[][][][]) / 1e-10 / 56;   // wide, in cells

describe("filling the band", () => {
  it("fills a band thinner than one chart cell, unbroken, at its true width", () => {
    const m = bank(5);   // 10-12 ft is 0.4 of a cell, and no cell reads 11 ft
    expect(m.bandFill(10, 12).features).toHaveLength(1);
    expect((m.bandFill(10, 12).features[0].geometry as GeoJSON.MultiPolygon).coordinates).toHaveLength(1);
    expect(cells(m, 10, 12)).toBeCloseTo(0.4, 1);
  });
  it("fills a wide one too, and nothing when the lake is never that deep", () => {
    expect(cells(bank(1), 10, 30)).toBeGreaterThan(19);
    expect(cells(bank(1), 10, 30)).toBeLessThan(21);
    expect(bank(0.1).bandFill(20, 22).features).toHaveLength(0);
  });
  it("leaves no sliver where the chart stops", () => {
    const m = bank(5);
    for (let i = 0; i < m.bed.length; i++) if (i % 60 < 20) m.bed[i] = NaN;   // the chart starts at 100 ft
    expect(cells(m, 10, 12)).toBeLessThan(0.01);
  });
});

describe("where a preview starts", () => {
  it("is the nearest water deep enough to read", () => {
    const at = bank(1).nearestWater(0, 0.0003)!;   // on the dry edge
    expect(bank(1).depthAt(at.lng, at.lat)!.depthFt).toBeCloseTo(5, 0);
    expect(bank(0.01).nearestWater(0, 0.0003)).toBeNull();
  });
});
