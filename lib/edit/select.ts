/** Deterministic footage selection: what is waste, what is strong, and what fits a target length. No model. */
import type { Written } from "./written.ts";
import type { EditMedia, MediaAnalysis, RemovalReason, Word } from "./types.ts";

export interface Segment { id: string; mediaId: string; start: number; end: number; text: string }
/** `written`: what the captions of this edit have said so far. It outranks the transcript. */
export type Source = { media: EditMedia; analysis: MediaAnalysis; written?: Written[] };
export interface Dropped { mediaId: string; start: number; end: number; reason: RemovalReason }
export interface Score { total: number; relevance: number; information: number; hook: number; visual: number; pacing: number }

const round = (n: number) => Math.round(n * 1000) / 1000;
export const tokens = (s: string) => s.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];
const wordsIn = (a: MediaAnalysis, start: number, end: number): Word[] =>
  a.transcript.segments.flatMap(s => s.words).filter(w => (w.start + w.end) / 2 >= start && (w.start + w.end) / 2 < end);
const textOf = (a: MediaAnalysis, start: number, end: number) => {
  const w = wordsIn(a, start, end);
  return w.length ? w.map(x => x.word).join(" ") : a.transcript.segments.filter(t => t.start < end && t.end > start).map(t => t.text).join(" ");
};

/** Sentence-sized units, divided at a measured pause, or where words end a sentence and leave a real gap.
 *  Speech recognition rarely punctuates Hindi, so the pauses in the sound carry most of the boundaries. */
export function sentences(s: Segment, a: MediaAnalysis): Segment[] {
  const words = wordsIn(a, s.start, s.end);
  const points = [s.start];
  for (let i = 0; i + 1 < words.length; i++) {
    const gap = words[i + 1].start - words[i].end;
    const from = (words[i].start + words[i].end) / 2, to = (words[i + 1].start + words[i + 1].end) / 2;
    const pause = (a.pauses ?? []).map(([x, y]) => ({ mid: (x + y) / 2, long: y - x })).find(p => p.long >= 0.15 && p.mid > from && p.mid < to);
    const ends = !!pause || (gap >= 0.1 && (/[.?!।]$/.test(words[i].word) || gap >= 0.45));
    const at = round(pause ? pause.mid : words[i].end + gap / 2);
    if (ends && at - points.at(-1)! >= 0.6 && s.end - at >= 0.6) points.push(at);
  }
  points.push(s.end);
  return points.slice(1).map((end, i) => ({ ...s, start: points[i], end, text: textOf(a, points[i], end) }));
}

const RETAKE = /\b(let me (start|say|try|do) (that |this |it )?(again|over)|start (again|over)|one more time|sorry,? (let me|again)|cut that)\b|फिर से (बोल|शुरू|करत)|दोबारा (बोल|शुरू)/i;
const FILLER = /^(u+m+|u+h+|uh+m+|hm+m|erm+)[,.]?$/i;

/** The same opening said twice in a row: the first attempt is the discarded take. */
function isRetake(first: string, next: string) {
  const a = tokens(first), b = tokens(next);
  if (a.length < 3 || b.length < a.length * 0.8 || /[?]$/.test(first.trim())) return false;
  let same = 0;
  while (same < a.length && a[same] === b[same]) same++;
  return same >= Math.max(3, Math.ceil(a.length * 0.8));
}

/** A take begun again: the same opening words come round shortly after and carry on. The first attempt, from
 *  its start up to the restart, is what was abandoned. Parallel phrasing ("if you want to grow, if you want to
 *  save") shares too few words to count. */
export function restarts(words: Word[]): [number, number][] {
  const plain = words.map(w => tokens(w.word).join(""));
  // How much of the first attempt comes round again, in order. An abandoned take is mostly repeated;
  // a parallel sentence shares only its frame.
  const repeated = (i: number, j: number) => {
    const a = plain.slice(i, j), b = plain.slice(j, j + a.length + 3);
    let row = new Array(b.length + 1).fill(0);
    for (const x of a) { const next = [0]; b.forEach((y, k) => next.push(x && x === y ? row[k] + 1 : Math.max(next[k], row[k + 1]))); row = next; }
    return row[b.length] / a.length;
  };
  const out: [number, number][] = [];
  for (let i = 0; i < words.length; i++) {
    // Seven words at least: shorter echoes are usually a list or a refrain.
    for (let j = i + 7; j < Math.min(words.length - 2, i + 40); j++) {
      if (!plain[i] || ![0, 1, 2].every(k => plain[i + k] === plain[j + k]) || repeated(i, j) < 0.75) continue;
      out.push([i ? (words[i - 1].end + words[i].start) / 2 : words[i].start, (words[j - 1].end + words[j].start) / 2]);
      i = j - 1;
      break;
    }
  }
  return out;
}

