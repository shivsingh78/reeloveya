/** The model proposes a scene for each beat; this file decides what is acceptable. Nothing the model writes is
 *  trusted as markup, timing or fact: figures and claims must have been said, and times come from the words. */
import { forModel } from "./recall.ts";
import { z } from "zod";
import { bare, namedPictures, sceneFor, wordsOf, type Context } from "./director.ts";
import { contentWords, figures, sameWord } from "./sound.ts";
import { TEMPLATES, type Clip, type EditMedia, type SceneSpec, type Word } from "./types.ts";

export const BATCH = 5;
export const CHOSEN = "Chosen by the model from what is said";
// A photograph never stands in for a screen or a chat: those take a screenshot the person uploads to that beat.
const PICTURED = ["product", "checklist", "broll"];

export const beatChoice = z.object({
  n: z.number().int(),
  template: z.enum(TEMPLATES),
  title: z.string().max(80),
  items: z.array(z.string().max(60)).max(4),
  highlight: z.string().max(40),
  picture: z.string().max(100),
  file: z.string().max(120),
  fullScreen: z.boolean(),
});
export const storyboardSchema = z.object({ beats: z.array(beatChoice).max(BATCH) });
export type BeatChoice = z.infer<typeof beatChoice>;

/** What the model is shown: the brief, the words and the names of the uploaded pictures. Nothing else.
 *  `notes` says what was wrong with an earlier answer, for the beats being asked again. */
export function request(numbers: number[], all: Clip[], ctx: Context, previous: string[], notes: Map<number, string> = new Map()) {
  const speech = (i: number) => all[i]?.captions.map(q => q.text).join(" ") ?? "";
  return {
    about: ctx.brief?.context?.slice(0, 400) || undefined, instructions: ctx.brief?.instructions?.slice(0, 400) || undefined, brand: ctx.brief?.brand, client: forModel(ctx.brief?.memory),
    wholeVideo: all.map((_, i) => speech(i)).join(" ").slice(0, 1200),
    pictures: ctx.assets.filter(a => !a.probe.duration).map(a => a.name).slice(0, 20),
    scenesSoFar: previous.slice(-3),
    beats: numbers.map(i => ({ n: i + 1, seconds: Math.round((all[i].end - all[i].start) * 10) / 10, speech: speech(i).slice(0, 160), ...(notes.has(i) ? { problem: notes.get(i) } : {}) })),
  };
}

