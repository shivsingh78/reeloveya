/** Feedback becomes a short list of typed operations applied to the existing timeline. Everything a
 *  request does not mention stays exactly as it was. */
import { romanise } from "./sound.ts";
import { GRAPHICS } from "./templates.ts";
import { isDeepStrictEqual } from "node:util";
import { keyword, phrases, sceneFor, trackFor, type Context } from "./director.ts";
import { AppError } from "../store.ts";
import { calloutsFor } from "./context.ts";
import { cropFor, cuesFor, planDuration, place, shows, FPS, frameCount } from "./timeline.ts";
import { curveOf, divide, moveAt, pathOf } from "./motion.ts";
import { fitTarget, sentences, type Segment, type Source } from "./select.ts";
import { FLOATING } from "./scene-markup.ts";
import { inRoman, linesFor, LONGEST, readable, recaption, timedWords } from "./written.ts";
import type { Aspect, CaptionStyle, Clip, ColorPreset, Cue, EditMedia, Element, Music, PlanBody, RemovalReason, SceneSpec, Word } from "./types.ts";

export type Op =
  | { op: "removeClips"; clips: string[] }
  | { op: "trimClip"; clip: string; start: number; end: number }
  | { op: "cutRange"; from: number; to: number }
  | { op: "cutSource"; from: number; to: number; mediaId?: string }
  | { op: "split"; at: number; mediaId?: string; asked?: number }
  | { op: "keyframes"; clip: string; points: NonNullable<Clip["keyframes"]> }
  | { op: "move"; clip: string; to: number }
  | { op: "restore"; reason: "silence" | "cuts" }
  | { op: "captions"; enabled?: boolean; position?: "top" | "middle" | "bottom"; size?: "medium" | "large"; animation?: "none" | "rise" | "word" } & { [K in keyof CaptionStyle]?: CaptionStyle[K] | null }
  | { op: "captionText"; from: string; to: string }
  | { op: "captionScript"; script: "roman" | "devanagari" }
  | { op: "recaption"; script?: "roman" | "devanagari" }
  | { op: "recaptionSpan"; mediaId: string; from: number; to: number; script?: "roman" | "devanagari" }
  | { op: "tidyCaptions" }
  | { op: "captionEdit"; clip: string; line: number; text?: string; start?: number; end?: number }
  | { op: "captionAdd"; clip: string; text: string; start: number; end: number }
  | { op: "sceneStyle"; clip: string; hidden?: boolean; dx?: number; dy?: number; scale?: number; opacity?: number }
  | { op: "layerAdd"; layer: Omit<Element, "id"> }
  | { op: "layerEdit"; id: string; set: { [K in keyof Omit<Element, "id" | "kind">]?: Element[K] | null | false } }
  | { op: "layerRemove"; id: string }
  | { op: "layerOrder"; id: string; to: number }
  | { op: "layerSplit"; id: string; at: number }
  | { op: "lock"; layer: string; on: boolean }
  | { op: "volume"; value: number; clips?: string[] }
  | { op: "sound"; volume?: number; fadeIn?: number; fadeOut?: number }
  | { op: "music"; music: Music | null }
  | { op: "transition"; type: "cut" | "fade" | "crossfade"; clips?: string[] }
  | { op: "zoom"; value: "none" | "punch" | "slow"; clips?: string[] }
  | { op: "speed"; value: number; clips?: string[] }
  | { op: "color"; preset: ColorPreset }
  | { op: "lut"; lut: PlanBody["lut"] | null }
  | { op: "cameraBlur"; amount: number }
  | { op: "denoise"; value: "none" | "light" | "strong" }
  | { op: "aspect"; value: Aspect }
  | { op: "framing"; value: "fit" | "crop"; clips?: string[] }
  | { op: "audio"; normalize: boolean }
  | { op: "brand"; text: string | null }
  | { op: "targetDuration"; seconds: number }
  | { op: "callouts"; enabled: boolean }
  | { op: "broll"; name?: string; clips?: string[] }
  | { op: "revert"; version: number }
  | { op: "lines"; lines: { mediaId: string; start: number; end: number; text: string }[] }
  | { op: "visual"; on: boolean; clips: string[] }
  | { op: "scene"; clip: string; spec: SceneSpec }
  | { op: "layout"; value: "full" | "split" | "card"; clips: string[] }
  | { op: "hook"; text: string }
  | { op: "cta"; text: string }
  | { op: "transitionAt"; type: "cut" | "fade"; time: number };

const round = (n: number) => Math.round(n * 1000) / 1000;
const layerName = (e: Element) => e.kind === "text" ? `Title "${e.text}"` : e.kind === "graphic" ? `Graphic "${GRAPHICS[e.template!]?.name ?? e.template}"` : { image: "Picture", video: "Video layer", sound: "Sound" }[e.kind];
/** Which layer an operation changes. A locked layer refuses it, whoever asks. */
const LAYER: Partial<Record<Op["op"], string>> = {
  ...Object.fromEntries(["removeClips", "trimClip", "cutRange", "cutSource", "split", "keyframes", "move", "restore", "transition", "transitionAt", "zoom", "speed", "color", "lut", "cameraBlur", "aspect", "framing", "targetDuration", "broll"].map(o => [o, "video"])),
  ...Object.fromEntries(["captions", "captionText", "captionEdit", "captionAdd", "tidyCaptions", "lines"].map(o => [o, "captions"])),
  ...Object.fromEntries(["visual", "scene", "layout", "hook", "cta", "sceneStyle", "callouts"].map(o => [o, "graphics"])),
  brand: "brand", audio: "audio", denoise: "audio", volume: "audio", sound: "audio", music: "music",
};
export const lockedLayer = (body: Pick<PlanBody, "locks">, o: Op): string | undefined => {
  const layer = "id" in o ? o.id : LAYER[o.op];
  return layer && body.locks?.includes(layer) ? layer : undefined;
};
const numbers = (s: string) => (s.match(/\d+/g) ?? []).map(n => `c${n}`);
const seconds = (s: string) => (s.includes(":") ? Number(s.split(":")[0]) * 60 + Number(s.split(":")[1]) : Number(s));
const T = "(\\d+:\\d{2}|\\d+(?:\\.\\d+)?)";