/** Word-level waste inside one unit: fillers and immediately repeated phrases, cut only where there is a gap. */
function inside(s: Segment, a: MediaAnalysis): Dropped[] {
  const w = wordsIn(a, s.start, s.end), out: Dropped[] = [];
  const plain = w.map(x => tokens(x.word).join(""));
  const boundary = (i: number) => (i <= 0 ? s.start : i >= w.length ? s.end : round((w[i - 1].end + w[i].start) / 2));
  for (let i = 0; i < w.length; i++) {
    if (FILLER.test(w[i].word) && (i === 0 || w[i].start - w[i - 1].end >= 0.04) && (i === w.length - 1 || w[i + 1].start - w[i].end >= 0.04)) {
      out.push({ mediaId: s.mediaId, start: boundary(i), end: boundary(i + 1), reason: "filler" });
      continue;
    }
    for (let n = 4; n >= 1; n--) {
      // A single doubled word is often intended ("very very"), so it needs an audible hesitation.
      if (i + 2 * n > w.length || !plain.slice(i, i + n).every((t, k) => t && t === plain[i + n + k])) continue;
      if (n === 1 && w[i + 1].start - w[i].end < 0.12) continue;
      out.push({ mediaId: s.mediaId, start: boundary(i), end: boundary(i + n), reason: "repeated" });
      i += n - 1;
      break;
    }
  }
  return out.filter(d => d.end - d.start >= 0.12);
}

export function refine(segments: Segment[], sources: Source[]): { units: Segment[]; dropped: Dropped[] } {
  const by = new Map(sources.map(s => [s.media.id, s.analysis]));
  const all = segments.flatMap(s => (by.get(s.mediaId)!.transcript.segments.some(t => t.words.length) ? sentences(s, by.get(s.mediaId)!) : [s]));
  const dropped: Dropped[] = [], gone = new Set<number>();
  const drop = (i: number, reason: RemovalReason) => { if (!gone.has(i)) { gone.add(i); dropped.push({ mediaId: all[i].mediaId, start: all[i].start, end: all[i].end, reason }); } };
  all.forEach((u, i) => {
    if (RETAKE.test(u.text)) {
      drop(i, "false start");
      const before = all[i - 1];
      if (before?.mediaId === u.mediaId && !/[.?!।]$/.test(before.text.trim())) drop(i - 1, "false start");
    } else if (all[i + 1]?.mediaId === u.mediaId && isRetake(u.text, all[i + 1].text)) drop(i, "repeated");
  });
  // Looked for across the whole recording: an abandoned take often runs over a pause.
  const again = new Map(sources.map(s => [s.media.id, restarts(s.analysis.transcript.segments.flatMap(t => t.words))]));
  const units: Segment[] = [];
  all.forEach((u, i) => {
    if (gone.has(i)) return;
    const retaken = again.get(u.mediaId)!.map(([s, e]) => ({ mediaId: u.mediaId, start: round(Math.max(u.start, s)), end: round(Math.min(u.end, e)), reason: "false start" as const })).filter(d => d.end - d.start >= 0.12);
    const cuts = [...inside(u, by.get(u.mediaId)!).filter(c => !retaken.some(r => c.start < r.end && c.end > r.start)), ...retaken].sort((a, b) => a.start - b.start);
    dropped.push(...cuts);
    const heard = by.get(u.mediaId)!.transcript.segments.some(t => t.words.length);
    let from = u.start;
    for (const c of [...cuts, { start: u.end, end: u.end }]) {
      // Beside a cut, a moment without words is what the cut left over, not something to show.
      const stray = cuts.length > 0 && heard && c.start - from < 1 && !wordsIn(by.get(u.mediaId)!, from, c.start).length;
      if (stray && c.start - from >= 0.05) dropped.push({ mediaId: u.mediaId, start: from, end: c.start, reason: "silence" });
      else if (c.start - from >= 0.3) units.push({ ...u, start: from, end: c.start, text: textOf(by.get(u.mediaId)!, from, c.start) });
      from = Math.max(from, c.end);
    }
  });
  return { units: units.map((u, i) => ({ ...u, id: `s${i + 1}` })), dropped };
}

