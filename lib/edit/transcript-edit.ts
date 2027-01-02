/** A person's corrections to a transcript: words, lines, added passages and search and replace. Times are seconds of the
 *  source recording, and only what is asked for moves. Safe to use in the browser. */
import { z } from "zod";
import type { MediaAnalysis, Transcript, Word } from "./types.ts";

const time = z.number().min(0).max(86400), text = z.string().max(2000), index = z.number().int().min(0).max(100000);
export const transcriptOp = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("word"), segment: index, word: index, text: z.string().max(60).optional(), start: time.optional(), end: time.optional() }),
  z.strictObject({ op: z.literal("segment"), segment: index, text }),
  z.strictObject({ op: z.literal("add"), start: time, end: time, text: text.min(1) }),
  z.strictObject({ op: z.literal("replace"), find: z.string().min(1).max(200), with: z.string().max(200) }),
  z.strictObject({ op: z.literal("dismiss"), warning: index }),
]);
export type TranscriptOp = z.infer<typeof transcriptOp>;

const round = (n: number) => Math.round(n * 1000) / 1000;
const tokens = (s: string) => s.split(/\s+/).filter(Boolean);
export const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
const middle = (w: { start: number; end: number }) => (w.start + w.end) / 2;
/** Words over a stretch of time, each by its length. The times are estimates. */
const spread = (list: string[], start: number, end: number): Word[] => {
  const letters = list.reduce((n, w) => n + w.length + 1, 0);
  let at = start;
  return list.map(word => { const from = at; at += ((end - start) * (word.length + 1)) / letters; return { word, start: round(from), end: round(at), p: 1 }; });
};

/** New wording for a run of words. Words left as they were keep their times; only the changed middle is timed again. */
function rewrite(old: Word[], next: string[]): Word[] {
  if (next.length === old.length) return old.map((w, i) => w.word === next[i] ? w : { ...w, word: next[i], p: 1 });
  let head = 0, tail = 0;
  while (head < old.length && head < next.length && old[head].word === next[head]) head++;
  while (tail < old.length - head && tail < next.length - head && old.at(-1 - tail)!.word === next.at(-1 - tail)) tail++;
  // Words put in between two others need time from one of them.
  if (old.length - head - tail === 0 && next.length > old.length) { if (head > 0) head--; else if (tail > 0) tail--; }
  const gone = old.slice(head, old.length - tail), come = next.slice(head, next.length - tail);
  return [...old.slice(0, head), ...(come.length && gone.length ? spread(come, gone[0].start, gone.at(-1)!.end) : []), ...old.slice(old.length - tail)];
}

export class TranscriptError extends Error {}
const fail = (why: string): never => { throw new TranscriptError(why); };

/** Returns a new transcript; the given one is not changed. */
export function editTranscript(input: Transcript, ops: TranscriptOp[], duration: number): Transcript {
  const t = structuredClone(input), touched: [number, number][] = [];
  let changed = false;
  for (const o of ops) {
    if (o.op === "dismiss") { if (!t.warnings?.[o.warning]) fail("There is no such warning."); t.warnings!.splice(o.warning, 1); changed = true; continue; }
    if (o.op === "add") {
      if (!(o.end > o.start) || o.end > duration + 0.01) fail("The new words need a start and an end inside the recording.");
      if (t.segments.some(s => s.words.some(w => w.start < o.end - 0.01 && w.end > o.start + 0.01))) fail("There are already words in that time. Edit them instead.");
      const words = spread(tokens(o.text), o.start, o.end);
      if (!words.length) fail("Type the words that were said.");
      t.segments.push({ start: o.start, end: o.end, text: words.map(w => w.word).join(" "), words });
      t.segments.sort((a, b) => a.start - b.start);
      touched.push([o.start, o.end]); changed = true; continue;
    }
    if (o.op === "replace") {
      const find = tokens(o.find).map(bare).filter(Boolean), put = tokens(o.with);
      if (!find.length) fail("Type the words to look for.");
      for (const s of t.segments) {
        const next: Word[] = [];
        let found = false;
        for (let i = 0; i < s.words.length;) {
          const here = s.words.slice(i, i + find.length);
          if (here.length === find.length && here.every((w, k) => bare(w.word) === find[k])) {
            // The punctuation around what is replaced stays.
            const before = /^[^\p{L}\p{M}\p{N}]*/u.exec(here[0].word)![0], after = /[^\p{L}\p{M}\p{N}]*$/u.exec(here.at(-1)!.word)![0];
            const said = put.map((w, k) => (k === 0 ? before : "") + w + (k === put.length - 1 ? after : ""));
            if (said.length === here.length) next.push(...here.map((w, k) => ({ ...w, word: said[k], p: 1 })));
            else if (said.length) next.push(...spread(said, here[0].start, here.at(-1)!.end));
            touched.push([here[0].start, here.at(-1)!.end]); found = changed = true; i += find.length;
          } else next.push(s.words[i++]);
        }
        if (found) s.words = next;
      }
      continue;
    }
    const s = t.segments[o.segment] ?? fail("That line is no longer there.");
    if (o.op === "segment") {
      const next = tokens(o.text), words = rewrite(s.words, next);
      if (words.map(w => w.word).join(" ") === s.words.map(w => w.word).join(" ")) continue;
      touched.push([s.start, s.end]); s.words = words; changed = true; continue;
    }
    const w = s.words[o.word] ?? fail("That word is no longer there.");
    if (o.text !== undefined && !o.text.trim()) { s.words.splice(o.word, 1); touched.push([w.start, w.end]); changed = true; continue; }
    // A time that is not being changed stays exactly as stored, and is not judged.
    const moved = (to: number | undefined, from: number) => to === undefined || Math.abs(to - from) < 0.0006 ? from : round(to);
    const start = moved(o.start, w.start), end = moved(o.end, w.end);
    if (start !== w.start || end !== w.end) {
      const all = t.segments.flatMap(x => x.words), i = all.indexOf(w), from = all[i - 1]?.end ?? 0, to = all[i + 1]?.start ?? duration;
      if (end - start < 0.049) fail("A word needs at least 0.05 s.");
      if (start < from - 0.001 || end > Math.min(to, duration) + 0.001) fail(`This word can run from ${round(from)} to ${round(Math.min(to, duration))} s, between its neighbours.`);
    }
    const said = o.text?.trim() ?? w.word;
    if (said === w.word && start === w.start && end === w.end) continue;
    touched.push([Math.min(w.start, start), Math.max(w.end, end)]);
    Object.assign(w, { word: said, start, end, p: 1 }); changed = true;
  }
  if (!changed) fail("That would change nothing.");
  t.segments = t.segments.filter(s => s.words.length || !input.segments.length).map(s => {
    const words = s.words, mine = touched.some(([a, b]) => s.start < b && s.end > a);
    const { logprob, ...rest } = s;
    return { ...rest, ...(mine || logprob === undefined ? {} : { logprob }), start: words[0]?.start ?? s.start, end: words.at(-1)?.end ?? s.end, text: words.map(w => w.word).join(" ") };
  });
  // What a person has since written over is no longer a doubt.
  if (t.warnings) t.warnings = t.warnings.filter(w => !touched.some(([a, b]) => w.start < b && w.end > a));
  t.edited = true;
  return t;
}

