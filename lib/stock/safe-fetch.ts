/** Downloads remote media only from allow-listed HTTPS hosts, checking every redirect. */
import { AppError } from "../store.ts";

const HOSTS = ["images.pexels.com", "videos.pexels.com", "static-videos.pexels.com", "player.vimeo.com"];
const SUFFIXES = [".vimeocdn.com"];
export function assertAllowed(value: string): URL {
  let u: URL;
  try { u = new URL(value); } catch { throw new AppError("Invalid media URL"); }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.port || u.username || u.password || !(HOSTS.includes(host) || SUFFIXES.some(s => host.endsWith(s))))
    throw new AppError(`Downloads from ${host || "that address"} are not allowed`, 403);
  return u;
}

export async function safeDownload(url: string, type: "image" | "video", maxBytes: number, fetcher: typeof fetch = fetch): Promise<Buffer> {
  let target = assertAllowed(url);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetcher(target.href, { redirect: "manual", signal: AbortSignal.timeout(90_000) });
    if (res.status >= 300 && res.status < 400) { target = assertAllowed(new URL(res.headers.get("location") ?? "", target).href); continue; }
    if (!res.ok || !res.body) throw new AppError(`Media download failed (HTTP ${res.status})`, 502);
    if (!(res.headers.get("content-type") ?? "").startsWith(`${type}/`)) throw new AppError("The download was not the expected media type", 502);
    if (Number(res.headers.get("content-length") ?? 0) > maxBytes) throw new AppError("That file is too large", 413);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new AppError("That file is too large", 413);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw new AppError("Too many redirects", 502);
}
