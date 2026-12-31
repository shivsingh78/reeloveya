/** The model proposes a scene for each beat; this file decides what is acceptable. Nothing the model writes is
 *  trusted as markup, timing or fact: figures and claims must have been said, and times come from the words. */
import { z } from "zod";
import { bare, namedPictures, sceneFor, wordsOf, type Context } from "./director.ts";
import { TEMPLATES, type Clip, type EditMedia, type SceneSpec } from "./types.ts";

export const BATCH = 5;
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

/** What the model is shown: the words of each beat and the names of the uploaded pictures. Nothing else. */
export function request(beats: Clip[], from: number, all: Clip[], ctx: Context, previous: string[]) {
  return {
    about: ctx.brief?.context?.slice(0, 300) || undefined, brand: ctx.brief?.brand,
    wholeVideo: all.flatMap(c => c.captions.map(q => q.text)).join(" ").slice(0, 1200),
    pictures: ctx.assets.filter(a => !a.probe.duration).map(a => a.name).slice(0, 20),
    scenesSoFar: previous.slice(-3),
    beats: beats.slice(from, from + BATCH).map((c, i) => ({ n: from + i + 1, seconds: Math.round((c.end - c.start) * 10) / 10, speech: c.captions.map(q => q.text).join(" ").slice(0, 160) })),
  };
}

const CLAIMS = /\b(free|guarantee[ds]?|best|cheapest|no\.?\s?1|number one|discount|offer|sale|off|profit|save[ds]?|bonus|limited)\b|[%₹$]/gi;
/** Null when the text states something the speaker did not. */
export function grounded(text: string, said: string): string | null {
  const clean = text.replace(/[<>{}`]/g, "").replace(/\s+/g, " ").trim();
  const heard = said.toLowerCase(), digits = new Set(heard.replace(/(\d),(?=\d)/g, "$1").match(/\d+/g) ?? []);
  if ((clean.replace(/(\d),(?=\d)/g, "$1").match(/\d+/g) ?? []).some(n => !digits.has(n))) return null;
  if ((clean.match(CLAIMS) ?? []).some(c => !heard.includes(c.toLowerCase()))) return null;
  return clean;
}

export interface Chosen { scene: SceneSpec; key?: string }

/** One beat: the model's choice if it holds up, otherwise the plain fallback with the reason it was refused. */
export function accept(choice: BeatChoice | undefined, beat: Clip, index: number, said: string, ctx: Context, previous: string[]): Chosen {
  const plain = (why: string): Chosen => { const scene = sceneFor(beat.captions, ctx); return { scene: withNeed({ ...scene, reason: why.slice(0, 120) }, choice, ctx) }; };
  if (!choice) return plain("The model gave no scene for this beat");
  let { template } = choice;
  if (template === "hook" && index !== 0) template = "talk";
  if (template !== "talk" && template === previous.at(-1)?.split(":")[0] && template !== "channels") return plain("Same graphic as the beat before");
  const title = grounded(choice.title, said), items = choice.items.map(t => grounded(t, said));
  if (title === null || items.includes(null)) return plain("Refused: it showed a figure or claim that was not said");
  const texts = (items as string[]).map(t => t.slice(0, 30)).filter(Boolean);

  const words = wordsOf(beat.captions);
  // An item lands on the word it names; otherwise the items are spread through the beat.
  const at = (text: string, i: number) => words.find(w => bare(text).includes(bare(w.word)) && bare(w.word).length > 1)?.start
    ?? beat.start + 0.2 + ((beat.end - beat.start - 0.6) * i) / Math.max(1, texts.length);
  const timed = texts.map((text, i) => ({ text, at: Math.round(Math.max(beat.start, Math.min(beat.end - 0.05, at(text, i))) * 1000) / 1000 }));

  const named = ctx.assets.filter(a => !a.probe.duration && (a.name === choice.file));
  const assets = !PICTURED.includes(template) ? [] : named.length ? named.map(a => a.id) : namedPictures(beat.captions, ctx.assets);
  const scene: SceneSpec = {
    template, layout: ["talk", "hook", "strike", "flow", "channels", "callout", "lowerthird"].includes(template) ? "full"
      // A full-screen graphic hides the speaker, so never to open the video and never twice running.
      : choice.fullScreen && index > 0 && !previous.at(-1)?.endsWith(":card") ? "card" : "split",
    ...(title ? { title: title.slice(0, 60) } : {}), ...(timed.length ? { items: timed } : {}), ...(assets.length ? { assets: assets.slice(0, 9) } : {}),
    reason: "Chosen by the model from what is said",
  };
  if (template === "counter") {
    const number = words.map(w => bare(w.word).replaceAll(",", "")).find(w => /^\d+$/.test(w));
    if (!number) return plain("A counter needs a figure that is said");
    scene.value = Number(number);
  }
  if (["hook", "strike", "wordmark", "callout", "lowerthird"].includes(template) && !scene.title) return plain("That scene needs a headline");
  const brand = bare(ctx.brief?.brand ?? "");
  if (template === "wordmark" && !(brand && bare(scene.title!).includes(brand))) return plain("The brand layout is only for the brand's own name");
  if (["compare", "steps", "window"].includes(template) && (scene.items?.length ?? 0) < 2) return plain("That scene needs at least two things to show");
  if (["flow", "channels", "checklist", "chat"].includes(template) && !scene.items) return plain("That scene needs words to show");
  if (template === "broll" && !scene.assets) return plain("No uploaded picture fits this beat");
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
