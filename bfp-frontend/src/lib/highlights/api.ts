// src/lib/highlights/api.ts — Catch Highlights server calls (apps/api/app/routes/media.py).
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";

export type ClipItem = {
  id: string; catch_id: string; kind: "video" | "photo"; status: string;
  duration_s: number | null; width: number | null; height: number | null; cover_s: number | null;
  audio: boolean; featured: boolean; source_capture_at: string | null; created_at: number;
  /** This item leads the catch (its photo, or the clip's still). None set: the primary photo leads. */
  cover?: boolean;
  url: string | null; poster_url: string | null;
  catch?: { date?: string; time?: string | null; species?: string; weight?: number | null; length?: number | null;
    lure?: string | null; lake_name?: string | null; lake_key?: string | null };
};

export class MediaError extends Error {
  constructor(public status: number, public code: string | null, message: string) { super(message); }
}

export async function mediaPost<T = any>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const email = getAccount();
  const res = await fetch(`${getApiBaseUrl()}/mobile-auth/media${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email && !email.startsWith("id:") ? email : undefined, user_id: "", ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data?.detail;
    const code = typeof d === "object" && d ? d.code ?? null : null;
    const msg = typeof d === "string" ? d : d?.message || `HTTP ${res.status}`;
    throw new MediaError(res.status, code, msg);
  }
  return data as T;
}

export const listClips = (q: { lake_key?: string; catch_ids?: string[] }) =>
  mediaPost<{ items: ClipItem[]; featured_id: string | null }>("/list", q);
export const featureClip = (id: string, on: boolean) => mediaPost<{ item: ClipItem }>(`/${id}/feature`, { on });
export const deleteClip = (id: string) => mediaPost<{ deleted: boolean }>(`/${id}/delete`);
/** Choose what leads a catch: a clip or extra photo, or null for the catch's own photo. */
export const setCover = (catchId: string, mediaId: string | null) => mediaPost<{ cover_id: string | null }>("/cover", { catch_id: catchId, media_id: mediaId });

/** The clip a lake shows: the featured one, else the newest. */
export function lakeClip(items: ClipItem[]): ClipItem | null {
  const ready = items.filter((i) => i.kind === "video" && i.status === "ready" && i.url);
  return ready.find((i) => i.featured) || ready[0] || null;
}
