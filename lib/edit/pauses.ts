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
