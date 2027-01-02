/** How much of each pause to keep. A pause at the end of a thought or before a figure is part of the delivery;
 *  one in the middle of a phrase is a hesitation. A cut never reaches into a word. */
import type { Word } from "./types.ts";

export const KEEP = { hesitation: 0.2, sentence: 0.35, deliberate: 0.6 } as const;
/** Shorter than this, a dip between words is just how speech sounds. */
const HESITATION = 0.35;

export function kindOfPause(before: Word | undefined, after: Word | undefined): keyof typeof KEEP {
  if (!before || !after) return "sentence";
  if (/[?!]["”']?$/.test(before.word) || /^[₹$]?\p{N}/u.test(after.word)) return "deliberate";
  return /[.।…:;,]["”']?$/.test(before.word) ? "sentence" : "hesitation";
}

/** The parts to remove, from measured quiet (long silences and short dips) and the word times. */
export function pauseCuts(words: Word[], silences: [number, number][], dips: [number, number][], duration: number): [number, number][] {
  const quiet = [...silences, ...dips.filter(([s, e]) => e - s >= HESITATION && !silences.some(([a, b]) => s < b && e > a))].sort((a, b) => a[0] - b[0]);
  return quiet.flatMap(([s, e]): [number, number][] => {
    const mid = (s + e) / 2;
    const before = words.findLast(w => (w.start + w.end) / 2 < mid), after = words.find(w => (w.start + w.end) / 2 >= mid);
    // Where word times and the measured quiet disagree, the narrower span is the safe one.
    const from = Math.max(s, before?.end ?? 0), to = Math.min(e, after?.start ?? duration);
    // Before the first word and after the last there is no delivery to protect.
    const keep = before && after ? KEEP[kindOfPause(before, after)] : words.length ? 0.15 : KEEP.sentence;
    const half = before && after ? keep / 2 : 0;
    const start = before ? from + (after ? half : keep) : from, end = after ? to - (before ? half : keep) : to;
    // Without words there is nothing to say a short dip is a hesitation, so only real silences are cut.
    if (!words.length && !silences.some(([a, b]) => a === s && b === e)) return [];
    return end - start >= 0.12 ? [[start, end]] : [];
  });
}

/** Where to divide the footage instead of `t`, when `t` falls inside a word: the nearest pause, or failing that the nearest edge of a
 *  word, no further than 0.6 s off and inside [min, max]. It lands on a whole frame of the clip that starts at `start`, so the two
 *  halves together are exactly as long as the clip was. A moment that cuts no word is returned as it is. */
export function speechSplit(t: number, words: Word[], quiet: [number, number][], clip: { start: number; min: number; max: number; speed: number; fps: number }): number {
  const inside = (x: number) => words.some(w => w.start + 0.005 < x && x < w.end - 0.005);
  if (!inside(t)) return t;
  const near = (list: number[]) => list.filter(p => p >= clip.min && p <= clip.max && Math.abs(p - t) <= 0.6).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
  const pauses = quiet.flatMap(([s, e]) => {
    const mid = (s + e) / 2, from = Math.max(s, words.findLast(w => (w.start + w.end) / 2 < mid)?.end ?? s), to = Math.min(e, words.find(w => (w.start + w.end) / 2 >= mid)?.start ?? e);
    return to - from >= 0.08 ? [Math.max(from + 0.04, Math.min(to - 0.04, t))] : [];
  });
  const best = near(pauses) ?? near(words.flatMap(w => [w.start, w.end]).filter(x => !inside(x)));
  if (best === undefined) return t;
  const k = ((best - clip.start) / clip.speed) * clip.fps, frames = [Math.floor(k), Math.ceil(k)].map(n => Math.round((clip.start + (n * clip.speed) / clip.fps) * 1000) / 1000);
  return frames.sort((a, b) => Number(inside(a)) - Number(inside(b)) || Math.abs(a - best) - Math.abs(b - best))[0];
}
