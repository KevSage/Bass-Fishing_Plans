import { describe, expect, it } from "vitest";
import { CLOSE_PX, releaseCloses } from "./sheet-drag";

describe("sheet drag release", () => {
  it("closes past the distance, or on a quick flick", () => {
    expect(releaseCloses(CLOSE_PX, 0)).toBe(true);
    expect(releaseCloses(40, 1)).toBe(true);
  });
  it("springs back on a short or slow drag", () => {
    expect(releaseCloses(40, 0.2)).toBe(false);
    expect(releaseCloses(10, 2)).toBe(false);
  });
});
