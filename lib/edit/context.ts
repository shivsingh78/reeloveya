/** What the words suggest showing: short callouts, where to punch in, and which B-roll fits. Rules only:
 *  every callout is text that was actually said, and B-roll is only ever the team's own uploads. */
import type { Callout, Clip, Cutaway, EditMedia, Word } from "./types.ts";

const clean = (w: string) => w.replace(/^[^\p{L}\p{N}₹$]+|[^\p{L}\p{M}\p{N}%]+$/gu, "");
const NUMBER = /^(₹|\$)?\d[\d,.]*(%|k|x)?$/i;
const UNIT = /^(%|percent|rupees?|lakhs?|crores?|thousand|million|days?|months?|years?|hours?|minutes?|orders?|sales?|products?|रुपये|रुपए|लाख|करोड़|हज़ार|हजार|दिन|महीने|साल|घंटे|परसेंट)$/i;
const NAMED = /^(instagram|whatsapp|facebook|youtube|amazon|flipkart|meesho|shopify|google|इंस्टाग्राम|व्हाट्सएप|वॉट्सऐप|फेसबुक|यूट्यूब|अमेज़न|अमेजन|फ्लिपकार्ट|मीशो|शॉपिफाई|गूगल)$/i;
const ORDINAL = /^(first|second|third|firstly|secondly|finally|पहला|पहली|दूसरा|दूसरी|तीसरा|तीसरी|आखिरी)$/i;

/** The phrase worth putting on screen in these words, with the moment it is said. */
export function keyPhrase(words: Word[]): { text: string; at: number; weight: number } | undefined {
  let best: { text: string; at: number; weight: number } | undefined;
  words.forEach((w, i) => {
    const t = clean(w.word), next = clean(words[i + 1]?.word ?? "");
    const found = NUMBER.test(t) && (UNIT.test(next) || /[%₹$]/.test(t)) ? { text: UNIT.test(next) ? `${t} ${next}` : t, weight: 3 }
      : NAMED.test(t) ? { text: t, weight: 2 }
      : ORDINAL.test(t) && next ? { text: `${t} ${next}`, weight: 1 } : undefined;
    if (found && (!best || found.weight > best.weight)) best = { ...found, text: found.text.slice(0, 40), at: w.start };
  });
  return best;
}

const wordsOf = (c: Clip) => c.captions.flatMap(q => q.words ?? []);
/** Speech that benefits from a closer framing: a question, a figure, or a named thing. */
export const emphatic = (c: Clip) => !!keyPhrase(wordsOf(c)) || c.captions.some(q => /\?/.test(q.text));

/** At most one callout per clip and never two within six seconds of speech. */
export function calloutsFor(clips: Clip[]): (Callout | undefined)[] {
  let at = 0, last = -Infinity, count = 0;
  return clips.map(c => {
    const found = keyPhrase(wordsOf(c));
    const when = found ? at + (found.at - c.start) : 0;
    at += c.end - c.start;
    if (!found || count >= 6 || when - last < 6) return undefined;
    const start = Math.max(c.start, found.at), end = Math.min(c.end, start + 1.8);
    if (end - start < 0.6) return undefined;
    last = when; count++;
    return { start, end, text: found.text };
  });
}

const tokens = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** A B-roll file is matched by the words in its name, e.g. "packaging-box.mp4" when "packaging" is said.
 *  It replaces the picture only, never the voice, and not during the first two seconds. */
export function cutawaysFor(clips: Clip[], broll: EditMedia[]): { cuts: (Cutaway | undefined)[]; unused: string[] } {
  const used = new Set<string>();
  let at = 0, last = -Infinity;
  const cuts = clips.map(c => {
    const begin = at;
    at += c.end - c.start;
    for (const w of wordsOf(c)) {
      const spoken = tokens(w.word)[0];
      const media = spoken && spoken.length > 2 ? broll.find(m => !used.has(m.id) && tokens(m.name.replace(/\.\w+$/, "")).includes(spoken)) : undefined;
      const when = begin + w.start - c.start;
      if (!media || when < 2 || when - last < 5) continue;
      const end = Math.min(c.end, w.start + 2.5, media.probe.duration ? w.start + media.probe.duration : Infinity);
      if (end - w.start < 1) continue;
      used.add(media.id); last = when;
      return { mediaId: media.id, start: w.start, end };
    }
    return undefined;
  });
  return { cuts, unused: broll.filter(m => !used.has(m.id)).map(m => m.name) };
}
