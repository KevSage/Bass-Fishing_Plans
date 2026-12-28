import { describe, expect, it } from "vitest";
import { listAllCatches, type CatchRecord } from "./catches-api";

const rec = (i: number) => ({ id: `c${i}` }) as unknown as CatchRecord;

describe("listAllCatches", () => {
  it("pages until the server says there's no more", async () => {
    const total = 1234;
    const calls: number[] = [];
    const all = await listAllCatches(async (limit, offset) => {
      calls.push(offset);
      const catches = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, k) => rec(offset + k));
      const has_more = offset + catches.length < total;
      return { catches, total, has_more, next_offset: has_more ? offset + catches.length : null };
    }, 500);
    expect(all).toHaveLength(total);
    expect(calls).toEqual([0, 500, 1000]);
  });

  it("stops after one page when an older server sends no paging info", async () => {
    let n = 0;
    const all = await listAllCatches(async () => {
      n++;
      return { catches: [rec(1), rec(2)], total: 2 };
    });
    expect(all).toHaveLength(2);
    expect(n).toBe(1);
  });

  it("a server read error (200 + error) is a failure, not an empty history", async () => {
    await expect(listAllCatches(async () => ({ catches: [], total: 0, error: "db down" }))).rejects.toThrow(/unavailable/);
  });
});