const CLAIMS = /\b(free|muft|guarantee[ds]?|best|cheapest|sasta|no\.?\s?1|number one|discount|offer|sale|off|profit|save[ds]?|bonus|limited)\b|[%₹$]/gi;
const tokens = (s: string) => s.split(/\s+/).filter(Boolean);
/** Null when the text states something the speaker did not. A word counts as said in either script. */
export function grounded(text: string, said: string): string | null {
  const clean = text.replace(/[<>{}`]/g, "").replace(/\s+/g, " ").trim();
  const heard = said.toLowerCase(), words = tokens(said);
  const digits = new Set([...(heard.replace(/(\d),(?=\d)/g, "$1").match(/\d+/g) ?? []), ...figures(words.map(word => ({ word, start: 0 }))).map(f => String(f.value))]);
  if ((clean.replace(/(\d),(?=\d)/g, "$1").match(/\d+/g) ?? []).some(n => !digits.has(n))) return null;
  if ((clean.match(CLAIMS) ?? []).some(c => !heard.includes(c.toLowerCase()) && !(/^\p{L}/u.test(c) && words.some(w => sameWord(w, c))))) return null;
  return clean;
}

/** True when a word of the text, or a figure in it, is said in these words. */
export function anchored(text: string, words: Word[], brand = ""): boolean {
  const values = new Set(figures(words).map(f => f.value));
  if (figures(tokens(text).map(word => ({ word, start: 0 }))).some(f => values.has(f.value))) return true;
  return contentWords(text).some(t => words.some(w => sameWord(w.word, t)) || tokens(brand).some(b => sameWord(b, t)));
}

const NEGATIVE = /\b(no|not|never|without|don'?t|nahi|nahin|bina|mat)\b/i;
const SENTENCE = /\b(hoon|hun|hu|raha|rahi|rahe|karunga|karungi|karenge|i am|i'm|i will|we are|we will)\b/i;
/** Why a headline may not be shown, or nothing. These are checks of form and of evidence, not of taste. */
export function titleProblem(title: string, template: SceneSpec["template"], heard: Word[], brand = ""): string | undefined {
  if (/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(title)) return "The title must be in Roman script";
  if (tokens(title).length > 7) return "The title is too long: use 2 to 5 words";
  if (SENTENCE.test(title)) return "The title repeats a spoken sentence: write a short label";
  if (template === "strike" && NEGATIVE.test(title)) return "A crossed-out title must name the old way itself, without a negative word";
  if (!anchored(title, heard, brand)) return "The title is not about what is said in this beat";
}

/** What a scene still needs so that it does not show an empty panel. */
export function incomplete({ template, title, items, assets }: SceneSpec): string | undefined {
  if (["hook", "strike", "wordmark", "callout", "lowerthird"].includes(template) && !title) return "That scene needs a headline";
  if (["compare", "steps", "window"].includes(template) && (items?.length ?? 0) < 2 && !(template === "window" && assets?.length)) return "That scene needs at least two things to show, each said in this beat";
  if (["flow", "channels", "checklist", "chat"].includes(template) && !items?.length && !(template === "chat" && assets?.length)) return "That scene needs words to show, each said in this beat";
  if (template === "product" && !title && !assets?.length) return "A product card needs a title or a picture";
}

export interface Chosen { scene: SceneSpec; key?: string; refused?: string }

/** One beat: the model's choice if it holds up, otherwise the plain fallback with the reason it was refused.
 *  `shown` holds the pictures already used, because a picture is shown once unless a person asks for it again. */
export function accept(choice: BeatChoice | undefined, beat: Clip, index: number, said: string, ctx: Context, previous: string[], shown: Set<string> = new Set()): Chosen {
  const free = ctx.assets.filter(a => !shown.has(a.id));
  const plain = (why: string): Chosen => { const scene = sceneFor(beat.captions, { ...ctx, assets: free }); return { refused: why, scene: withNeed({ ...scene, reason: why.slice(0, 120) }, choice, ctx) }; };
  if (!choice) return plain("The model gave no scene for this beat");
  let { template } = choice;
  if (template === "hook" && index !== 0) template = "talk";
  if (template !== "talk" && template === previous.at(-1)?.split(":")[0] && template !== "channels") return plain("Same graphic as the beat before");
  const words = wordsOf(beat.captions), brand = ctx.brief?.brand ?? "";
  const title = template === "talk" ? "" : grounded(choice.title, said), offered = template === "talk" ? [] : choice.items.map(t => grounded(t, said));
  if (title === null || offered.includes(null)) return plain("Refused: it showed a figure or claim that was not said");
  // The opening headline may sum up the whole video; every other title is about its own beat.
  const problem = title && titleProblem(title, template, template === "hook" ? tokens(said).map(word => ({ word, start: 0, end: 0 })) : words, brand);
  if (problem) return plain(problem);
  // An item that is not about this beat, or is in the wrong script, is left out rather than shown.
  const texts = (offered as string[]).filter(t => t && !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(t) && (template === "chat" || anchored(t, words, brand)))
    .map(t => t.slice(0, 30)).filter((t, i, all) => all.findIndex(x => bare(x) === bare(t)) === i);
  if (template === "chat" && texts.length && !texts.some(t => anchored(t, words, brand))) return plain("The chat is not about what is said in this beat");

  // An item lands on the word it names; otherwise the items are spread through the beat.
  const at = (text: string, i: number) => words.find(w => contentWords(text).some(t => sameWord(w.word, t)) || (bare(w.word).length > 1 && bare(text).includes(bare(w.word))))?.start
    ?? beat.start + 0.2 + ((beat.end - beat.start - 0.6) * i) / Math.max(1, texts.length);
  const timed = texts.map((text, i) => ({ text, at: Math.round(Math.max(beat.start, Math.min(beat.end - 0.05, at(text, i))) * 1000) / 1000 }));

  const named = free.filter(a => !a.probe.duration && a.name === choice.file);
  const assets = !PICTURED.includes(template) ? [] : named.length ? named.map(a => a.id) : namedPictures(beat.captions, free);
  const scene: SceneSpec = {
    template, layout: ["talk", "hook", "strike", "flow", "channels", "callout", "lowerthird"].includes(template) ? "full"
      // A full-screen graphic hides the speaker, so never to open the video and never twice running.
      : choice.fullScreen && index > 0 && !previous.at(-1)?.endsWith(":card") ? "card" : "split",
    ...(title ? { title: title.slice(0, 60) } : {}), ...(timed.length ? { items: timed } : {}), ...(assets.length ? { assets: assets.slice(0, 9) } : {}),
    reason: CHOSEN,
  };
  if (template === "counter") {
    const said = figures(words).map(f => f.value);
    if (!said.length) return plain("A counter needs a figure that is said");
    scene.value = Math.max(...said);
  }
  const lacking = incomplete(scene);
  if (lacking) return plain(lacking);
  if (template === "wordmark" && !(bare(brand) && bare(scene.title!).includes(bare(brand)))) return plain("The brand layout is only for the brand's own name");
  if (template === "broll" && !scene.assets) return plain("No unused uploaded picture fits this beat");
  return { scene: withNeed(scene, choice, ctx), key: choice.highlight.trim() || undefined };
}

/** What this scene has, lacks or could use, and what happens if nothing is uploaded. */
export function withNeed(scene: SceneSpec, choice: Pick<BeatChoice, "picture"> | undefined, ctx: Context): SceneSpec {
  const wanted = choice?.picture.replace(/[<>{}`]/g, "").trim().slice(0, 100) ?? "";
  const need = (status: NonNullable<SceneSpec["need"]>["status"], what: string, fallback: string) => ({ ...scene, need: { status, what: what.slice(0, 100), fallback } });
  if (scene.assets?.length) return need("available", ctx.assets.filter(a => scene.assets!.includes(a.id)).map((a: EditMedia) => a.name).join(", "), "Remove the picture to keep the drawn version");
  if (["product", "checklist"].includes(scene.template)) return need("missing", wanted || "A photo of what is being sold or described", "The card is shown without a photo");
  if (["window", "chat"].includes(scene.template)) return need("generatable", wanted || "A screenshot of the real screen or chat", "A drawn illustration labelled as a sample");
  if (["flow", "channels", "counter", "strike", "hook", "wordmark", "previous", "callout", "lowerthird", "compare", "steps"].includes(scene.template)) return need("generatable", "Drawn by the template from the spoken words", "No upload needed");
  if (wanted) return need("optional", wanted, "The speaker stays full screen");
  const { need: _old, ...rest } = scene;
  return rest;
}
