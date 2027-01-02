/** Checks what the speech model returned before anyone relies on it. Nothing is ever added to what was heard: word times
 *  that cannot be right are evened out, and passages that are missing or doubtful are named for a person to check. */
import type { Transcript, TranscriptWarning } from "./types.ts";

const round = (n: number) => Math.round(n * 1000) / 1000;
const SHORT = 0.05, ROOM = 0.08;

/** Every word inside the recording, in order, and long enough to be shown and cut around. */
export function repairWords(segments: Transcript["segments"], duration: number): { segments: Transcript["segments"]; warnings: TranscriptWarning[] } {
  const all = segments.map(s => ({ ...s, words: s.words.filter(w => w.start < duration && w.end >= 0).map(w => ({ ...w })) }));
  const words = all.flatMap(s => s.words), was = words.map(w => [w.start, w.end]);
  words.forEach((w, i) => { w.start = Math.max(w.start, words[i - 1]?.end ?? 0); w.end = Math.min(duration, Math.max(w.end, w.start)); });
  for (let i = 0; i < words.length; i++) {
    if (words[i].end - words[i].start >= SHORT) continue;
    // The silence after it first; then neighbours on both sides are taken in until each of them has room.
    let lo = i, hi = i;
    const until = () => Math.max(words[hi].end, Math.min(words[hi + 1]?.start ?? duration, words[lo].start + (hi - lo + 1) * ROOM));
    while (until() - words[lo].start < (hi - lo + 1) * ROOM && (lo > 0 || hi < words.length - 1)) {
      if (lo > 0) lo--;
      if (hi < words.length - 1 && until() - words[lo].start < (hi - lo + 1) * ROOM) hi++;
    }
    const from = words[lo].start, span = until() - from, letters = words.slice(lo, hi + 1).reduce((n, w) => n + w.word.length + 1, 0);
    let at = from;
    for (let k = lo; k <= hi; k++) {
      // Long enough for any word first, and what is left by the length of each.
      const share = SHORT + (Math.max(0, span - (hi - lo + 1) * SHORT) * (words[k].word.length + 1)) / letters;
      words[k].start = at; words[k].end = at = Math.min(duration, at + share);
    }
    i = hi;
  }
  words.forEach(w => { w.start = round(w.start); w.end = round(w.end); });
  // The third decimal is only how the times are written; a real change is more than that.
  const touched = words.filter((w, i) => Math.abs(w.start - was[i][0]) > 0.002 || Math.abs(w.end - was[i][1]) > 0.002).map(w => w.start);
  const out = all.filter(s => s.text && (s.words.length || s.end > s.start)).map(s => s.words.length ? { ...s, start: s.words[0].start, end: s.words.at(-1)!.end } : { ...s, end: Math.min(s.end, duration) });
  return { segments: out, warnings: touched.length ? [{ kind: "timing", start: touched[0], end: touched.at(-1)!, note: `The times of ${touched.length} word(s) were not usable and are estimates` }] : [] };
}

/** Stretches with sound and no words, and passages the model was unsure of. */
export function doubts(t: Transcript, silences: [number, number][], duration: number): TranscriptWarning[] {
  const words: { start: number; end: number }[] = t.segments.flatMap((s): { start: number; end: number }[] => s.words.length ? s.words : [s]);
  const covered = [...silences, ...words.map(w => [w.start, w.end] as [number, number]), ...(t.warnings ?? []).filter(w => w.kind === "missing").map(w => [w.start, w.end] as [number, number])].sort((a, b) => a[0] - b[0]);
  const out: TranscriptWarning[] = [];
  let at = 0;
  for (const [s, e] of [...covered, [duration, duration] as [number, number]]) {
    if (s - at >= 2) out.push({ kind: "no-words", start: round(at), end: round(s), note: "There is sound here but no words were heard" });
    at = Math.max(at, e);
  }
  for (const s of t.segments) if ((s.logprob ?? 0) < -0.7) out.push({ kind: "unsure", start: s.start, end: s.end, note: "The speech model was unsure of these words. It may have the language wrong" });
  return out;
}

export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
