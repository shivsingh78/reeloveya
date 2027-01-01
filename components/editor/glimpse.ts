"use client";
/** Small stills and loudness of the footage, fetched once for as long as the page is open. */
const kept = new Map<string, Promise<unknown>>();
function once<T>(key: string, get: () => Promise<T>): Promise<T | undefined> {
  if (!kept.has(key)) kept.set(key, get().catch(() => { kept.delete(key); return undefined; }));
  return kept.get(key) as Promise<T | undefined>;
}
export const stripUrl = (url: string, media: string) => `${url}/media/${media}/glimpse?of=strip`;
export const strip = (url: string, media: string) => once(stripUrl(url, media), () => new Promise<HTMLImageElement>((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = fail; i.src = stripUrl(url, media); }));
export const wave = (url: string, media: string) => once(`${url}|${media}|wave`, async () => { const r = await fetch(`${url}/media/${media}/glimpse?of=wave`); if (!r.ok) throw new Error(); return new Uint8Array(await r.arrayBuffer()); });
