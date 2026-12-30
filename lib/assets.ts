import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppError, dataDir, log, newId, now, repo } from "./store.ts";
import { inspect } from "./render/probe.ts";
import { candidate, PEXELS_LICENSE } from "./stock/pexels.ts";
import { safeDownload } from "./stock/safe-fetch.ts";
import type { Asset } from "./types.ts";

const IMAGE = [".png", ".jpg", ".jpeg", ".webp"], VIDEO = [".mp4", ".mov", ".webm"];
export const assetPath = (file: string) => path.join(dataDir(), "assets", path.basename(file));

/** Stores bytes only if ffprobe agrees they are what they claim to be. Identical files are reused. */
export async function storeAsset(bytes: Buffer, ext: string, meta: Omit<Asset, "id" | "createdAt" | "file" | "width" | "height" | "duration">) {
  const hash = createHash("sha256").update(bytes).digest("hex");
  const cacheKey = meta.cacheKey ?? hash;
  const existing = (await repo.read()).assets.find(a => a.cacheKey === cacheKey);
  if (existing) return existing;
  const id = newId(), file = `${id}${ext}`;
  mkdirSync(path.dirname(assetPath(file)), { recursive: true });
  writeFileSync(assetPath(file), bytes);
  try {
    const info = await inspect(assetPath(file));
    if (meta.kind === "audio" ? !info.hasAudio || !info.duration : !info.hasVideo || !info.width || info.width > 8192) throw new Error("wrong type");
    const asset: Asset = { ...meta, id, createdAt: now(), file, cacheKey, width: info.width, height: info.height, duration: meta.kind === "image" ? undefined : info.duration };
    await repo.update(db => { db.assets.unshift(asset); });
    return asset;
  } catch {
    rmSync(assetPath(file), { force: true });
    throw new AppError(`That file is not a readable ${meta.kind}`);
  }
}

export async function addCompanyAsset(file: unknown) {
  if (!(file instanceof File) || !file.size) throw new AppError("Choose a file to upload");
  const ext = path.extname(file.name).toLowerCase();
  const kind = IMAGE.includes(ext) ? "image" : VIDEO.includes(ext) ? "video" : null;
  if (!kind) throw new AppError(`Allowed file types: ${[...IMAGE, ...VIDEO].join(", ")}`);
  if (file.size > (kind === "image" ? 10 : 50) * 1024 * 1024) throw new AppError("Images must be 10 MB or smaller, videos 50 MB or smaller", 413);
  const asset = await storeAsset(Buffer.from(await file.arrayBuffer()), ext, { kind, source: "company", label: file.name.slice(0, 80), license: "Company-owned or licensed (confirmed by uploader)" });
  await repo.update(db => log(db, `Asset uploaded: ${asset.label}`));
  return asset;
}

export async function importPexels(candidateId: unknown, fetcher: typeof fetch = fetch) {
  const c = candidate(String(candidateId));
  if (!c) throw new AppError("Search again, that result has expired", 404);
  const key = `pexels:${c.pageUrl}`;
  const cached = (await repo.read()).assets.find(a => a.cacheKey === key);
  if (cached) return cached;
  const bytes = await safeDownload(c.download, c.kind, (c.kind === "image" ? 10 : 60) * 1024 * 1024, fetcher);
  return storeAsset(bytes, c.kind === "image" ? ".jpg" : ".mp4", {
    kind: c.kind, source: "pexels", label: `${c.kind} by ${c.author}`.slice(0, 80), license: PEXELS_LICENSE,
    sourceUrl: c.pageUrl, author: c.author, authorUrl: c.authorUrl, cacheKey: key,
  });
}
