/** Reference material describes a general style. Nothing is downloaded, and no reference footage enters an edit. */
import type { Insight } from "../types.ts";
import type { Aspect, Characteristics, EditMedia, MediaAnalysis } from "./types.ts";

/** Plain keyword reading of a typed style description. Also used to override the model with what the user asked for. */
export function fromDescription(text: string): Characteristics {
  const t = text.toLowerCase(), has = (re: RegExp) => re.test(t);
  const c: Characteristics = {};
  if (has(/\b(fast|quick|snappy|punchy|energetic)\b/)) c.pace = "fast";
  else if (has(/\b(slow|calm|relaxed|gentle)\b/)) c.pace = "slow";
  if (has(/cross[- ]?fades?|dissolve/)) c.transition = "crossfade";
  else if (has(/\bfades?\b/)) c.transition = "fade";
  else if (has(/\b(hard|jump|straight) cuts?\b|\bno transitions?\b/)) c.transition = "cut";
  if (has(/\b(no|without) (captions|subtitles)\b/)) c.captions = false;
  else if (has(/caption|subtitle/)) c.captions = true;
  if (has(/(caption|subtitle)s?[^.]*\b(top)\b|\btop (captions|subtitles)/)) c.captionPosition = "top";
  else if (has(/(caption|subtitle)s?[^.]*\b(middle|centre|center)/)) c.captionPosition = "middle";
  else if (has(/(caption|subtitle)s?[^.]*\bbottom\b/)) c.captionPosition = "bottom";
  if (has(/\b(big|large|bold) (captions|subtitles)/)) c.captionSize = "large";
  if (has(/\b(no|without) zooms?\b/)) c.zoom = "none";
  else if (has(/punch[- ]?ins?/)) c.zoom = "punch";
  else if (has(/\bzooms?\b/)) c.zoom = "slow";
  if (has(/\b(crop|fill the (screen|frame)|full[- ]screen)\b/)) c.framing = "crop";
  if (has(/\b(vertical|9:16|reels?|shorts)\b/)) c.aspect = "9:16";
  return c;
}

const nearest = (w: number, h: number): Aspect => (w / h < 0.8 ? "9:16" : w / h > 1.3 ? "16:9" : "1:1");
export const paceOf = (avgShot: number): Characteristics["pace"] => (avgShot < 3 ? "fast" : avgShot > 7 ? "slow" : "medium");

/** Measurements from a reference video the user uploaded and may use. */
export function fromAnalysis(media: EditMedia, a: MediaAnalysis): { characteristics: Characteristics; limitations: string[] } {
  const d = media.probe.duration, shots = a.scenes.length + 1;
  const words = a.transcript.segments.reduce((n, s) => n + (s.words.length || s.text.split(/\s+/).length), 0);
  const silent = a.silences.reduce((n, [s, e]) => n + (e - s), 0);
  const characteristics: Characteristics = {
    avgShotSec: Math.round((d / shots) * 10) / 10, pace: paceOf(d / shots), cutsPerMinute: Math.round((a.scenes.length / d) * 600) / 10,
    aspect: nearest(media.probe.width, media.probe.height), transition: a.fades > 1 ? "fade" : "cut",
    silenceRatio: media.probe.hasAudio ? Math.round((silent / d) * 100) / 100 : undefined,
    wordsPerMinute: words ? Math.round((words / d) * 60) : undefined,
  };
  const limitations = ["Caption placement, styling and subject framing cannot be read: no visual model is available.", "Crossfades and motion graphics are not detected; only hard cuts and fades through black."];
  if (a.transcript.status !== "done") limitations.push(`Narration pace not measured: ${a.transcript.detail}`);
  return { characteristics, limitations };
}

/** An observation the team already recorded. Only derived patterns are used, never the source caption or footage. */
export function fromObservation(i: Insight): { characteristics: Characteristics; limitations: string[]; text: string } {
  const text = i.analysis ? `${i.analysis.hookType}. ${i.analysis.pattern}` : "";
  return {
    text, characteristics: fromDescription(text),
    limitations: ["A written observation: no video was measured.", ...(i.analysis ? [] : ["This observation has no style analysis yet, so it adds no editing characteristics."])],
  };
}

export function normalizeUrl(value: unknown): string | null {
  try {
    const u = new URL(String(value).trim());
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || String(value).length > 300) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|igsh|si$|feature$)/i.test(k)) u.searchParams.delete(k);
    return `https://${host}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch { return null; }
}

/** Later entries fill gaps; explicit descriptions beat measurements. */
export function mergeStyle(refs: { kind: string; status: string; characteristics: Characteristics }[]): Characteristics {
  const rank = (k: string) => (k === "description" ? 0 : k === "video" ? 1 : 2);
  const out: Record<string, unknown> = {};
  for (const r of [...refs].filter(r => r.status === "usable").sort((a, b) => rank(a.kind) - rank(b.kind)))
    for (const [k, v] of Object.entries(r.characteristics)) if (v !== undefined && out[k] === undefined) out[k] = v;
  return out as Characteristics;
}
