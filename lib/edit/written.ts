/** What the captions already say is the truth; the transcript only fills in what nobody has written yet. Without this,
 *  lengthening a clip brought back misheard words, and Hindi letters in an edit captioned in Roman ones. */
import { keyword } from "./director.ts";
import { romanise } from "./sound.ts";
import { cuesFor } from "./timeline.ts";
import type { Clip, Cue, MediaAnalysis, PlanBody, Word } from "./types.ts";

export type Written = Cue & { mediaId: string };
const round = (n: number) => Math.round(n * 1000) / 1000;
const middle = (w: { start: number; end: number }) => (w.start + w.end) / 2;
const DEVANAGARI = /\p{Script=Devanagari}/u;

/** The words of a line with their times, also when its text was corrected and no longer matches what was heard. */
export function timedWords(q: Cue): Word[] {
  if (q.words?.length && q.words.map(w => w.word).join(" ") === q.text) return q.words;
  const texts = q.text.split(/\s+/).filter(Boolean);
  if (q.words?.length === texts.length) return q.words.map((w, i) => ({ start: w.start, end: w.end, word: texts[i] }));
  const total = texts.reduce((n, t) => n + t.length + 1, 0);
  let at = q.start;
  return texts.map(word => { const start = at; at += ((q.end - q.start) * (word.length + 1)) / total; return { start: round(start), end: round(at), word }; });
}

/** Every line these versions show, newest first. A later wording hides an earlier one for the same moment, unless the
 *  later one is only a shortened piece of it. */
export function writtenIn(plans: Pick<PlanBody, "clips">[]): Written[] {
  const out: Written[] = [], seen = new Set<string>();
  for (const p of plans) for (const c of p.clips) for (const q of c.captions) {
    const id = `${c.mediaId}|${q.start}|${q.end}|${q.text}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const over = out.filter(k => k.mediaId === c.mediaId && Math.min(k.end, q.end) - Math.max(k.start, q.start) > 0.02);
    const pieces = over.every(k => k.start >= q.start - 0.02 && k.end <= q.end + 0.02 && q.text.includes(k.text));
    if (pieces) { for (const k of over) out.splice(out.indexOf(k), 1); out.push({ ...q, mediaId: c.mediaId }); continue; }
    const words = timedWords(q).filter(w => !over.some(k => middle(w) >= k.start && middle(w) < k.end));
    if (words.length) out.push({ mediaId: c.mediaId, start: words[0].start, end: words.at(-1)!.end, text: words.map(w => w.word).join(" "), words });
  }
  return out;
}

/** True when this edit shows captions and none of them is in Hindi letters. */
export const inRoman = (body: Pick<PlanBody, "clips">) => { const all = body.clips.flatMap(c => c.captions); return all.length > 0 && !all.some(q => DEVANAGARI.test(q.text)); };

/** Lines for a stretch of footage that has none yet. */
export function linesFor(analysis: MediaAnalysis, written: Written[], start: number, end: number, roman = false): Cue[] {
  const mine = written.filter(q => q.mediaId === analysis.mediaId && q.end > start && q.start < end);
  const heard = analysis.transcript.segments.flatMap(s => s.words.length ? s.words : timedWords(s as Cue)).filter(w => !mine.some(q => middle(w) >= q.start && middle(w) < q.end));
  const words = [...mine.flatMap(timedWords), ...heard].map(w => roman && DEVANAGARI.test(w.word) ? { ...w, word: romanise(w.word) } : w).sort((a, b) => a.start - b.start);
  return words.length ? cuesFor({ ...analysis, transcript: { ...analysis.transcript, segments: [{ start, end, text: "", words }] } }, start, end) : [];
}

/** The captions of a clip after its ends were moved: what it shows stays, and only newly uncovered footage is filled. */
export function recaption(c: Clip, kept: Cue[], start: number, end: number, analysis: MediaAnalysis, written: Written[], roman = false): Cue[] {
  // A line that had been cut short gets its full time back.
  const whole = kept.map(q => { const w = written.find(x => x.mediaId === c.mediaId && x.text === q.text && x.start <= q.start + 0.02 && x.end >= q.end - 0.02); return w ? { ...q, start: Math.max(start, w.start), end: Math.min(end, w.end) } : q; });
  const all = [...(start < c.start ? linesFor(analysis, written, start, c.start, roman) : []), ...whole, ...(end > c.end ? linesFor(analysis, written, c.end, end, roman) : [])];
  all.forEach((q, i) => { const next = all[i + 1]; if (next && q.end > next.start) q.end = Math.max(q.start, next.start); });
  return all.filter(q => q.end - q.start > 0.05);
}

/** Shown for less than this, a line is a flash that nobody reads. */
export const SHORTEST = 0.5;
/** A gap this short between two lines is seen as a blink. */
const BLINK = 0.15;
/** What fits on a line or two at a glance. */
export const LONGEST = 36;

/** Joins, lengthens or evens out lines that would only flash. Lines set by hand are left exactly as they are. */
export function readable(cues: Cue[], c: Pick<Clip, "start" | "end" | "speed">): Cue[] {
  const speed = c.speed ?? 1, least = SHORTEST * speed, out = cues.map(q => ({ ...q }));
  const join = (i: number) => {
    const a = out[i], b = out[i + 1];
    if (!a || !b || a.fixed || b.fixed || b.start - a.end > 0.3 || a.text.length + b.text.length + 1 > LONGEST) return false;
    const words = [...timedWords(a), ...timedWords(b)], text = `${a.text} ${b.text}`, key = a.key ?? b.key ?? keyword(text);
    if (words.length > 12) return false;
    out.splice(i, 2, { start: a.start, end: b.end, text, words, ...(key ? { key } : {}) });
    return true;
  };
  for (let i = 0; i < out.length; i++) {
    const q = out[i], short = () => q.end - q.start < least - 0.001;
    if (q.fixed || !short()) continue;
    if (join(i - 1)) { i -= 1; continue; }
    if (join(i)) { i -= 1; continue; }
    q.end = round(Math.max(q.end, Math.min(out[i + 1]?.start ?? c.end, q.start + least)));
    if (short()) q.start = round(Math.min(q.start, Math.max(out[i - 1]?.end ?? c.start, q.end - least)));
    // No room around it: a neighbour that stays long enough gives some of its time.
    for (const [n, side] of [[out[i - 1], "before"], [out[i + 1], "after"]] as const) {
      const need = least - (q.end - q.start);
      if (!n || n.fixed || need <= 0.001 || n.end - n.start - need < least) continue;
      if (side === "before") { n.end = round(n.end - need); q.start = n.end; } else { n.start = round(n.start + need); q.end = n.start; }
    }
  }
  out.forEach((q, i) => { const next = out[i + 1]; if (next && !q.fixed && next.start > q.end && next.start - q.end < BLINK * speed) q.end = next.start; });
  return out;
}
