/** Turns an approved rough cut into scenes. Choices come from the storyboard (a model, see storyboard.ts); what is
 *  here is the mechanics, and a deliberately plain fallback that works on any topic in any language. */
import type { Recall } from "./recall.ts";
import { readable } from "./written.ts";
import { cropFor, FPS, MAX_CLIPS } from "./timeline.ts";
import { cueWords, figures, sameWord } from "./sound.ts";
import type { Clip, Cue, EditMedia, EditProject, MediaAnalysis, PlanBody, SceneSpec, Word } from "./types.ts";

const round = (n: number) => Math.round(n * 1000) / 1000;
export const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/** Without a model, only a figure is certain to be worth colouring. */
export function keyword(text: string): string | undefined {
  return text.split(/\s+/).find(w => /\d/.test(w))?.replace(/^[^\p{L}\p{N}₹]+|[^\p{L}\p{M}\p{N}%]+$/gu, "") || undefined;
}

export const wordsOf = cueWords;

export interface Context { brief?: Pick<EditProject, "context" | "instructions" | "brand"> & Partial<Pick<EditProject, "id" | "cloud">> & { memory?: Recall }; assets: EditMedia[] }

/** Uploaded pictures whose file name is said in these words. */
export function namedPictures(cues: Cue[], assets: EditMedia[]): string[] {
  const said = wordsOf(cues).map(w => w.word);
  return assets.filter(a => !a.probe.duration && a.name.replace(/\.\w+$/, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).some(t => t.length > 2 && said.some(w => bare(w) === t || sameWord(w, t)))).map(a => a.id).slice(0, 9);
}

/** The fallback: no vocabulary, so nothing is assumed about the subject. */
export function sceneFor(cues: Cue[], ctx: Context): SceneSpec {
  // A spelled-out figure counts only when it is a big round one: "two" or "a hundred" is usually just talk.
  const number = figures(wordsOf(cues)).find(f => f.value >= (f.spelled ? 1000 : 10));
  if (number) return { template: "counter", layout: "split", reason: "A figure is said, so it counts up on screen", value: Math.min(1_000_000_000, number.value), items: [{ text: "", at: number.at }] };
  const assets = namedPictures(cues, ctx.assets);
  if (assets.length) return { template: "broll", layout: "split", reason: "An uploaded picture's name is said", assets };
  return { template: "talk", layout: "full", reason: "The speaker carries this beat" };
}

