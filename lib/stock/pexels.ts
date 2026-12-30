import { config, providerProblem } from "../env.ts";
import { AppError, newId } from "../store.ts";

export interface Candidate {
  id: string; kind: "image" | "video"; width: number; height: number; duration?: number;
  preview: string; download: string; pageUrl: string; author: string; authorUrl: string;
}
export const PEXELS_LICENSE = "Pexels License (https://www.pexels.com/license/)";

/** Portrait only; videos at least HD and 3 s, images at least 1280 px tall. */
export function filterCandidates(kind: "image" | "video", body: any): Candidate[] {
  const list: any[] = (kind === "video" ? body?.videos : body?.photos) ?? [];
  return list.flatMap(item => {
    const base = { id: newId(), kind, pageUrl: String(item?.url ?? ""), author: String((kind === "video" ? item?.user?.name : item?.photographer) ?? "").slice(0, 80), authorUrl: String((kind === "video" ? item?.user?.url : item?.photographer_url) ?? "") };
    if (!(item?.height > item?.width)) return [];
    if (kind === "image") return item.height >= 1280 && item.src?.large2x ? [{ ...base, width: item.width, height: item.height, preview: item.src.medium, download: item.src.large2x }] : [];
    const file = (item.video_files ?? []).filter((f: any) => f.file_type === "video/mp4" && f.height > f.width && f.width >= 720 && f.width <= 1440).sort((a: any, b: any) => a.width - b.width)[0];
    return item.duration >= 3 && file ? [{ ...base, width: file.width, height: file.height, duration: item.duration, preview: item.image, download: file.link }] : [];
  });
}

// Search results are remembered server-side: clients pick by id and never send URLs.
const g = globalThis as unknown as { pexels?: Map<string, Candidate> };
const cache = (g.pexels ??= new Map());
export const candidate = (id: string) => cache.get(id);

export async function searchPexels(query: unknown, kind: unknown, fetcher: typeof fetch = fetch): Promise<Candidate[]> {
  const problem = providerProblem("pexels");
  if (problem) throw new AppError(`Stock search unavailable. ${problem}. Use motion graphics or a company asset.`, 503);
  const q = String(query ?? "").trim().slice(0, 80);
  if (!q) throw new AppError("Enter a search term");
  const type = kind === "image" ? "image" : "video";
  const url = `https://api.pexels.com/v1/${type === "video" ? "videos/search" : "search"}?${new URLSearchParams({ query: q, orientation: "portrait", per_page: "12" })}`;
  let res: Response;
  try { res = await fetcher(url, { headers: { Authorization: config().pexels.key }, signal: AbortSignal.timeout(20_000) }); }
  catch { throw new AppError("Pexels did not respond in time", 502); }
  if (!res.ok) throw new AppError(res.status === 429 ? "Pexels rate limit reached" : res.status === 401 || res.status === 403 ? "Pexels rejected the API key" : `Pexels returned HTTP ${res.status}`, 502);
  const found = filterCandidates(type, await res.json().catch(() => null));
  found.forEach(f => cache.set(f.id, f));
  while (cache.size > 300) cache.delete(cache.keys().next().value!);
  return found;
}