/** Reads the common requests without a model. Returns what it could not read, so nothing is silently ignored. */
export function parseFeedback(text: string, duration: number): { ops: Op[]; unread: string[] } {
  const quotes: string[] = [];
  const masked = text.replace(/["“]([^"”]{1,90})["”]/g, (_, q) => `«${quotes.push(q) - 1}»`);
  const quote = (s: string) => { const m = /«(\d+)»/.exec(s); return m ? quotes[Number(m[1])] : undefined; };
  const clauses = masked.split(/(?:[;!?\n]|\.(?!\d))+|,(?!\s*#?\d+(?![.\dxs]))|\b(?:and|also|then|aur)\b(?!\s*\d)/i).map(s => s.trim()).filter(s => s.length > 2);
  const ops: Op[] = [], unread: string[] = [];
  for (const raw of clauses) {
    const s = raw.toLowerCase().replace(/\s+/g, " "), has = (re: RegExp) => re.test(s);
    const before = ops.length;
    const named = /\b(?:clips?|scenes?) ((?:#?\d+(?:\s*(?:,|and|&)\s*)?)+)/.exec(s);
    const clips = named ? numbers(named[1]) : undefined;
    const negative = has(/\b(no|without|remove|delete|disable|hide|stop|less|hata|hatao|band)\b|\bdon'?t\b/);
    let m: RegExpExecArray | null;
    if ((m = /\b(?:undo|go back|revert|restore)\b.*?\bversion (\d+)/.exec(s))) ops.push({ op: "revert", version: Number(m[1]) });
    else if (has(/\bhook\b/) && quote(s)) ops.push({ op: "hook", text: quote(s)!.slice(0, 60) });
    else if (has(/\b(call to action|cta|end card)\b/) && quote(s)) ops.push({ op: "cta", text: quote(s)!.slice(0, 40) });
    else if (clips && has(/\b(visual|graphic|explanation|diagram|animation)s?\b/)) ops.push({ op: "visual", on: !negative, clips });
    else if (clips && has(/\bsplit\b/)) ops.push({ op: "layout", value: negative ? "full" : "split", clips });
    else if (clips && has(/\bfull[- ]?screen (graphic|card|picture|image)\b|\b(graphic|card|picture|image) only\b/)) ops.push({ op: "layout", value: "card", clips });
    else if (clips && has(/\b(speaker|presenter|me)\b.*\bfull\b|\bfull[- ]?screen\b/)) ops.push({ op: "layout", value: "full", clips });
    else if (has(/\btransitions?\b/) && (m = /\bat (?:the )?(\d+:\d{2}|\d+(?:\.\d+)?)/.exec(s))) ops.push({ op: "transitionAt", type: negative ? "cut" : "fade", time: seconds(m[1]) });
    else if ((m = new RegExp(`\\b(?:from|between) ${T}\\s*s?(?:ec(?:ond)?s?)? (?:to|and|-) ${T}`).exec(s)) && has(/\b(cut|remove|delete|drop|trim)\b/)) ops.push({ op: "cutRange", from: seconds(m[1]), to: seconds(m[2]) });
    else if ((m = new RegExp(`\\b(first|last) ${T}\\s*(?:s\\b|sec)`).exec(s)) && has(/\b(cut|remove|delete|drop|trim)\b/)) {
      const n = seconds(m[2]);
      ops.push({ op: "cutRange", from: m[1] === "first" ? 0 : Math.max(0, duration - n), to: m[1] === "first" ? n : duration });
    } else if (has(/\bcaptions?\b|\bsubtitles?\b/) && has(/\bto «\d+»|«\d+» (?:to|with) «\d+»/)) {
      const all = [...s.matchAll(/«(\d+)»/g)].map(x => quotes[Number(x[1])]);
      if (all.length === 2) ops.push({ op: "captionText", from: all[0], to: all[1] });
    } else if ((m = /\breplace «(\d+)» with «(\d+)»/.exec(s))) ops.push({ op: "captionText", from: quotes[Number(m[1])], to: quotes[Number(m[2])] });
    else if (has(/\b(call[- ]?outs?|overlays?|pop[- ]?ups?|key phrases?)\b/)) ops.push({ op: "callouts", enabled: !negative });
    else if (has(/\bb[- ]?roll\b|\bcutaways?\b/)) {
      if (negative) ops.push({ op: "broll", clips });
      else if (clips) ops.push({ op: "broll", name: quote(s) ?? "", clips });
    } else if (has(/\b(watermark|brand(?:ing)?|logo text)\b/)) {
      const value = quote(s);
      if (value) ops.push({ op: "brand", text: value.slice(0, 40) });
      else if (negative) ops.push({ op: "brand", text: null });
    } else if (has(/\bcaptions?\b|\bsubtitles?\b/)) {
      const o: Extract<Op, { op: "captions" }> = { op: "captions" };
      if (has(/\bword[- ]?(by|level)|\bhighlight/)) o.animation = negative ? "rise" : "word";
      else if (has(/\banimat/)) o.animation = negative ? "none" : "rise";
      else if (has(/\b(bigger|larger|big|large)\b/)) o.size = "large";
      else if (has(/\b(smaller|small)\b/)) o.size = "medium";
      else if (negative) o.enabled = false;
      else if (has(/\b(add|show|enable|turn on|lagao)\b/)) o.enabled = true;
      const where = /\b(top|middle|cent(?:er|re)|bottom)\b/.exec(s)?.[1];
      if (where) { o.position = where === "top" ? "top" : where === "bottom" ? "bottom" : "middle"; delete o.enabled; }
      if (Object.keys(o).length > 1) ops.push(o);
    } else if (has(/\btransitions?\b|cross[- ]?fades?|dissolves?|\bfades?\b|\b(hard|jump) cuts?\b/)) {
      const type = negative || has(/\b(hard|jump) cuts?\b/) ? "cut" : has(/cross|dissolve/) ? "crossfade" : has(/\bfades?\b/) ? "fade" : "crossfade";
      ops.push({ op: "transition", type, clips });
    } else if (has(/\bzoom|punch[- ]?ins?\b/)) ops.push({ op: "zoom", value: negative ? "none" : has(/slow|smooth|gentle/) ? "slow" : "punch", clips });
    else if ((m = /\b(\d(?:\.\d+)?)\s*x\b/.exec(s))) ops.push({ op: "speed", value: Number(m[1]), clips });
    else if (has(/\bspeed (it |this )?up\b|\bfaster\b/) && !has(/caption/)) ops.push({ op: "speed", value: 1.15, clips });
    else if (has(/\bslow(er| it| this)? down\b|\bslower\b/)) ops.push({ op: "speed", value: 0.9, clips });
    else if (has(/\bnormal speed\b/)) ops.push({ op: "speed", value: 1, clips });
    else if (has(/\bwarm(er)?\b/)) ops.push({ op: "color", preset: "warm" });
    else if (has(/\bcool(er)?\b/)) ops.push({ op: "color", preset: "cool" });
    else if (has(/\b(vivid|punchy|vibrant|bright(er)? colou?rs?|more colou?r)\b/)) ops.push({ op: "color", preset: "punchy" });
    else if (has(/\bnatural (colou?r|look|grade)\b/)) ops.push({ op: "color", preset: "natural" });
    else if (has(/\b(no|remove) (colou?r|filter|grade|colou?r correction)\b|\boriginal colou?rs?\b/)) ops.push({ op: "color", preset: "none" });
    else if (has(/\b(don'?t crop|no crop|full frame|whole (frame|picture|video)|fit)\b/)) ops.push({ op: "framing", value: "fit", clips });
    else if (has(/\b(crop|fill the (screen|frame)|full[- ]screen)\b/)) ops.push({ op: "framing", value: "crop", clips });
    else if (has(/\b(louder|normali[sz]e|fix (the )?(audio|sound))\b/)) ops.push({ op: "audio", normalize: true });
    else if (has(/\boriginal (audio|sound) level\b|\bdon'?t (change|normali[sz]e) (the )?(audio|sound)\b/)) ops.push({ op: "audio", normalize: false });
    else if (has(/\b(keep|bring back|restore|add back)\b.*\b(pauses?|silences?)\b/)) ops.push({ op: "restore", reason: "silence" });
    else if (has(/\b(bring back|restore|add back|keep)\b.*\b(removed|everything|cut parts?|all)\b/)) ops.push({ op: "restore", reason: "cuts" });
    else if (clips && has(/\bmove\b|\bstart with\b/)) {
      const target = /\bto (?:the )?(start|beginning|front|end|position (\d+))\b/.exec(s);
      if (has(/\bstart with\b/)) ops.push({ op: "move", clip: clips[0], to: 0 });
      else if (target) ops.push({ op: "move", clip: clips[0], to: target[2] ? Number(target[2]) - 1 : target[1] === "end" ? 999 : 0 });
    } else if (clips && negative || clips && has(/\b(cut|drop)\b/)) ops.push({ op: "removeClips", clips: clips! });
    else if ((m = /\b(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/.exec(s)) && has(/\b(make|keep|under|about|duration|length|long|reel|video)\b/)) ops.push({ op: "targetDuration", seconds: Number(m[1]) });
    else if (has(/\b(shorter|too long|tighten)\b/)) ops.push({ op: "targetDuration", seconds: round(duration * 0.75) });
    if (ops.length === before) unread.push(raw.replace(/«(\d+)»/g, (_, i) => `"${quotes[Number(i)]}"`));
  }
  return { ops, unread };
}

const outLength = (c: Clip) => (c.end - c.start) / (c.speed ?? 1);
/** Only the words still heard stay on screen, also where a person corrected them. */
const clampCues = (c: Clip, start: number, end: number): Cue[] =>
  c.captions.filter(q => q.end > start + 0.05 && q.start < end - 0.05).flatMap((q): Cue[] => {
    const from = round(Math.max(start, q.start)), to = round(Math.min(end, q.end));
    if (from === q.start && to === q.end) return [q];
    const all = timedWords(q), words = all.filter(w => (w.start + w.end) / 2 >= start && (w.start + w.end) / 2 < end);
    if (!words.length) return [];
    const text = words.length < all.length ? words.map(w => w.word).join(" ") : q.text, { key, words: _w, ...rest } = q;
    return [{ ...rest, start: from, end: to, text, ...(words.length <= 12 ? { words: words.map(w => ({ ...w, start: Math.min(to, Math.max(from, w.start)), end: Math.min(to, Math.max(from, w.end)) })) } : {}), ...(key && text.toLowerCase().includes(key.toLowerCase()) ? { key } : {}) }];
  });
/** A callout or B-roll stays only as far as the trimmed clip still covers it. */
function keepOverlays(c: Clip): Clip {
  for (const k of ["callout", "broll"] as const) {
    const q = c[k];
    if (!q) continue;
    const start = Math.max(c.start, q.start), end = Math.min(c.end, q.end);
    if (end - start < 0.4) delete c[k]; else c[k] = { ...q, start: round(start), end: round(end) } as any;
  }
  return c;
}
const part = (c: Clip, start: number, end: number, id: string): Clip => keepOverlays({ ...c, id, start: round(start), end: round(end), captions: clampCues(c, start, end), ...(round(start) !== c.start ? { track: undefined } : {}), ...(c.scene ? { scene: { ...c.scene, items: c.scene.items?.filter(x => x.at >= start && x.at <= end) } } : {}) });

/** Rewrites captions in one script without touching a time. Roman letters are spelled from the Devanagari; the way back
 *  takes the words the speech model heard then, where the line still says what it heard. Returns how many lines it could not. */
export function inScript(clips: Clip[], script: "roman" | "devanagari", sources: Source[]): number {
  const HINDI = /\p{Script=Devanagari}/u, plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  let kept = 0;
  for (const c of clips) {
    const heard = sources.find(s => s.media.id === c.mediaId)?.analysis.transcript.segments.flatMap(s => s.words) ?? [];
    c.captions = c.captions.map(q => {
      let words: Word[] | undefined;
      if (script === "roman") { if (!HINDI.test(q.text)) return q; words = timedWords(q).map(w => ({ ...w, word: romanise(w.word) })); }
      else {
        if (HINDI.test(q.text)) return q;
        const then = heard.filter(w => (w.start + w.end) / 2 >= q.start && (w.start + w.end) / 2 < q.end);
        if (!then.some(w => HINDI.test(w.word)) || plain(then.map(w => romanise(w.word)).join("")) !== plain(q.text)) { if (q.text.match(/\p{L}/u)) kept++; return q; }
        words = then.map(w => ({ start: w.start, end: w.end, word: w.word }));
      }
      const text = words.map(w => w.word).join(" ").slice(0, 90), key = q.key ? keyword(text) : undefined, { key: _k, words: _w, ...rest } = q;
      return { ...rest, text, ...(words.length <= 12 ? { words: words.map(w => ({ start: w.start, end: w.end, word: w.word.slice(0, 60) })) } : {}), ...(key ? { key } : {}) };
    });
  }
  return kept;
}

/** Returns a new body; the given one is not changed. */
export function applyOps(input: PlanBody, ops: Op[], sources: Source[], about = "", broll: EditMedia[] = [], brief?: Context["brief"]): { body: PlanBody; changes: string[] } {
  const body = structuredClone(input), roman = inRoman(input);
  const changes: string[] = [];
  const by = new Map(sources.map(s => [s.media.id, s]));
  let last = Math.max(0, ...body.clips.map(c => Number(c.id.slice(1))));
  const fresh = () => `c${++last}`;
  const fail = (why: string): never => { throw new AppError(why, 422); };
  const pick = (ids?: string[]) => {
    if (!ids?.length) return body.clips;
    return ids.map(id => body.clips.find(c => c.id === id) ?? fail(`There is no clip ${id.slice(1)} in this version.`));
  };
  const which = (ids?: string[]) => (ids?.length ? ` on ${body.stage === "edit" ? "scene" : "clip"} ${ids.map(i => i.slice(1)).join(", ")}` : "");
  const composed = () => { if (body.stage !== "edit") fail("Scenes are built after the rough cut is approved. Approve it first."); };
  const forget = (c: Clip, reason: RemovalReason = "feedback") => body.removed.push({ mediaId: c.mediaId, start: c.start, end: c.end, reason });

  for (const o of ops) {
    const shut = lockedLayer(body, o);
    if (shut) fail(`The layer "${shut}" is locked. Unlock it first.`);
    if (o.op === "removeClips") {
      const gone = new Set(pick(o.clips));
      if (gone.size >= body.clips.length) fail("That would remove every clip.");
      gone.forEach(c => forget(c));
      body.clips = body.clips.filter(c => !gone.has(c));
      changes.push(`Removed clip ${o.clips.map(i => i.slice(1)).join(", ")}`);
    } else if (o.op === "trimClip") {
      const [c] = pick([o.clip]);
      const media = by.get(c.mediaId)!.media;
      const start = round(Math.max(0, o.start)), end = round(Math.min(media.probe.duration, o.end));
      if (end - start < 0.3) fail("A clip cannot be shorter than 0.3 s.");
      const { analysis, written = [] } = by.get(c.mediaId)!, kept = clampCues(c, start, end);
      const captions = c.captions.length && (start < c.start || end > c.end) ? recaption(c, kept, start, end, analysis, written, roman) : kept;
      if (start !== c.start) delete c.track; // its times count from the start of the clip
      Object.assign(c, { start, end, captions, ...(c.framing === "crop" ? { cropX: cropFor(media, by.get(c.mediaId)!.analysis, body.aspect, start, end) } : {}) });
      keepOverlays(c);
      changes.push(`Trimmed clip ${o.clip.slice(1)} to ${start}–${end} s`);
    } else if (o.op === "cutRange") {
      if (!(o.to > o.from)) fail("The time range is empty.");
      let at = 0;
      const out: Clip[] = [];
      for (const [i, c] of body.clips.entries()) {
        if (i && c.transition.type === "crossfade") at -= c.transition.duration;
        const from = at, to = at + outLength(c), speed = c.speed ?? 1;
        at = to;
        const a = Math.max(from, o.from), b = Math.min(to, o.to);
        if (b - a <= 0.02) { out.push(c); continue; }
        const cutStart = c.start + (a - from) * speed, cutEnd = c.start + (b - from) * speed;
        const head = cutStart - c.start >= 0.3 ? part(c, c.start, cutStart, c.id) : undefined;
        const tail = c.end - cutEnd >= 0.3 ? { ...part(c, cutEnd, c.end, head ? fresh() : c.id), ...(head ? { transition: { type: "cut" as const, duration: 0 } } : {}) } : undefined;
        forget({ ...c, start: round(cutStart), end: round(cutEnd) });
        out.push(...[head, tail].filter(x => !!x));
      }
      if (!out.length) fail("That would remove every clip.");
      body.clips = out;
      changes.push(`Cut ${round(o.from)}–${round(o.to)} s of the video`);
    } else if (o.op === "cutSource" || o.op === "split") {
      const from = o.op === "split" ? o.at : o.from, to = o.op === "split" ? o.at : o.to;
      if (o.op === "cutSource" && !(to > from)) fail("The time range is empty.");
      const media = o.mediaId ?? body.clips[0].mediaId, out: Clip[] = [];
      let hits = 0, divided = from;
      for (const c of body.clips) {
        let a = Math.max(c.start, from), b = Math.min(c.end, to);
        if (c.mediaId !== media || (o.op === "split" ? from <= c.start || from >= c.end : b - a <= 0.02)) { out.push(c); continue; }
        // Video is cut between frames. A split anywhere else would round both halves up or down and move the sound after it.
        if (o.op === "split") { const step = (c.speed ?? 1) / FPS; a = b = divided = round(c.start + Math.round((from - c.start) / step) * step); }
        if (o.op === "split" && (from - c.start < 0.3 || c.end - from < 0.3)) fail(`A split at ${from} s would leave a piece shorter than 0.3 s in clip ${c.id.slice(1)}.`);
        hits++;
        // A slow push is timed by the clip's own length, so each half would begin again. It becomes two points on one even line.
        let whole = c;
        if (o.op === "split" && c.zoom === "slow" && !c.keyframes) {
          const seconds = frameCount(c) / FPS, speed = c.speed ?? 1, scale = (at: number) => round(1 + (0.06 * (at - c.start)) / speed / seconds), point = (at: number) => ({ at: round(at), scale: scale(at), x: 0.5, y: 0.5, ease: "linear" as const });
          whole = { ...c, zoom: "none", keyframes: [point(c.start), point(from), point(c.start + seconds * speed)] };
        }
        const head = a - c.start >= 0.3 ? part(whole, c.start, a, c.id) : undefined;
        const tail = c.end - b >= 0.3 ? { ...part(whole, b, c.end, head ? fresh() : c.id), ...(head ? { transition: { type: "cut" as const, duration: 0 } } : {}) } : undefined;
        if (o.op === "cutSource") forget({ ...c, start: head ? round(a) : c.start, end: tail ? round(b) : c.end });
        out.push(...[head, tail].filter(x => !!x));
      }
      if (!hits) fail(o.op === "split" ? `No clip is playing ${from} s of the footage.` : `Nothing between ${from} and ${to} s of the footage is in the video.`);
      if (!out.length) fail("That would remove every clip.");
      body.clips = out;
      changes.push(o.op === "split" ? `Split at ${divided} s of the footage${o.asked === undefined ? "" : ` (asked for ${round(o.asked)} s, which is inside a word)`}` : `Cut ${round(from)}–${round(to)} s of the footage`);
    } else if (o.op === "captionScript") {
      const kept = inScript(body.clips, o.script, sources);
      if (!body.clips.some(c => c.captions.length)) fail("There are no captions to rewrite yet.");
      changes.push(`Captions in ${o.script === "roman" ? "Roman letters" : "Devanagari"}; times unchanged${kept ? ` (${kept} corrected line(s) left as typed)` : ""}`);
    } else if (o.op === "recaption") {
      // The words as they were last heard replace the captions. Lines set by hand stay, and no clip is moved.
      let stayed = 0;
      for (const c of body.clips) {
        const { analysis } = by.get(c.mediaId)!, mine = c.captions.filter(q => q.fixed);
        stayed += mine.length;
        const fresh = readable(phrases(cuesFor(analysis, c.start, c.end)), c).filter(q => !mine.some(m => q.start < m.end && q.end > m.start));
        c.captions = [...mine, ...fresh.map(q => { const key = keyword(q.text); return { ...q, ...(key ? { key } : {}) }; })].sort((a, b) => a.start - b.start);
      }
      if (o.script) inScript(body.clips, o.script, sources);
      if (!body.clips.some(c => c.captions.length)) fail("The transcript has no words for these clips.");
      const quoting = body.clips.filter(c => c.scene && (c.scene.title || c.scene.items?.length || c.scene.value !== undefined)).map(c => c.id.slice(1));
      changes.push(`Captions taken from the latest transcript${stayed ? `, keeping ${stayed} corrected line(s)` : ""}${quoting.length ? `. Check the words on the graphics of clip ${quoting.join(", ")}` : ""}`);
    } else if (o.op === "recaptionSpan") {
      // Only the words inside the corrected stretch are taken over. The rest of each line, its times and any hand edit stay.
      const heard = by.get(o.mediaId)?.analysis.transcript.segments.flatMap(s => s.words) ?? fail("That footage is not in the video.");
      const inside = (w: { start: number; end: number }) => (w.start + w.end) / 2 >= o.from - 0.001 && (w.start + w.end) / 2 <= o.to + 0.001;
      const roman_ = o.script ? o.script === "roman" : roman, spelled = (w: Word) => ({ start: w.start, end: w.end, word: (roman_ ? romanise(w.word) : w.word).slice(0, 60) });
      let touched = 0;
      for (const c of body.clips) {
        if (c.mediaId !== o.mediaId || c.start >= o.to || c.end <= o.from || !c.captions.length) continue;
        const new_ = heard.filter(w => inside(w) && (w.start + w.end) / 2 >= c.start && (w.start + w.end) / 2 < c.end), used = new Set<Word>();
        const lines = c.captions.flatMap(q => {
          if (q.start >= o.to || q.end <= o.from) return [q];
          const mine = new_.filter(w => !used.has(w) && (w.start + w.end) / 2 >= q.start && (w.start + w.end) / 2 < q.end);
          mine.forEach(w => used.add(w));
          const words = [...timedWords(q).filter(w => !inside(w)), ...mine.map(spelled)].sort((a, b) => a.start - b.start), text = words.map(w => w.word).join(" ").slice(0, 90);
          if (text === q.text) return [q];
          touched++;
          const key = keyword(text), { key: _k, words: _w, ...rest } = q;
          return words.length ? [{ ...rest, text, ...(words.length <= 12 ? { words } : {}), ...(key ? { key } : {}) }] : [];
        });
        // Words where no line was: added speech, or a passage that had been missing.
        const alone = new_.filter(w => !used.has(w) && !lines.some(q => (w.start + w.end) / 2 >= q.start && (w.start + w.end) / 2 < q.end)).map(spelled);
        const fresh = alone.length ? linesFor({ ...by.get(o.mediaId)!.analysis, transcript: { status: "done", detail: "", segments: [{ start: alone[0].start, end: alone.at(-1)!.end, text: "", words: alone }] } }, [], Math.max(c.start, alone[0].start), Math.min(c.end, alone.at(-1)!.end), roman_)
          .filter(n => !lines.some(q => n.start < q.end && n.end > q.start)) : [];
        touched += fresh.length;
        c.captions = [...lines, ...fresh].sort((a, b) => a.start - b.start);
      }
      if (!touched) fail("That would change nothing: no caption shows those words differently.");
      changes.push(`${touched} caption line(s) updated from the corrected transcript; no clip moved`);
    } else if (o.op === "keyframes") {
      const [c] = pick([o.clip]);
      if (o.points.length) { c.keyframes = [...o.points].sort((a, b) => a.at - b.at); c.zoom = "none"; } else delete c.keyframes;
      changes.push(o.points.length ? `${o.points.length} zoom keyframes on clip ${o.clip.slice(1)}` : `Zoom keyframes removed from clip ${o.clip.slice(1)}`);
    } else if (o.op === "move") {
      const [c] = pick([o.clip]);
      body.clips = body.clips.filter(x => x !== c);
      body.clips.splice(Math.max(0, Math.min(o.to, body.clips.length)), 0, c);
      changes.push(`Moved clip ${o.clip.slice(1)} to position ${body.clips.indexOf(c) + 1}`);
    } else if (o.op === "restore") {
      const back = body.removed.filter(r => (o.reason === "silence" ? r.reason === "silence" : r.reason !== "silence") && r.end - r.start >= 0.3);
      if (!back.length) fail("There is nothing like that to bring back.");
      body.removed = body.removed.filter(r => !back.includes(r));
      const model = body.clips[0];
      for (const r of back) {
        const { analysis, media, written = [] } = by.get(r.mediaId)!;
        const clip: Clip = { ...model, callout: undefined, broll: undefined, speed: model.speed, id: fresh(), mediaId: r.mediaId, start: r.start, end: r.end, cropX: model.framing === "crop" ? cropFor(media, analysis, body.aspect) : 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: body.captions.enabled ? linesFor(analysis, written, r.start, r.end, roman) : [] };
        // Placed before the first later moment of the same file, leaving the rest of the order alone.
        const next = body.clips.findIndex(c => c.mediaId === r.mediaId && c.start >= r.end - 0.05);
        const after = body.clips.map(c => c.mediaId === r.mediaId && c.end <= r.start + 0.05).lastIndexOf(true);
        body.clips.splice(next >= 0 ? next : after >= 0 ? after + 1 : body.clips.length, 0, clip);
      }
      changes.push(o.reason === "silence" ? "Restored the pauses" : "Restored removed footage");
    } else if (o.op === "captions") {
      const { op: _op, ...set } = o;
      if (set.position) { delete body.captions.x; delete body.captions.y; } // a named place replaces one set by hand
      if (set.enabled || set.position || set.size) {
        if (!sources.some(s => s.analysis.transcript.segments.length)) fail("Captions are not possible: there is no reliable transcript for this footage.");
        if (set.enabled && !body.clips.some(c => c.captions.length)) body.clips.forEach(c => { const { analysis, written = [] } = by.get(c.mediaId)!; c.captions = linesFor(analysis, written, c.start, c.end, roman); });
      }
      for (const [k, v] of Object.entries(set)) if (v === null) delete (body.captions as any)[k]; else (body.captions as any)[k] = v;
      changes.push(`Captions: ${Object.entries(set).map(([k, v]) => (k === "enabled" ? (v ? "on" : "off") : `${k} ${v ?? "standard"}`)).join(", ")}`);
    } else if (o.op === "captionText") {
      const wanted = o.from.toLowerCase();
      let hits = 0;
      for (const c of body.clips) for (const q of c.captions) {
        const at = q.text.toLowerCase().indexOf(wanted);
        if (at >= 0) { q.text = `${q.text.slice(0, at)}${o.to}${q.text.slice(at + wanted.length)}`.trim().slice(0, 90) || q.text; reword(q); hits++; }
      }
      if (!hits) fail(`No caption contains "${o.from}".`);
      changes.push(`Caption "${o.from}" changed to "${o.to}"`);
    } else if (o.op === "captionEdit" || o.op === "captionAdd") {
      const [c] = pick([o.clip]), n = o.op === "captionEdit" ? o.line - 1 : -1, q = c.captions[n], name = `clip ${c.id.slice(1)}`;
      if (o.op === "captionEdit" && !q) fail(`There is no caption line ${o.line} in ${name}.`);
      const text = o.text?.trim().replace(/\s+/g, " ");
      if (q && text === "") { c.captions.splice(n, 1); changes.push(`Caption "${q.text}" removed`); continue; }
      const start = round(o.start ?? q.start), end = round(o.end ?? q.end);
      if (end - start < 0.2) fail("A caption cannot be shorter than 0.2 s.");
      if (start < c.start - 0.001 || end > c.end + 0.001) fail(`A caption of ${name} must lie between ${c.start} and ${c.end} s of the footage.`);
      const other = c.captions.find(x => x !== q && x.start < end - 0.001 && x.end > start + 0.001);
      if (other) fail(`That would overlap the caption "${other.text}" (${other.start} to ${other.end} s).`);
      const line: Cue = q ?? { start, end, text: text! }, was = line.text, moved = start !== line.start || end !== line.end;
      if (text) line.text = text;
      if (moved) { delete line.words; line.start = start; line.end = end; }
      reword(line);
      if (!q) c.captions.push(line);
      c.captions.sort((a, b) => a.start - b.start);
      changes.push(!q ? `Caption "${line.text}" added` : text && text !== was ? `Caption "${was}" changed to "${text}"${moved ? " and timed" : ""}` : `Caption "${line.text}" timed ${start}–${end} s`);
    } else if (o.op === "sceneStyle") {
      composed();
      const [c] = pick([o.clip]), s = c.scene, { op: _op, clip: _clip, hidden, ...move } = o;
      if (!s || s.template === "talk") return fail(`Clip ${c.id.slice(1)} has no graphic.`);
      if (Object.values(move).some(v => v !== undefined) && !FLOATING.includes(s.template)) fail(`The ${s.template} graphic fills its own panel and cannot be moved.`);
      if (hidden === true) s.hidden = true; else if (hidden === false) delete s.hidden;
      for (const k of ["dx", "dy", "scale", "opacity"] as const) { const v = move[k]; if (v === undefined) continue; if (v === (k === "dx" || k === "dy" ? 0 : 1)) delete s[k]; else s[k] = round(v); }
      changes.push(hidden === undefined ? `Graphic on clip ${c.id.slice(1)} placed` : `Graphic on clip ${c.id.slice(1)} ${hidden ? "hidden" : "shown"}`);
    } else if (o.op === "layerAdd") {
      composed();
      pick([o.layer.clip]);
      const id = `e${Math.max(0, ...(body.elements ?? []).map(e => Number(e.id.slice(1)))) + 1}`;
      body.elements = [...(body.elements ?? []), { ...o.layer, id }];
      changes.push(`${layerName(o.layer as Element)} added`);
    } else if (o.op === "layerSplit") {
      const list = body.elements ?? [], e = list.find(x => x.id === o.id) ?? fail(`There is no layer ${o.id}.`), placed = place(body.clips), t = shows(placed, e);
      if (!t || o.at < 0.2 || o.at > e.seconds - 0.2) return fail(`Layer ${e.id} can be divided between 0.2 and ${round(e.seconds - 0.2)} s after it appears.`);
      if ((e.enter && e.enter.seconds > o.at) || (e.exit && e.exit.seconds > e.seconds - o.at)) fail(`Layer ${e.id} cannot be divided while it comes or goes.`);
      if (e.kind === "graphic") fail(`${layerName(e)} moves as one piece, so it cannot be divided. Make it shorter instead.`);
      const host = placed.findLast(p => p.from <= t.from + o.at + 1e-6)!, moves = e.moves?.filter(m => m.at > o.at).map(m => ({ ...m, at: round(m.at - o.at) }));
      // A movement that is cut in two keeps its curve: each half gets its part of it.
      const full = e.moves ? pathOf(e) : [], to = full.findIndex(q => q.at > o.at + 0.001), leg = to > 0 && full[to].ease ? { curve: curveOf(full[to].ease), u: (o.at - full[to - 1].at) / (full[to].at - full[to - 1].at) } : undefined;
      const [early, late] = leg && leg.u > 0.001 ? divide(leg.curve, leg.u) : [undefined, leg?.curve], turns = e.moves?.some(m => m.rotation !== undefined), fades = e.moves?.some(m => m.opacity !== undefined);
      const now = (({ rotation, opacity, ...p }) => ({ ...p, ...(turns ? { rotation: round(rotation) } : {}), ...(fades ? { opacity } : {}) }))(moveAt(e, o.at));
      if (late && moves?.[0]) moves[0].ease = late;
      if (t.from + o.at > host.from + host.length - 0.1) fail("The video has ended by then.");
      const rest: Element = { ...e, id: `e${Math.max(...list.map(x => Number(x.id.slice(1)))) + 1}`, clip: host.c.id, at: round(Math.min(host.c.end - 0.1, host.c.start + (t.from + o.at - host.from) * (host.c.speed ?? 1))), seconds: round(e.seconds - o.at),
        ...(e.kind === "video" || e.kind === "sound" ? { from: round((e.from ?? 0) + o.at) } : {}), ...(e.moves ? { moves: [{ at: 0, ...now }, ...moves!] } : {}) };
      delete rest.fadeIn; delete rest.enter;
      const first: Element = { ...e, seconds: round(o.at), ...(e.moves ? { moves: e.moves.filter(m => m.at <= o.at) } : {}) };
      delete first.fadeOut; delete first.exit;
      if (e.moves) { if (o.at - (first.moves!.at(-1)?.at ?? 0) > 0.001) first.moves!.push({ at: round(o.at), ...now, ...(early ? { ease: early } : {}) }); }
      body.elements = list.flatMap(x => x === e ? [first, rest] : [x]);
      changes.push(`${layerName(e)} divided`);
    } else if (o.op === "layerEdit" || o.op === "layerRemove" || o.op === "layerOrder") {
      const list = body.elements ?? [], e = list.find(x => x.id === o.id) ?? fail(`There is no layer ${o.id}.`), name = layerName(e);
      if (o.op === "layerRemove") { body.elements = list.filter(x => x !== e); body.locks = body.locks?.filter(l => l !== o.id); changes.push(`${name} removed`); }
      else if (o.op === "layerOrder") { const rest = list.filter(x => x !== e); rest.splice(Math.max(0, Math.min(rest.length, o.to)), 0, e); body.elements = rest; changes.push(`${name} moved to layer position ${rest.indexOf(e) + 1}`); }
      else {
        if (o.set.clip) pick([o.set.clip]);
        // false and null both mean: as if it had never been set.
        for (const [k, v] of Object.entries(o.set)) if (v === null || v === false) delete (e as any)[k]; else if (v !== undefined) (e as any)[k] = v;
        changes.push(`${name}: ${Object.keys(o.set).join(", ")} changed`);
      }
      if (!body.elements?.length) delete body.elements;
    } else if (o.op === "lock") {
      const now = new Set(body.locks);
      if (/^e/.test(o.layer) && !body.elements?.some(e => e.id === o.layer)) fail(`There is no layer ${o.layer}.`);
      if (o.on) now.add(o.layer); else now.delete(o.layer);
      if (now.size) body.locks = [...now].sort(); else delete body.locks;
      changes.push(`Layer "${o.layer}" ${o.on ? "locked" : "unlocked"}`);
    } else if (o.op === "volume") {
      for (const c of pick(o.clips)) if (o.value === 1) delete c.volume; else c.volume = o.value;
      changes.push(`Volume ${Math.round(o.value * 100)}%${which(o.clips)}`);
    } else if (o.op === "sound") {
      for (const [k, off] of [["volume", 1], ["fadeIn", 0], ["fadeOut", 0]] as const) { const v = o[k]; if (v === undefined) continue; if (v === off) delete body.audio[k]; else body.audio[k] = v; }
      changes.push(`Sound: ${(["volume", "fadeIn", "fadeOut"] as const).filter(k => o[k] !== undefined).map(k => `${{ volume: "volume", fadeIn: "fade in", fadeOut: "fade out" }[k]} ${k === "volume" ? `${Math.round(o[k]! * 100)}%` : `${o[k]} s`}`).join(", ")}`);
    } else if (o.op === "music") {
      if (o.music) body.audio.music = o.music; else delete body.audio.music;
      changes.push(o.music ? `Background sound at ${Math.round(o.music.volume * 100)}%, at least ${o.music.under} dB under the voice` : "Background sound removed");
    } else if (o.op === "tidyCaptions") {
      for (const c of body.clips) c.captions = readable(c.captions, c);
      changes.push("Captions that only flashed were joined or held longer");
    } else if (o.op === "transition") {
      for (const c of pick(o.clips)) c.transition = { type: o.type, duration: o.type === "cut" ? 0 : 0.25 };
      changes.push(`Transition ${o.type}${which(o.clips)}`);
    } else if (o.op === "zoom") {
      pick(o.clips).forEach((c, i) => { delete c.keyframes; c.zoom = o.value === "punch" && !o.clips?.length ? (i % 2 ? "punch" : "none") : o.value; });
      changes.push(`Zoom ${o.value}${which(o.clips)}`);
    } else if (o.op === "speed") {
      const value = Math.min(2, Math.max(0.75, o.value));
      for (const c of pick(o.clips)) { if (value === 1) delete c.speed; else c.speed = value; }
      changes.push(`Speed ${value}x${which(o.clips)}`);
    } else if (o.op === "color") {
      body.color = o.preset;
      changes.push(`Colour: ${o.preset}`);
    } else if (o.op === "lut") {
      if (o.lut) body.lut = o.lut; else delete body.lut;
      changes.push(o.lut ? `Colour table at ${Math.round(o.lut.strength * 100)}%` : "Colour table removed");
    } else if (o.op === "cameraBlur") {
      if (o.amount >= 0.1) body.blur = round(o.amount); else delete body.blur;
      changes.push(body.blur ? `Smear of the camera ${Math.round(body.blur * 100)}%` : "No smear of the camera");
    } else if (o.op === "denoise") {
      if (o.value === "none") delete body.audio.denoise; else body.audio.denoise = o.value;
      changes.push(o.value === "none" ? "Noise reduction off" : `Noise reduction: ${o.value}`);
    } else if (o.op === "aspect") {
      // The same cuts in another shape: each clip is framed anew around the speaker, everything placed by hand keeps its share of the frame.
      body.aspect = o.value;
      for (const c of body.clips) {
        const { media, analysis } = by.get(c.mediaId)!;
        if (c.framing === "crop") c.cropX = cropFor(media, analysis, o.value, c.start, c.end);
        const track = c.framing === "crop" && c.track ? trackFor(media, analysis, c, o.value) : undefined;
        if (track) c.track = track; else delete c.track;
      }
      changes.push(`Format ${o.value}`);
    } else if (o.op === "framing") {
      for (const c of pick(o.clips)) {
        const { media, analysis } = by.get(c.mediaId)!;
        c.framing = o.value;
        c.cropX = o.value === "crop" ? cropFor(media, analysis, body.aspect, c.start, c.end) : 0.5;
      }
      changes.push(`Framing: ${o.value === "fit" ? "whole picture" : "crop to fill"}${which(o.clips)}`);
    } else if (o.op === "audio") {
      body.audio.normalize = o.normalize;
      changes.push(o.normalize ? "Audio levelled to -14 LUFS" : "Original audio level");
    } else if (o.op === "brand") {
      if (o.text) body.brand = o.text; else delete body.brand;
      changes.push(o.text ? `Brand mark "${o.text}"` : "Brand mark removed");
    } else if (o.op === "callouts") {
      if (o.enabled) { calloutsFor(body.clips).forEach((q, i) => { if (q) body.clips[i].callout = q; }); if (!body.clips.some(c => c.callout)) fail("Nothing in the transcript stands out enough for a callout."); }
      else body.clips.forEach(c => { delete c.callout; });
      changes.push(o.enabled ? "Callouts added" : "Callouts removed");
    } else if (o.op === "broll") {
      if (o.name === undefined) { pick(o.clips).forEach(c => { delete c.broll; }); changes.push(`B-roll removed${which(o.clips)}`); continue; }
      const asset = (o.name ? broll.find(m => m.name.toLowerCase().includes(o.name!.toLowerCase())) : broll[0]) ?? fail("Upload that B-roll file first.");
      for (const c of pick(o.clips)) {
        const end = Math.min(c.end, c.start + 2.5, asset.probe.duration ? c.start + asset.probe.duration : c.end);
        c.broll = { mediaId: asset.id, start: c.start, end: round(end) };
      }
      changes.push(`B-roll "${asset.name}"${which(o.clips)}`);
    } else if (o.op === "lines") {
      // The corrected words, spread over each line's time in proportion to their length.
      let cut = 0;
      for (const { media, analysis } of sources) {
        const mine = o.lines.filter(l => l.mediaId === media.id);
        if (!mine.length) continue;
        const segments = mine.filter(l => l.text).map(l => {
          const words = l.text.split(/\s+/), total = words.reduce((n, w) => n + w.length + 1, 0);
          let at = l.start;
          return { start: l.start, end: l.end, text: l.text, words: words.map(word => { const start = at; at += ((l.end - l.start) * (word.length + 1)) / total; return { start: round(start), end: round(at), word }; }) };
        });
        const said = { ...analysis, transcript: { status: "done" as const, detail: "Corrected by the editor", segments } };
        for (const c of body.clips) if (c.mediaId === media.id) c.captions = cuesFor(said, c.start, c.end).map(q => ({ ...q, ...(body.stage === "edit" ? { key: keyword(q.text) } : {}) }));
        for (const l of mine.filter(l => !l.text)) {
          const out: Clip[] = [];
          for (const c of body.clips) {
            const a = Math.max(c.start, l.start), b = Math.min(c.end, l.end);
            if (c.mediaId !== media.id || b - a <= 0.05) { out.push(c); continue; }
            const head = a - c.start >= 0.3 ? part(c, c.start, a, c.id) : undefined;
            const tail = c.end - b >= 0.3 ? { ...part(c, b, c.end, head ? fresh() : c.id), ...(head ? { transition: { type: "cut" as const, duration: 0 } } : {}) } : undefined;
            forget({ ...c, start: round(a), end: round(b) });
            cut++;
            out.push(...[head, tail].filter(x => !!x));
          }
          if (!out.length) fail("That would remove every clip.");
          body.clips = out;
        }
      }
      changes.push(`Transcript corrected${cut ? `, ${cut} part(s) cut` : ""}`);
    } else if (o.op === "visual" || o.op === "layout") {
      composed();
      for (const c of pick(o.clips)) {
        const now = c.scene ?? { template: "talk" as const, layout: "full" as const, reason: "" };
        if (o.op === "visual" && !o.on || o.op === "layout" && o.value === "full") {
          c.scene = { template: "talk", layout: "full", reason: "Asked to keep the speaker full screen" };
        } else {
          let next = now.template === "talk" ? sceneFor(c.captions, { brief, assets: broll }) : now;
          if (next.template === "talk") {
            // The highlighted word of each line, or else its longest: always something that was said.
            const words = c.captions.flatMap(q => {
              const w = q.key ?? q.text.split(/\s+/).map(x => x.replace(/[^\p{L}\p{M}\p{N}]+/gu, "")).sort((a, b) => b.length - a.length)[0];
              return w && w.length >= 3 ? [{ text: w.slice(0, 30), at: q.start }] : [];
            }).slice(0, 3);
            if (!words.length) fail(`Scene ${c.id.slice(1)} has no words to build a visual from.`);
            next = { template: "flow", layout: "full", items: words, reason: "Asked for a visual: the key words appear as they are said" };
          }
          c.scene = { ...next, layout: o.op === "layout" ? "split" : next.layout };
        }
        if (c.scene.layout !== "full") c.zoom = "none";
      }
      changes.push(o.op === "visual" ? `Visual ${o.on ? "added" : "removed"}${which(o.clips)}` : `Layout ${o.value}${which(o.clips)}`);
    } else if (o.op === "scene") {
      composed();
      const [c] = pick([o.clip]);
      c.scene = o.spec;
      if (o.spec.layout !== "full") c.zoom = "none";
      changes.push(`Scene ${c.id.slice(1)}: ${o.spec.template}, ${o.spec.layout}`);
    } else if (o.op === "hook") {
      composed();
      body.clips[0].scene = { template: "hook", layout: "full", title: o.text, reason: "Headline asked for" };
      changes.push(`Opening hook: "${o.text}"`);
    } else if (o.op === "cta") {
      composed();
      body.cta = { ...body.cta, title: o.text };
      changes.push(`End card: "${o.text}"`);
    } else if (o.op === "transitionAt") {
      let at = 0, best: Clip | undefined, gap = Infinity;
      for (const c of body.clips) { if (at > 0 && Math.abs(at - o.time) < gap) { best = c; gap = Math.abs(at - o.time); } at += outLength(c); }
      if (!best || gap > 2) fail(`No scene starts near ${o.time} s.`);
      if (o.type === "cut" && best!.transition.type === "cut") fail(`The change at ${o.time} s is already a straight cut. To remove a graphic, say "remove the visual from scene ${body.clips.indexOf(best!) + 1}".`);
      best!.transition = { type: o.type, duration: o.type === "cut" ? 0 : 0.25 };
      changes.push(`Transition at ${o.time} s: ${o.type}`);
    } else if (o.op === "targetDuration") {
      // Sentences, not whole clips: one continuous take can still be shortened.
      const inClip = body.clips.map(c => sentences({ id: c.id, mediaId: c.mediaId, start: c.start, end: c.end, text: "" }, by.get(c.mediaId)!.analysis)
        .map((u, i): Segment => ({ ...u, id: `${c.id}.${i}`, text: u.text || c.captions.map(q => q.text).join(" ") })));
      const keep = new Set(fitTarget(inClip.flat(), sources, about, o.seconds).map(u => u.id));
      if (keep.size === inClip.flat().length) fail(`The video cannot be brought closer to ${o.seconds} s by dropping whole sentences. Cut a time range instead.`);
      body.clips = body.clips.flatMap((c, n) => {
        const runs: { start: number; end: number }[] = [];
        let open = false;
        for (const u of inClip[n]) {
          if (!keep.has(u.id)) { forget({ ...c, start: u.start, end: u.end }, "not selected"); open = false; continue; }
          if (open) runs.at(-1)!.end = u.end; else runs.push({ start: u.start, end: u.end });
          open = true;
        }
        if (runs.length === 1 && runs[0].start === c.start && runs[0].end === c.end) return [c];
        return runs.map((r, k) => ({ ...part(c, r.start, r.end, k ? fresh() : c.id), ...(k ? { transition: { type: "cut" as const, duration: 0 } } : {}) }));
      });
      changes.push(`Shortened to about ${Math.round(planDuration(body.clips))} s`);
    }
  }
  settle(body, input);
  if (body.elements) {
    // A free layer hangs on a moment of the footage. When the clips around it change, it follows that moment.
    const homes = new Map([...input.clips, ...body.clips].map(c => [c.id, c.mediaId]));
    body.elements = body.elements.flatMap(e => {
      const own = body.clips.find(c => c.id === e.clip), here = own && e.at >= own.start && e.at < own.end;
      const home = here ? own : body.clips.find(c => c.mediaId === homes.get(e.clip) && e.at >= c.start && e.at < c.end) ?? own;
      if (!home) { changes.push(`${layerName(e)} went with the clip it belonged to`); return []; }
      return [{ ...e, clip: home.id, at: round(Math.min(home.end - 0.1, Math.max(home.start, e.at))) }];
    });
    const left = new Set(body.elements.map(e => e.id));
    if (body.locks) { body.locks = body.locks.filter(l => !/^e/.test(l) || left.has(l)); if (!body.locks.length) delete body.locks; }
    if (!body.elements.length) delete body.elements;
  }
  return { body, changes };
}

/** Gives a line that was worded by hand its word times and its highlight again. */
export function reword(q: Cue) {
  const words = timedWords(q), key = q.key && q.text.toLowerCase().includes(q.key.toLowerCase()) ? q.key : keyword(q.text);
  delete q.key; delete q.words;
  Object.assign(q, { fixed: true }, words.length <= 12 ? { words } : {}, key ? { key } : {});
}

/** Keeps transitions legal after clips moved or shrank. */
function settle(body: PlanBody, input?: PlanBody) {
  // The end card always belongs to whichever clip is now last.
  const held = Math.max(0, ...body.clips.map(c => c.tail ?? 0));
  body.clips.forEach(c => { delete c.tail; });
  if (held) body.clips.at(-1)!.tail = held;
  body.clips.forEach((c, i) => {
    const t = c.transition;
    if (t.type === "cut") { t.duration = 0; return; }
    if (t.type === "fade") { t.duration = Math.min(0.5, Math.max(0.1, t.duration || 0.25)); return; }
    const d = i ? round(Math.min(0.25, outLength(c) / 2, outLength(body.clips[i - 1]) / 2)) : 0;
    c.transition = d >= 0.1 ? { type: "crossfade", duration: d } : { type: "cut", duration: 0 };
  });
  const untouched = new Set(body.clips.filter(c => { const o = input?.clips.find(x => x.id === c.id); return o?.start === c.start && o.end === c.end && o.speed === c.speed && isDeepStrictEqual(o.captions, c.captions); }).map(c => c.id));
  // Lines that came straight from the transcript are cut to the short ones an edit shows; none of them may only flash.
  // A clip that was not changed keeps its lines exactly, unless one is too long to fit.
  if (body.stage === "edit") for (const c of body.clips) {
    const same = untouched.has(c.id);
    if (same && c.captions.every(q => q.fixed || q.text.length <= LONGEST)) continue;
    c.captions = readable(c.captions.flatMap(q => { const p = q.fixed ? [q] : phrases([q]); return p.length > 1 ? p.map(x => ({ ...x, key: keyword(x.text) })) : [q]; }), c);
  }
  body.sources = [...new Set(body.clips.map(c => c.mediaId))];
  body.removed = body.removed.slice(-500);
}
