import { describe, expect, it } from "vitest";
import { clock, defaultTrim, markerSeconds, moveHandle, newMediaId, slide } from "./trim";

describe("clip trim rules", () => {
  it("starts with 15 s, around the photo time when known", () => {
    expect(defaultTrim(120)).toEqual({ start: 0, end: 15 });
    expect(defaultTrim(9)).toEqual({ start: 0, end: 9 });
    expect(defaultTrim(120, 60)).toEqual({ start: 55, end: 70 });
    expect(defaultTrim(120, 2)).toEqual({ start: 0, end: 15 });
    expect(defaultTrim(120, 119)).toEqual({ start: 105, end: 120 });
  });
  it("never more than 30 s, never under 1 s", () => {
    const t = { start: 10, end: 25 };
    expect(moveHandle(t, "end", 80, 120)).toEqual({ start: 10, end: 40 });
    expect(moveHandle(t, "start", 0, 120)).toEqual({ start: 0, end: 25 });
    expect(moveHandle({ start: 50, end: 60 }, "start", 5, 120)).toEqual({ start: 30, end: 60 });
    expect(moveHandle(t, "end", 10.2, 120)).toEqual({ start: 10, end: 11 });
    expect(moveHandle(t, "end", 200, 30)).toEqual({ start: 10, end: 30 });
  });
  it("slides inside the video", () => {
    expect(slide({ start: 10, end: 25 }, 200, 60)).toEqual({ start: 45, end: 60 });
    expect(slide({ start: 10, end: 25 }, -50, 60)).toEqual({ start: 0, end: 15 });
  });
  it("photo marker, clock, ids", () => {
    expect(markerSeconds("2026-12-20T12:00:00Z", "2026-12-20T12:00:42Z", 90)).toBe(42);
    expect(markerSeconds("2026-12-20T12:00:00Z", "2026-12-20T12:05:00Z", 90)).toBeNull();
    expect(markerSeconds(null, "2026-12-20T12:00:42Z", 90)).toBeNull();
    expect(clock(65.4)).toBe("1:05");
    expect(newMediaId()).toMatch(/^med_[A-Za-z0-9]{12,40}$/);
  });
});