/** The stretch of the recording in which two transcripts differ. */
export function differs(a: Transcript, b: Transcript): [number, number] | undefined {
  const key = (w: Word) => `${w.start}|${w.end}|${w.word}`, words = (t: Transcript) => t.segments.flatMap(s => s.words);
  const in_ = (list: Word[]) => new Set(list.map(key)), [was, now] = [words(a), words(b)], [had, has] = [in_(was), in_(now)];
  const odd = [...was.filter(w => !has.has(key(w))), ...now.filter(w => !had.has(key(w)))];
  return odd.length ? [Math.min(...odd.map(w => w.start)), Math.max(...odd.map(w => w.end))] : undefined;
}

/** The transcript with one stretch heard again: its words and doubts there replaced, everything else as it was. */
export function spliced(t: Transcript, heard: Transcript, from: number, to: number): Transcript {
  const inside = (w: { start: number; end: number }) => middle(w) >= from && middle(w) < to;
  const keep = t.segments.flatMap(s => { const words = s.words.filter(w => !inside(w)); return words.length === s.words.length ? [s] : words.length ? [{ start: words[0].start, end: words.at(-1)!.end, text: words.map(w => w.word).join(" "), words }] : []; });
  const added = heard.segments.flatMap(s => { const words = s.words.filter(inside); return words.length ? [{ ...s, words, start: words[0].start, end: words.at(-1)!.end, text: words.map(w => w.word).join(" ") }] : []; });
  const warnings = [...(t.warnings ?? []).filter(w => w.end <= from || w.start >= to), ...(heard.warnings ?? []).filter(w => w.start < to && w.end > from)].sort((a, b) => a.start - b.start);
  const { warnings: _w, ...rest } = t;
  return { ...rest, status: "done", segments: [...keep, ...added].sort((a, b) => a.start - b.start), ...(warnings.length ? { warnings } : {}), detail: `${keep.length + added.length} speech segments` };
}

export const KEPT = 15;
/** Counts the change and remembers where captions may now say something else. */
export function settle(a: MediaAnalysis, span?: [number, number]) {
  a.revision = (a.revision ?? 0) + 1;
  if (span) a.unapplied = a.unapplied ? [Math.min(a.unapplied[0], span[0]), Math.max(a.unapplied[1], span[1])] : span;
}
/** Puts a new wording in place of the current one, keeping the old to go back to. */
export function replaceTranscript(a: MediaAnalysis, next: Transcript, note: string) {
  const span = differs(a.transcript, next);
  a.earlier = [a.transcript, ...(a.earlier ?? [])].slice(0, KEPT);
  delete a.later;
  a.transcript = { ...next, note, at: new Date().toISOString() };
  settle(a, span);
}
