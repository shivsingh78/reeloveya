/** Compares words by how they sound, so "मैसेज" and "message" are the same word whichever script either is in.
 *  Hindi speech is full of English words and the two may be written in either script. It is spelling arithmetic,
 *  the names of numbers, and a short list of everyday English words that speech models misspell in Devanagari. */
import type { Cue, Word } from "./types.ts";

const LETTERS: Record<string, string> = {};
[..."कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह"].forEach((ch, i) => { LETTERS[ch] = "kkggnccjjnttddnttddnpfbbmyrlvsssh"[i]; });
Object.assign(LETTERS, { "ं": "n", "ँ": "n", "ऋ": "r", "ृ": "r" });
const NUKTA: Record<string, string> = { "क़": "k", "ख़": "k", "ग़": "g", "ज़": "j", "ड़": "d", "ढ़": "d", "फ़": "f" };

/** The consonants of a text, spelled one way. Digits stay; vowels, aspiration and doubling do not. */
export function skeleton(text: string): string {
  let s = text.normalize("NFC").toLowerCase();
  for (const [k, v] of Object.entries(NUKTA)) s = s.replaceAll(k.normalize("NFC"), v).replaceAll(k.normalize("NFD"), v);
  // Latin spelling rules apply to Latin letters only, before the two scripts are mixed.
  s = s.replace(/[a-z]+/g, w => w.replace(/ph/g, "f").replace(/w/g, "v").replace(/z/g, "j").replace(/q/g, "k").replace(/x/g, "ks")
    .replace(/ch/g, "C").replace(/c(?=[eiy])/g, "s").replace(/c/g, "k").replace(/C/g, "c").replace(/g(?=[ei])/g, "j").replace(/[haeiouy]/g, ""));
  s = [...s].map(ch => LETTERS[ch] ?? ch).join("").replace(/[^a-z0-9]/g, "").replace(/[hy]/g, "");
  return s.replace(/n(?=[pb])/g, "m").replace(/(\D)\1+/g, "$1");
}

export function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** The same word, allowing one wrong consonant in a word long enough to still be recognised. */
export function sameWord(a: string, b: string): boolean {
  const x = skeleton(a), y = skeleton(b);
  if (x.length < 2 || y.length < 2) return a.toLowerCase() === b.toLowerCase();
  return x === y || (Math.min(x.length, y.length) >= 3 && x[0] === y[0] && distance(x, y) <= 1);
}

const SMALL = new Set("a an the and or of to in on for with is are was be it this that your you my our we i no not now new get more all by at from ka ki ke ko se me mein hai hain ho aur ya par pe na nahi bhi yeh ye woh wo ek kya kar".split(" "));
/** The words of a title or item that say something. */
export const contentWords = (text: string) => (text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter(w => !SMALL.has(w.toLowerCase()) && (/\d/.test(w) || skeleton(w).length >= 2));

const UNITS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, बीस: 20, तीस: 30, चालीस: 40, पचास: 50 };
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100_000, million: 1_000_000, crore: 10_000_000, सौ: 100, हज़ार: 1000, हजार: 1000, थाउजन: 1000, थाउज़न: 1000, थाउजेंड: 1000, थाउज़ेंड: 1000, थाउसेंड: 1000, लाख: 100_000, करोड़: 10_000_000 };
for (const map of [UNITS, SCALES]) for (const [k, v] of Object.entries(map)) map[k.normalize("NFC")] = v;
const plain = (w: string) => w.normalize("NFC").toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "");

/** Every figure in these words, whether written "1,000", "1000" or "एक हज़ार". `large` marks a spelled-out round number. */
export function figures(words: Pick<Word, "word" | "start">[]): { value: number; at: number; spelled: boolean }[] {
  const out: { value: number; at: number; spelled: boolean }[] = [];
  words.forEach((w, i) => {
    const t = plain(w.word), digits = /^\d[\d,]*$/.test(t) ? Number(t.replaceAll(",", "")) : undefined;
    const scale = SCALES[t], before = i ? plain(words[i - 1].word) : "";
    if (scale) {
      const many = UNITS[before] ?? (/^\d[\d,]*$/.test(before) ? Number(before.replaceAll(",", "")) : 1);
      out.push({ value: many * scale, at: w.start, spelled: true });
    } else if (digits !== undefined) out.push({ value: digits, at: w.start, spelled: false });
  });
  return out;
}

export interface Fix { heard: string; written: string; at: number }
/** Writes a name the person typed the way they typed it, where the recording plainly says it. Only a run of words
 *  whose every word sounds the same is replaced, and the first and last consonant must agree. */
export function spellNames(words: Word[], names: string[]): { words: Word[]; fixes: Fix[] } {
  const out: Word[] = [], fixes: Fix[] = [];
  const wanted = names.map(n => n.trim().split(/\s+/)).filter(n => n.length <= 4 && n.some(p => skeleton(p).length >= 3)).sort((a, b) => b.length - a.length);
  const alike = (heard: string, part: string) => {
    const x = skeleton(heard), y = skeleton(part);
    return x === y ? x.length > 0 : y.length >= 3 && x.length >= 3 && x[0] === y[0] && x.at(-1) === y.at(-1) && distance(x, y) <= 1;
  };
  for (let i = 0; i < words.length;) {
    const name = wanted.find(n => i + n.length <= words.length && n.every((p, k) => alike(words[i + k].word, p)));
    if (!name) { out.push(words[i++]); continue; }
    const run = words.slice(i, i + name.length), heard = run.map(w => w.word).join(" ");
    name.forEach((p, k) => out.push({ ...run[k], word: p + (/[,.?!।]+$/.exec(run[k].word)?.[0] ?? "") }));
    const written = out.slice(-name.length).map(w => w.word).join(" ");
    if (written !== heard) fixes.push({ heard, written, at: run[0].start });
    i += name.length;
  }
  return { words: out, fixes };
}

// Everyday English words with four or more distinct consonants. Shorter ones, and any whose sound is also a Hindi word or a
// name ("delivery" and "दिलावर"), are left as heard.
const ENGLISH = "automatically comment computer connect content customer customers directly discount download example experience Facebook important individual Instagram laptop market marketing particular payment percent previous problem product products project purchase restaurant software subscribe subscribers system website WhatsApp".split(" ");
const BY_SOUND = new Map(ENGLISH.map(w => [skeleton(w), w]));
BY_SOUND.set("drkl", "directly"); // the t is not heard
/** Writes everyday English words in English. The speech model hears them but spells them a new way each time:
 *  "कस्टमर", "कस्ट्रमर". Only words it wrote in Devanagari are touched, and a near match needs five consonants. */
export function spellEnglish(words: Word[]): { words: Word[]; fixes: Fix[] } {
  const fixes: Fix[] = [];
  return { fixes, words: words.map(w => {
    const heard = plain(w.word), s = skeleton(heard);
    if (!/^[\p{Script=Devanagari}\p{M}]+$/u.test(heard) || s.length < 4) return w;
    const written = BY_SOUND.get(s) ?? (s.length >= 5 ? [...BY_SOUND].find(([k]) => k.length >= 5 && k[0] === s[0] && k.at(-1) === s.at(-1) && distance(k, s) <= 1)?.[1] : undefined);
    if (!written) return w;
    fixes.push({ heard, written, at: w.start });
    return { ...w, word: written + (/[,.?!।]+$/.exec(w.word)?.[0] ?? "") };
  }) };
}

export const cueWords = (cues: Cue[]): Word[] => cues.flatMap(q => q.words?.length ? q.words : q.text.split(/\s+/).map(word => ({ word, start: q.start, end: q.end })));
