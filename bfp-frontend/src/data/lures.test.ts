import { describe, expect, it } from "vitest";
import { existsSync } from "fs";
import { resolve } from "path";
import { LURE_CATALOG, lureDisplayName } from "./lures";

describe("lure names and pictures", () => {
  it("shows generic names, never the trademark", () => {
    expect(lureDisplayName("whopper plopper")).toBe("Plopping Bait");     // a stored catch or plan value
    expect(lureDisplayName("whopper_plopper")).toBe("Plopping Bait");
    expect(Object.values(LURE_CATALOG).some((l) => /whopper/i.test(l.display_name))).toBe(false);
  });

  it("uses the catalogue name, else title case", () => {
    expect(lureDisplayName("jerkbait")).toBe("Jerkbait");
    expect(lureDisplayName("flat-sided crankbait")).toBe("Flat-Sided Crankbait");
    expect(lureDisplayName("green pumpkin")).toBe("Green Pumpkin");          // colours pass through
    expect(lureDisplayName("")).toBe("");
  });

  it("every catalogue picture is in the app", () => {
    for (const l of Object.values(LURE_CATALOG)) {
      expect(existsSync(resolve(__dirname, "../../public", l.image.slice(1))), l.image).toBe(true);
    }
  });
});
