import { describe, expect, it } from "vitest";
import {
  alphaAt, canLureReveal, caption, clampCrop, detailLine, effectiveStyle, formatSeconds, headline, layerTimings,
  needsBackground, newSettings, openerSeconds, outputSize, pictureRect, shapeChanges, totalSeconds, type ShareFacts,
} from "./recipe";

const facts: ShareFacts = { weight: 3.5, species: "Largemouth", lure: "Jerkbait", finish: "Pro blue", lake: "Bull Sluice Lake", lureArt: "/x.webp" };
const wide = { w: 1920, h: 1080 }, tall = { w: 1080, h: 1920 };

describe("share video recipe", () => {
  it("sizes each format", () => {
    expect(outputSize("vertical", wide)).toEqual({ w: 1080, h: 1920 });
    expect(outputSize("feed", wide)).toEqual({ w: 1080, h: 1350 });
    expect(outputSize("original", wide)).toEqual({ w: 1920, h: 1080 });
    expect(outputSize("original", { w: 3840, h: 2160 })).toEqual({ w: 1920, h: 1080 });
    expect(outputSize("original", { w: 640, h: 360 })).toEqual({ w: 640, h: 360 });
    expect(shapeChanges("vertical", tall)).toBe(false);
    expect(shapeChanges("vertical", wide)).toBe(true);
  });

  it("fits the whole picture, or fills and keeps the crop inside the clip", () => {
    const s = { ...newSettings(true), format: "vertical" as const };
    const fit = pictureRect(s, wide, "line");
    expect(fit.w).toBe(1080);
    expect(fit.y).toBeCloseTo((1920 - 607.5) / 2);
    expect(needsBackground(s, wide, "line")).toBe(true);
    const fill = pictureRect({ ...s, fit: "fill", crops: { vertical: { x: 0, y: 0.5, zoom: 1 } } }, wide, "line");
    expect(fill.h).toBeCloseTo(1920);
    expect(fill.x).toBeCloseTo(0);  // dragged fully left: the frame's left edge meets the clip's
    expect(needsBackground({ ...s, fit: "fill" }, wide, "line")).toBe(false);
    expect(clampCrop({ x: 0.5, y: 0.1, zoom: 9 }, { w: 1080, h: 1920 }, wide).zoom).toBe(3);
    // Lure reveal: whole shot, high in the frame
    expect(pictureRect({ ...s, fit: "fill" }, wide, "lure").y).toBeCloseTo(384);
  });

  it("times the details, mark and closing card", () => {
    expect(openerSeconds(18)).toBe(3);
    expect(openerSeconds(2)).toBe(1.5);
    expect(totalSeconds(18, true)).toBe(19.5);
    const [sig, open] = layerTimings("line", 18, false, facts);
    expect(sig).toMatchObject({ name: "signature", start: 0, end: 18 });
    expect(alphaAt(open, 0)).toBe(1);
    expect(alphaAt(open, 2.9)).toBeCloseTo(0.5);
    expect(alphaAt(open, 3)).toBe(0);
    // Details off: only the lake name opens, and only when the angler turns it on
    expect(layerTimings("signature", 18, false, facts).map((l) => l.name)).toEqual(["signature"]);
    expect(layerTimings("signature", 18, true, facts).map((l) => l.name)).toEqual(["signature", "opener"]);
  });

  it("offers Lure reveal only for landscape clips in vertical with matching art", () => {
    expect(canLureReveal("vertical", wide, facts)).toBe(true);
    expect(canLureReveal("feed", wide, facts)).toBe(false);
    expect(canLureReveal("vertical", tall, facts)).toBe(false);
    expect(canLureReveal("vertical", wide, { ...facts, lureArt: null })).toBe(false);
    expect(effectiveStyle({ ...newSettings(true), style: "lure" }, wide, facts)).toBe("line");
  });

  it("leaves out missing facts and never shows 0 lb", () => {
    expect(headline(facts)).toBe("3 lb 8 oz");
    expect(detailLine(facts)).toBe("Largemouth · Jerkbait");
    const noWeight = { ...facts, weight: 0 };
    expect(headline(noWeight)).toBe("Largemouth");
    expect(detailLine(noWeight)).toBe("Jerkbait");
    const empty = { ...facts, weight: null, species: null, lure: null };
    expect(effectiveStyle(newSettings(true), wide, empty)).toBe("signature");
  });

  it("writes the caption from approved facts only", () => {
    expect(caption(facts, { lure: true, lake: false })).toBe("3 lb 8 oz largemouth on a Pro blue jerkbait.");
    expect(caption(facts, { lure: false, lake: true })).toBe("3 lb 8 oz largemouth at Bull Sluice Lake.");
    expect(caption({ ...facts, weight: null, finish: null }, { lure: true, lake: false })).toBe("Largemouth on a jerkbait.");
  });

  it("formats durations with half seconds", () => {
    expect(formatSeconds(18)).toBe("0:18");
    expect(formatSeconds(19.5)).toBe("0:19.5");
  });
});
