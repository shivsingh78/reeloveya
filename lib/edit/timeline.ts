/** Pure timeline arithmetic, shared by planning, revision, rendering and the editor page. */
import type { Aspect, Clip, Cue, Element, EditMedia, MediaAnalysis } from "./types.ts";

export const FPS = 30;
/** The most clips one plan may hold. Going over is an error or a coarser division, never dropped footage. */
export const MAX_CLIPS = 80;
const round = (n: number) => Math.round(n * 1000) / 1000;
export const SIZES: Record<Aspect, { width: number; height: number }> = { "9:16": { width: 540, height: 960 }, "1:1": { width: 540, height: 540 }, "16:9": { width: 960, height: 540 } };
/** Where words are not covered by the buttons and texts of the apps that show the video. */
export const SAFE = { vertical: { left: 0.03, right: 0.97, top: 0.05, bottom: 0.86 }, other: { left: 0.02, right: 0.98, top: 0.02, bottom: 0.97 } };
export const frameCount = (c: Clip) => Math.max(1, Math.round(((c.end - c.start) / (c.speed ?? 1) + (c.tail ?? 0)) * FPS));
/** Output length: each crossfade overlaps two clips. */
export const planDuration = (clips: Clip[]) => clips.reduce((n, c) => n + frameCount(c) / FPS - (c.transition.type === "crossfade" ? c.transition.duration : 0), 0);

/** Loudness values for each second of sound, for drawing. */
export const WAVE = 50;
/** How the small stills of a recording are laid out in their one picture: one every so many seconds, row by row. */
export function stripOf(probe: { duration: number; width: number; height: number }) {
  const count = Math.max(1, Math.min(120, Math.ceil(probe.duration))), every = Math.round((probe.duration / count) * 1000) / 1000, height = 64, columns = Math.min(10, count);
  return { count, every, columns, rows: Math.ceil(count / columns), height, width: Math.max(16, Math.min(160, Math.round((height * probe.width) / probe.height / 2) * 2)) };
}

export interface Placed { c: Clip; i: number; from: number; length: number }
/** Where each clip sits in the finished video. */
export function place(clips: Clip[]): Placed[] {
  let at = 0;
  return clips.map((c, i) => {
    if (i && c.transition.type === "crossfade") at -= c.transition.duration;
    const item = { c, i, from: at, length: frameCount(c) / FPS };
    at += item.length;
    return item;
  });
}
/** A free layer as one clip sees it: when it starts and ends, in seconds from the start of that clip. */
export interface Overlay { element: Element; from: number; to: number }
/** When a free layer shows in the finished video. It hangs on a moment of a clip, so it moves with what is said there. */
export function shows(placed: Placed[], e: Element): { from: number; to: number } | undefined {
  const p = placed.find(x => x.c.id === e.clip);
  if (!p) return undefined;
  const from = p.from + Math.max(0, Math.min(p.length - 1 / FPS, (e.at - p.c.start) / (p.c.speed ?? 1)));
  return { from, to: from + e.seconds };
}
export const overlaysFor = (placed: Placed[], elements: Element[] = []): Overlay[][] => {
  const all = elements.filter(e => !e.hidden && e.kind !== "sound").map(element => ({ element, t: shows(placed, element) }));
  return placed.map(p => all.flatMap(({ element, t }) => t && t.from < p.from + p.length - 0.001 && t.to > p.from + 0.001 ? [{ element, from: round(t.from - p.from), to: round(t.to - p.from) }] : []));
};

/** Where a layer is, and how large, so many seconds after it appeared. */
export function moveAt(e: Pick<Element, "x" | "y" | "moves">, t: number): { x: number; y: number; scale: number } {
  const path = e.moves ?? [], first = path[0];
  if (!first) return { x: e.x, y: e.y, scale: 1 };
  const all = first.at > 0 ? [{ at: 0, x: e.x, y: e.y, scale: 1 }, ...path] : path, i = all.findLastIndex(q => q.at <= t), a = all[Math.max(0, i)], b = all[i + 1];
  if (i < 0 || !b) return { x: a.x, y: a.y, scale: a.scale };
  const u = (t - a.at) / (b.at - a.at), mid = (k: "x" | "y" | "scale") => a[k] + (b[k] - a[k]) * u;
  return { x: mid("x"), y: mid("y"), scale: mid("scale") };
}
/** How loud a video or sound layer is; 0 when it is not heard at all. */
export const heard = (e: Element) => e.hidden || (e.kind !== "sound" && e.kind !== "video") ? 0 : e.volume ?? (e.kind === "sound" ? 1 : 0);

