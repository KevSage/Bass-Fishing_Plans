import { describe, expect, it } from "vitest";
import { advance, depthColor, elapsed, lakeTime, nearestFix, nextRate, rowAt, trackSegments } from "./discovery-view";

const LAT = 34.0, LNG = -84.35, M = 1 / 111320;
const row = (sec: number, east: number, depth: number | null = 3, gps = true): any =>
  [sec, depth, 15, gps ? LAT : null, gps ? LNG + (east * M) / Math.cos((LAT * Math.PI) / 180) : null];

describe("track segments", () => {
  it("never joins across a gap or a GPS jump", () => {
    const rows = [row(0, 0), row(1, 1), row(2, 2), row(10, 3), row(11, 4), row(12, 40), row(13, 41)];
    expect(trackSegments(rows).map((s) => s.map((p) => p.sec))).toEqual([[0, 1, 2], [10, 11], [12, 13]]);
  });
  it("skips seconds without depth or without a fix", () => {
    const rows = [row(0, 0), row(1, 1, null), row(2, 2, 3, false), row(3, 3)];
    expect(trackSegments(rows)[0].map((p) => p.sec)).toEqual([0, 3]);
  });
});

describe("time and lookups", () => {
  it("formats elapsed and lake-local time", () => {
    expect(elapsed(10388)).toBe("2:53:08");
    expect(lakeTime("2026-12-05T14:04:09+00:00", 10388, "America/New_York")).toBe("11:57:17 AM");
  });
  it("exact second lookup and nearest valid fix", () => {
    const rows = [row(0, 0), row(1, 1, 3, false), row(2, 2, 3, false), row(3, 3)];
    expect(rowAt(rows, 2)![0]).toBe(2);
    expect(rowAt(rows, 9)).toBeNull();
    expect(nearestFix(rows, 1)![0]).toBe(0);
    expect(nearestFix(rows, 2)![0]).toBe(3);
    expect(nearestFix(rows, 2, 0)).toBeNull();
  });
});

describe("playback clock and colours", () => {
  it("advances by recorded seconds × rate and stops at the end", () => {
    expect(advance(100, 500, 4, 1000)).toBe(102);
    expect(advance(999, 5000, 60, 1000)).toBe(1000);
    expect(nextRate(60)).toBe(1);
  });
  it("colours shallow teal and deep violet", () => {
    expect(depthColor(0, 10)).toBe("rgb(94,234,212)");
    expect(depthColor(10, 10)).toBe("rgb(167,139,250)");
  });
});
