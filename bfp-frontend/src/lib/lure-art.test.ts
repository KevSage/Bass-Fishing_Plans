import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { LURE_CATALOG } from "@/data/lures";
import { getColorHex } from "@/data/lure-colors";
import eligibility from "@/data/lure-contract/eligibility.json";
import { CURRENT_LURE_SET } from "@/features/lures/LureImage";
import { finishSlug, isMinnowDropshot, resolveLureArt, type LureManifest } from "./lure-art";

const dir = resolve(__dirname, `../../public/images/lures/${CURRENT_LURE_SET}`);
const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) as LureManifest;
const finishes = JSON.parse(readFileSync(`${dir}/finishes.json`, "utf8"));
const elig = eligibility as Record<string, { master: string; finishes: string[] }>;

const fixture = (status: string): LureManifest => ({
  version: "test", surface: "surface/slate.webp", finishDefinitions: "finishes.json",
  masters: { "chatterbait__green-pumpkin": { ...manifest.masters["chatterbait__green-pumpkin"], status } },
});

describe("lure art: which picture to show", () => {
  it("shows only approved masters unless review is allowed (development)", () => {
    expect(resolveLureArt(fixture("review"), "chatterbait", "green pumpkin")).toBeNull();
    expect(resolveLureArt(fixture("review"), "chatterbait", "green pumpkin", { allowReview: true })?.kind).toBe("exact");
    expect(resolveLureArt(fixture("approved"), "chatterbait", "green pumpkin")?.kind).toBe("exact");
  });

  it("labels a different finish as an example and never claims the asked-for colour", () => {
    const a = resolveLureArt(fixture("approved"), "chatterbait", "white");
    expect(a?.kind).toBe("example");
    expect(a?.shownFinish).toBe("green pumpkin");
    expect(resolveLureArt(fixture("approved"), "chatterbait", null)?.kind).toBe("master");   // no colour named
  });

  it("resolves paths against the versioned folder", () => {
    const a = resolveLureArt(fixture("approved"), "chatterbait", "green pumpkin")!;
    expect(a.full).toBe("/images/lures/test/full/chatterbait__green-pumpkin.webp");
    expect(a.surface).toBe("/images/lures/test/surface/slate.webp");
    expect(a.surfaceSmall).toBe("/images/lures/test/surface/slate.webp");   // no calm plate: the main one
    expect(a.droplets).toBe("/images/lures/test/droplets/chatterbait.png");
  });

  it("uses the calm plate for small views when the set has one", () => {
    const m = { ...fixture("approved"), surfaceSmall: "surface/calm.webp" };
    expect(resolveLureArt(m, "chatterbait", null)!.surfaceSmall).toBe("/images/lures/test/surface/calm.webp");
  });

  it("prefers a direct finish over the master", () => {
    const m = { ...manifest, masters: Object.fromEntries(Object.entries(manifest.masters).filter(([, x]) => x.lure === "chatterbait")) };
    expect(resolveLureArt(m, "chatterbait", "white")).toMatchObject({ kind: "exact", shownFinish: "white" });
    expect(resolveLureArt(m, "chatterbait", null)?.shownFinish).toBe("green pumpkin");   // the master leads
  });

  it("returns nothing for other lures, unknown ids and a minnow-rigged dropshot", () => {
    expect(resolveLureArt(fixture("approved"), "jerkbait", "pro blue")).toBeNull();
    expect(resolveLureArt(fixture("approved"), "nope", null)).toBeNull();
    expect(isMinnowDropshot("dropshot", "3 in minnow")).toBe(true);
    expect(isMinnowDropshot("dropshot", "finesse worm")).toBe(false);
    expect(isMinnowDropshot("texas_rig", "minnow")).toBe(false);
  });

  it("slugs finish names the way the contract does", () => {
    expect(finishSlug("chartreuse/black")).toBe("chartreuse-black");
    expect(finishSlug("peanut butter & jelly")).toBe("peanut-butter-jelly");
    expect(finishSlug("Green Pumpkin")).toBe("green-pumpkin");
  });
});

describe("the delivered lure set", () => {
  it("covers the same 30 lures as the app", () => {
    expect(Object.keys(elig).sort()).toEqual(Object.keys(LURE_CATALOG).sort());
    expect([...new Set(Object.values(manifest.masters).map((m) => m.lure))].sort()).toEqual(Object.keys(LURE_CATALOG).sort());
  });

  it("references files that exist, with permitted finishes and known definitions", () => {
    expect(existsSync(`${dir}/${manifest.surface}`)).toBe(true);
    expect(manifest.surfaceSmall && existsSync(`${dir}/${manifest.surfaceSmall}`)).toBe(true);
    for (const [key, m] of Object.entries(manifest.masters)) {
      for (const f of [m.file, m.cutout, m.shadow, m.droplets!]) expect(existsSync(`${dir}/${f}`), `${key}: ${f}`).toBe(true);
      for (const r of m.regions) expect(existsSync(`${dir}/mask/${m.lure}/${r}.png`), `${key}: mask ${r}`).toBe(true);
      expect(key).toBe(`${m.lure}__${finishSlug(m.finish)}`);
      expect(elig[m.lure]?.finishes, key).toContain(finishSlug(m.finish));
      expect(finishes.definitions[m.finishRef], key).toBeTruthy();
      expect(["review", "approved"]).toContain(m.status);
    }
  });

  it("every plan finish now has a swatch colour (no default-blue fallbacks)", () => {
    const fallback = getColorHex("not a colour");
    for (const name of ["chartreuse shad", "electric shad", "morning dawn", "motor oil", "tennessee shad"]) {
      expect(getColorHex(name), name).not.toBe(fallback);
    }
  });
});