const between = (points: [number, number][], t: number) => {
  const i = points.findLastIndex(p => p[0] <= t), a = points[Math.max(0, i)], b = points[i + 1];
  return i < 0 || !b ? a[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
};
/** The camera of a clip, held still where it is at this moment. */
export function heldAt(c: Clip, source: number): Clip {
  const speed = c.speed ?? 1, t = (source - c.start) / speed, seconds = (c.end - c.start) / speed;
  const still: Clip = { ...c, start: source, end: source + 1 / FPS, captions: [], transition: { type: "cut", duration: 0 }, speed: undefined, tail: undefined, track: undefined, keyframes: undefined, ...(c.track?.length ? { cropX: between(c.track, t) } : {}) };
  if (c.keyframes?.length) {
    const k = c.keyframes, i = k.findLastIndex(p => p.at <= source), a = k[Math.max(0, i)], b = k[i + 1] ?? a, u = i < 0 || a === b ? 0 : (source - a.at) / (b.at - a.at), e = u * u * (3 - 2 * u);
    const mid = (key: "scale" | "x" | "y") => a[key] + (b[key] - a[key]) * e;
    still.keyframes = [{ at: source, scale: mid("scale"), x: mid("x"), y: mid("y") }];
  } else if (c.zoom === "slow") { still.zoom = "none"; still.keyframes = [{ at: source, scale: 1 + (0.06 * t) / seconds, x: 0.5, y: 0.5 }]; }
  return still;
}

/** Short caption lines timed from word timestamps. */
export function cuesFor(a: MediaAnalysis, start: number, end: number): Cue[] {
  const words = a.transcript.segments.flatMap(s => s.words.length ? s.words : [{ start: s.start, end: s.end, word: s.text }])
    .filter(w => (w.start + w.end) / 2 >= start && (w.start + w.end) / 2 < end);
  const cues: Cue[] = [];
  let line: typeof words = [];
  const flush = () => {
    if (!line.length) return;
    const from = Math.max(start, line[0].start), to = Math.min(end, line.at(-1)!.end + 0.15);
    const text = line.map(w => w.word).join(" ").slice(0, 90);
    if (to > from && text) cues.push({ start: round(from), end: round(to), text, words: line.slice(0, 12).map(w => ({ start: round(Math.max(from, w.start)), end: round(Math.min(to, Math.max(w.end, w.start))), word: w.word.slice(0, 60) })) });
    line = [];
  };
  for (const w of words) {
    const length = [...line, w].map(x => x.word).join(" ").length;
    // The last word of a sentence stays with its line, so it is not left alone on screen.
    const closing = /[.?!।]$/.test(w.word) && length <= 44;
    if (line.length && (w.start - line.at(-1)!.end > 0.5 || (!closing && (length > 34 || line.length >= 6)))) flush();
    line.push(w);
    if (/[.?!।]$/.test(w.word)) flush();
  }
  flush();
  // Lines never overlap.
  cues.forEach((c, i) => { if (cues[i + 1]) c.end = Math.min(c.end, cues[i + 1].start); });
  return cues.filter(c => c.end - c.start > 0.05);
}

/** Crop position that keeps the subject centred, as far as the frame allows. */
export function cropFor(media: EditMedia, analysis: MediaAnalysis, aspect: Aspect, from = 0, to = Infinity): number {
  const share = (SIZES[aspect].width / SIZES[aspect].height) / (media.probe.width / media.probe.height);
  if (!analysis.subject || share >= 1) return 0.5;
  // The face position during this clip, falling back to where it usually is.
  const here = (analysis.faces ?? []).filter(f => f.t >= from && f.t <= to).map(f => f.cx).sort((a, b) => a - b);
  const cx = here.length ? here[Math.floor(here.length / 2)] : analysis.subject.cx;
  return round(Math.min(1, Math.max(0, (cx - share / 2) / (1 - share))));
}
