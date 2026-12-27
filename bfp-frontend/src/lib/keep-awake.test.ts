import { describe, expect, it, vi } from "vitest";

const calls: boolean[] = [];
vi.mock("./session/location-source", () => ({ nativeKeepAwake: async (on: boolean) => { calls.push(on); } }));

describe("keep awake", () => {
  it("stays on while any reason holds it", async () => {
    const { setAwakeReason } = await import("./keep-awake");
    await setAwakeReason("guiding", true);
    await setAwakeReason("session", true);
    await setAwakeReason("session", false);   // session ends, still guiding
    await setAwakeReason("guiding", false);
    expect(calls).toEqual([true, true, true, false]);
  });
});
