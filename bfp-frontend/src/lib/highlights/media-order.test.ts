import { describe, expect, it } from "vitest";
import { orderMedia, photoRoom } from "./media-order";
import type { ClipItem } from "./api";
import type { QueuedClip } from "./queue";

const item = (id: string, kind: "photo" | "video", created: number, extra: Partial<ClipItem> = {}): ClipItem => ({
  id, catch_id: "c1", kind, status: "ready", duration_s: kind === "video" ? 12 : null, width: 1920, height: 1080, cover_s: null,
  audio: true, featured: false, source_capture_at: null, created_at: created, url: `https://x/${id}`, poster_url: kind === "video" ? `https://x/${id}.jpg` : null,
  ...extra,
});
const queued = (id: string, kind: "photo" | "video", state: QueuedClip["state"] = "waiting"): QueuedClip => ({
  mediaId: id, kind, catchId: "c1", clipPath: `/p/${id}`, posterWebPath: `cap://${id}`, meta: { bytes: 1, width: 1080, height: 1920 },
  state, createdAt: 99,
});

describe("orderMedia", () => {
  it("leads with the catch's own photo, then photos, then clips", () => {
    const s = orderMedia("https://x/primary", [item("v1", "video", 1), item("p1", "photo", 2), item("p0", "photo", 0)]);
    expect(s.map((x) => x.key)).toEqual(["primary", "p0", "p1", "v1"]);
  });

  it("a chosen cover leads, without appearing twice", () => {
    const s = orderMedia("https://x/primary", [item("v1", "video", 1, { cover: true }), item("p1", "photo", 2)]);
    expect(s.map((x) => x.key)).toEqual(["v1", "primary", "p1"]);
  });

  it("no photo of its own: the first clip's still leads", () => {
    const s = orderMedia(null, [item("p1", "photo", 2), item("v1", "video", 1), item("v2", "video", 3)]);
    expect(s.map((x) => x.key)).toEqual(["v1", "v2", "p1"]);
  });

  it("items still on the phone join their group, and an uploaded one isn't shown twice", () => {
    const s = orderMedia("https://x/primary", [item("v1", "video", 1)], [queued("v1", "video", "uploading"), queued("q1", "photo"), queued("q2", "video", "failed")]);
    expect(s.map((x) => `${x.key}:${x.state}`)).toEqual(["primary:ready", "q1:waiting", "v1:ready", "q2:failed"]);
  });

  it("six photos in all, counting the catch's own", () => {
    const four = orderMedia("https://x/primary", [item("p1", "photo", 1), item("p2", "photo", 2), item("v1", "video", 3)], [queued("q1", "photo")]);
    expect(photoRoom(four)).toBe(2);
    expect(photoRoom(orderMedia(null, [], [queued("q1", "photo", "failed")]))).toBe(6);
  });
});