const STOP = new Set("a an and are as at be but by for from has have i in is it its of on or so that the this to was we were will with you your our my me do does can just like make video reel about".split(" "));
const HOOK = /\?|\d|\b(how|why|what|stop|never|always|mistake|secret|best|worst|most|don't|you)\b|कैसे|क्यों|क्या|\b(kaise|kyun|kyu|kya)\b/i;

/** Several independent signals, each 0 to 1. Only speech, timing and simple picture measurements are used. */
export function score(u: Segment, index: number, count: number, a: MediaAnalysis, about: string): Score {
  const words = tokens(u.text), seconds = Math.max(0.3, u.end - u.start);
  const topic = new Set(tokens(about).filter(t => t.length > 2 && !STOP.has(t)));
  const content = words.filter(t => !STOP.has(t));
  const relevance = topic.size && content.length ? Math.min(1, (content.filter(t => topic.has(t)).length * 3) / content.length) : 0;
  const information = Math.min(1, new Set(content).size / seconds / 2.5 + (/\d/.test(u.text) ? 0.2 : 0));
  const hook = (HOOK.test(u.text) ? 0.6 : 0) + (index < count / 3 ? 0.4 : 0);
  const seen = (a.quality ?? []).filter(q => q.t >= u.start && q.t <= u.end);
  const mean = (k: "luma" | "blur") => seen.reduce((n, q) => n + q[k], 0) / seen.length;
  const visual = seen.length ? Math.max(0, 1 - Math.abs(mean("luma") - 120) / 120) * 0.5 + Math.max(0, 1 - Math.max(0, mean("blur") - 4) / 8) * 0.5 : 0.5;
  const rate = words.length / seconds;
  const pacing = words.length ? Math.max(0, 1 - Math.abs(rate - 2.6) / 2.6) : 0.3;
  const total = 0.3 * relevance + 0.25 * information + 0.2 * hook + 0.15 * visual + 0.1 * pacing;
  return { total: round(total), relevance: round(relevance), information: round(information), hook: round(hook), visual: round(visual), pacing: round(pacing) };
}

/** Keeps the strongest units up to the target length, always with an opening, and in the original order. */
export function fitTarget(units: Segment[], sources: Source[], about: string, target: number): Segment[] {
  const length = (u: Segment) => u.end - u.start;
  if (units.reduce((n, u) => n + length(u), 0) <= target * 1.1) return units;
  const by = new Map(sources.map(s => [s.media.id, s.analysis]));
  const scored = units.map((u, i) => ({ u, i, s: score(u, i, units.length, by.get(u.mediaId)!, about) }));
  const opening = [...scored.slice(0, Math.max(1, Math.ceil(units.length / 3)))].sort((a, b) => b.s.hook + b.s.total - a.s.hook - a.s.total)[0];
  const keep = new Set([opening.i]);
  let total = length(opening.u);
  // Continuity: a unit next to one already kept is preferred over an equal one elsewhere.
  for (;;) {
    let best: (typeof scored)[number] | undefined, value = -1;
    for (const c of scored) {
      if (keep.has(c.i) || total + length(c.u) > target * 1.1) continue;
      // A short piece is often the tail of a sentence: it is only kept straight after what leads into it.
      if (length(c.u) < 2 && !keep.has(c.i - 1)) continue;
      const v = c.s.total + (keep.has(c.i - 1) || keep.has(c.i + 1) ? 0.08 : 0);
      if (v > value) { best = c; value = v; }
    }
    if (!best) break;
    keep.add(best.i); total += length(best.u);
  }
  return units.filter((_, i) => keep.has(i));
}