export function ctaFor(brief?: Context["brief"]): { title: string; subtitle?: string } {
  const asked = /\bcomment\s+["“']?([\p{L}\p{M}\p{N}]{2,20})["”']?/iu.exec(brief?.instructions ?? "")?.[1];
  return { title: asked ? `Comment “${asked.toUpperCase()}”` : "Follow for more", ...(brief?.brand ? { subtitle: brief.brand } : {}) };
}

/** Cuts a clip at caption-line boundaries into beats of about 2 to 5 seconds, on the frame grid so audio stays continuous. */
export function beats(c: Clip, coarse = 1): Clip[] {
  if (!c.captions.length || (c.speed ?? 1) !== 1) return [c];
  const marks = [c.start];
  for (let i = 0; i + 1 < c.captions.length; i++) {
    const at = c.start + Math.round(((c.captions[i].end + c.captions[i + 1].start) / 2 - c.start) * FPS) / FPS;
    const length = at - marks.at(-1)!;
    const next = c.captions[i + 1].end - marks.at(-1)!;
    if (c.end - at >= 1.2 && (length >= 2.6 * coarse || (next > 4.5 * coarse && length >= 1.2 * coarse))) marks.push(round(at));
  }
  marks.push(c.end);
  return marks.slice(1).map((end, i) => {
    const start = marks[i];
    const captions = c.captions.filter(q => (q.start + q.end) / 2 >= start && (q.start + q.end) / 2 < end).map(q => {
      const from = Math.max(start, q.start), to = Math.min(end, q.end);
      return { ...q, start: round(from), end: round(to), ...(q.words ? { words: q.words.map(w => ({ ...w, start: round(Math.min(to, Math.max(from, w.start))), end: round(Math.min(to, Math.max(from, w.end))) })) } : {}) };
    }).filter(q => q.end - q.start > 0.02);
    return { ...c, start, end, captions, transition: i ? { type: "cut" as const, duration: 0 } : c.transition };
  });
}

/** Short on-screen phrases: what fits on one line and can be read at a glance. */
export function phrases(cues: Cue[]): Cue[] {
  return cues.flatMap(q => {
    const words = q.words?.map(w => w.word).join(" ") === q.text ? q.words! : undefined;
    if (!words || q.text.length <= 24) return [q];
    const lines: Word[][] = [[]];
    for (const w of words) {
      const line = lines.at(-1)!;
      if (line.length && (line.length >= 4 || [...line, w].map(x => x.word).join(" ").length > 22)) lines.push([w]); else line.push(w);
    }
    // A single short word left over joins the line before it.
    if (lines.length > 1 && lines.at(-1)!.length === 1 && lines.at(-1)![0].word.length < 7) lines.at(-2)!.push(...lines.pop()!);
    return lines.map((line, i) => ({ start: i ? line[0].start : q.start, end: i + 1 < lines.length ? lines[i + 1][0].start : q.end, text: line.map(w => w.word).join(" "), words: line }));
  }).filter(q => q.end > q.start);
}

/** Camera path for one clip: the measured face positions, smoothed. */
export function trackFor(media: EditMedia, a: MediaAnalysis, c: Clip, aspect: PlanBody["aspect"]): [number, number][] | undefined {
  const near = (a.faces ?? []).filter(f => f.t >= c.start - 2 && f.t <= c.end + 2);
  if (near.length < 2) return undefined;
  const points = near.map((f, i) => {
    const three = near.slice(Math.max(0, i - 1), i + 2).map(x => x.cx);
    const cx = three.reduce((n, x) => n + x, 0) / three.length;
    return [round(Math.max(0, f.t - c.start)), cropFor(media, { ...a, faces: [], subject: { cx, cy: 0.5, size: 0 } }, aspect)] as [number, number];
  }).filter((p, i, all) => !i || p[0] > all[i - 1][0]).slice(0, 8);
  // A still speaker gets a still camera.
  return Math.max(...points.map(p => p[1])) - Math.min(...points.map(p => p[1])) > 0.03 ? points : undefined;
}

export type Source = { media: EditMedia; analysis: MediaAnalysis };

/** The beats of a rough cut. A long video gets longer beats: footage the person approved is never left out. */
export function piecesOf(rough: PlanBody): Clip[] {
  for (let coarse = 1; coarse < 1000; coarse *= 1.5) {
    const pieces = rough.clips.flatMap(c => beats(c, coarse));
    if (pieces.length <= MAX_CLIPS) return pieces;
  }
  return rough.clips; // already within the limit: the plan was validated
}

/** The full edit of an approved rough cut. The cuts and the words stay exactly as approved. `choose` supplies the
 *  scene for each beat; where it has none, the plain fallback is used. */
export function direct(rough: PlanBody, sources: Source[], ctx: Context, choose: (i: number, beat: Clip) => { scene: SceneSpec; key?: string } | undefined = () => undefined): PlanBody {
  const by = new Map(sources.map(s => [s.media.id, s]));
  let move = 0;
  const clips = piecesOf(rough).map((c, i): Clip => {
    const chosen = choose(i, c);
    const scene = chosen?.scene ?? sceneFor(c.captions, ctx);
    const { media, analysis } = by.get(c.mediaId)!;
    const zoom: Clip["zoom"] = scene.layout !== "full" ? "none" : (["slow", "punch", "none"] as const)[move++ % 3];
    const highlight = chosen?.key ? bare(chosen.key) : "";
    return {
      ...c, id: `c${i + 1}`, scene, zoom, callout: undefined, broll: undefined,
      framing: analysis.subject ? "crop" : c.framing, cropX: analysis.subject ? cropFor(media, analysis, rough.aspect, c.start, c.end) : c.cropX,
      track: trackFor(media, analysis, c, rough.aspect),
      captions: readable(phrases(c.captions), c).map(q => ({ ...q, key: (highlight && q.text.split(/\s+/).find(w => bare(w) === highlight)) ? highlight : keyword(q.text) })),
    };
  });
  clips.at(-1)!.tail = 2.4;
  const limitations = rough.limitations.filter(l => !/No visual model/.test(l));
  limitations.push("No visual model looks at the picture: scenes are chosen from the words alone.");
  if (clips.some(c => c.scene!.need?.status === "missing")) limitations.push("Some scenes want pictures that have not been uploaded; see the storyboard.");
  if (clips.some(c => ["chat", "window"].includes(c.scene!.template) && !c.scene!.assets?.length)) limitations.push("Screens and chats are illustrations, labelled as samples. Upload real screenshots to replace them.");
  return { ...rough, stage: "edit", clips, cta: ctaFor(ctx.brief), captions: { ...rough.captions, enabled: clips.some(c => c.captions.length), animation: "rise" }, limitations: limitations.slice(0, 30) };
}
