import type { Metrics } from "../types.ts";

const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const CODE = /^[A-Za-z0-9_-]{5,40}$/;
/** Missing, negative (Apify uses -1 for hidden likes) and non-numeric values all become undefined. */
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0009\u000B-\u001F]/g, "").trim().slice(0, max) : "");
const object = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export const providerError = (items: unknown[]) => {
  const o = object(items[0]);
  return o?.error ? str(o.errorDescription ?? o.error, 200) : "";
};

export interface NormalProfile { username: string; fullName: string; followers?: number; postsCount?: number; verified: boolean; private: boolean }
export function normalizeProfile(item: unknown): NormalProfile | null {
  const o = object(item);
  const username = str(o?.username, 30);
  if (!o || o.error || !HANDLE.test(username) || typeof o.private !== "boolean") return null;
  return { username, fullName: str(o.fullName, 80), followers: count(o.followersCount), postsCount: count(o.postsCount), verified: o.verified === true, private: o.private };
}

export interface NormalPost { code: string; owner: string; caption: string; postedAt?: string; metrics: Partial<Metrics> }
export function normalizePost(item: unknown): NormalPost | null {
  const o = object(item);
  const code = str(o?.shortCode, 40), owner = str(o?.ownerUsername, 30);
  if (!o || o.error || !CODE.test(code) || !HANDLE.test(owner)) return null;
  const time = Date.parse(str(o.timestamp, 40));
  const metrics: Partial<Metrics> = {};
  const views = count(o.videoViewCount) ?? count(o.videoPlayCount), likes = count(o.likesCount), comments = count(o.commentsCount);
  if (views !== undefined) metrics.views = views;
  if (likes !== undefined) metrics.likes = likes;
  if (comments !== undefined) metrics.comments = comments;
  return { code, owner, caption: str(o.caption, 500), postedAt: Number.isNaN(time) ? undefined : new Date(time).toISOString(), metrics };
}
