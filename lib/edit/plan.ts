/** Editing plans. The model picks segments and style from a closed set; code owns every timestamp. */
import { pauseCuts } from "./pauses.ts";
import { z } from "zod";
import { GRAPHIC_IDS, graphicProblem } from "./templates.ts";
import { easeSchema, fieldsSchema, motionStyleSchema, moveSchema, revealSchema } from "./motion-schema.ts";
import { runTask } from "../ai/service.ts";
import { data as block } from "../ai/prompts.ts";
import { editingProblem, NAMES } from "../ai/registry.ts";
import { aiChoice } from "../env.ts";
import type { LlmProvider } from "../ai/provider.ts";
import { AppError } from "../store.ts";
import { cropFor, cuesFor, MAX_CLIPS, SIZES } from "./timeline.ts";
export { cropFor, cuesFor, SIZES };
import { calloutsFor, cutawaysFor, emphatic } from "./context.ts";
import { mergeStyle, fromDescription } from "./references.ts";
import { fitTarget, refine, type Dropped, type Segment, type Source } from "./select.ts";
export type { Segment, Source } from "./select.ts";
import { forModel, type Recall } from "./recall.ts";
import { LAYOUTS, TEMPLATES } from "./types.ts";
import type { AiReport, Aspect, Characteristics, Clip, EditMedia, EditPlan, EditReference, MediaAnalysis, PlanBody } from "./types.ts";

const round = (n: number) => Math.round(n * 1000) / 1000;
const PAD = 0.15;

const time = z.number().min(0).max(86_400);
const share = z.number().min(0).max(1), hex = z.string().regex(/^#[0-9a-fA-F]{6}$/), font = z.enum(["poppins", "noto"]), align = z.enum(["left", "center", "right"]);
export const elementSchema = z.strictObject({
  id: z.string().regex(/^e\d{1,4}$/), kind: z.enum(["text", "image", "video", "sound", "graphic"]), clip: z.string().regex(/^c\d+$/), at: time, seconds: z.number().min(0.2).max(600),
  x: share, y: share, width: z.number().min(0.02).max(1.5), rotation: z.number().min(-180).max(180).optional(), opacity: share.optional(), under: z.literal(true).optional(), hidden: z.literal(true).optional(),
  text: z.string().min(1).max(200).optional(), font: font.optional(), size: z.number().min(0.02).max(0.4).optional(), color: hex.optional(), background: hex.optional(), align: align.optional(),
  template: z.enum(GRAPHIC_IDS).optional(), accent: hex.optional(), motion: motionStyleSchema.optional(), fields: fieldsSchema.extend({ pictures: z.array(z.string().min(1)).max(4).optional() }).optional(),
  asset: z.string().min(1).optional(), crop: z.strictObject({ x: share, y: share, w: z.number().min(0.05).max(1), h: z.number().min(0.05).max(1) }).refine(c => c.x + c.w <= 1.001 && c.y + c.h <= 1.001, "the crop reaches outside the picture").optional(),
  from: time.optional(), volume: z.number().min(0).max(2).optional(), fadeIn: z.number().min(0).max(10).optional(), fadeOut: z.number().min(0).max(10).optional(), duck: z.number().min(6).max(40).optional(),
  moves: z.array(moveSchema).min(1).max(20).optional(),
  enter: revealSchema.optional(), exit: revealSchema.optional(), mask: z.enum(["round", "circle"]).optional(), border: hex.optional(), shadow: z.literal(true).optional(), blur: z.number().min(0.1).max(1).optional(),
});
export const planSchema = z.strictObject({
  projectId: z.string().min(1), aspect: z.enum(["9:16", "1:1", "16:9"]), sources: z.array(z.string()).min(1).max(30),
  clips: z.array(z.strictObject({
    id: z.string().regex(/^c\d+$/), mediaId: z.string().min(1), start: time, end: time,
    framing: z.enum(["fit", "crop"]), cropX: z.number().min(0).max(1), zoom: z.enum(["none", "punch", "slow"]), speed: z.number().min(0.75).max(2).optional(),
    transition: z.strictObject({ type: z.enum(["cut", "fade", "crossfade"]), duration: z.number().min(0).max(0.5) }),
    captions: z.array(z.strictObject({ start: time, end: time, text: z.string().min(1).max(90), words: z.array(z.strictObject({ start: time, end: time, word: z.string().min(1).max(60) })).max(12).optional(), key: z.string().max(60).optional(), fixed: z.literal(true).optional() })).max(2000),
    scene: z.strictObject({
      template: z.enum(TEMPLATES), layout: z.enum(LAYOUTS), title: z.string().max(60).optional(), value: z.number().int().min(0).max(1_000_000_000).optional(),
      items: z.array(z.strictObject({ text: z.string().max(30), at: time })).max(4).optional(), assets: z.array(z.string()).max(9).optional(), reason: z.string().max(120),
      need: z.strictObject({ status: z.enum(["available", "missing", "generatable", "optional"]), what: z.string().max(200), fallback: z.string().max(120) }).optional(),
      hidden: z.literal(true).optional(), dx: z.number().min(-1).max(1).optional(), dy: z.number().min(-1).max(1).optional(), scale: z.number().min(0.3).max(2.5).optional(), opacity: share.optional(),
    }).optional(),
    volume: z.number().min(0).max(2).optional(),
    tail: z.number().min(0).max(4).optional(),
    keyframes: z.array(z.strictObject({ at: time, scale: z.number().min(1).max(3), x: z.number().min(0).max(1), y: z.number().min(0).max(1), ease: easeSchema.optional() })).min(1).max(20).optional(),
    track: z.array(z.tuple([time, z.number().min(0).max(1)])).max(8).optional(),
    callout: z.strictObject({ start: time, end: time, text: z.string().min(1).max(40) }).optional(),
    broll: z.strictObject({ mediaId: z.string().min(1), start: time, end: time }).optional(),
  })).min(1).max(MAX_CLIPS),
  captions: z.strictObject({ enabled: z.boolean(), position: z.enum(["bottom", "middle", "top"]), size: z.enum(["medium", "large"]), animation: z.enum(["none", "rise", "word"]).optional(),
    font: font.optional(), color: hex.optional(), background: z.union([hex, z.literal("none")]).optional(), highlight: hex.optional(), scale: z.number().min(0.5).max(2).optional(), align: align.optional(), x: z.number().min(0.2).max(0.8).optional(), y: z.number().min(0.04).max(0.9).optional() }),
  elements: z.array(elementSchema).max(60).optional(),
  locks: z.array(z.string().regex(/^(video|captions|graphics|brand|audio|music|e\d{1,4})$/)).max(70).optional(),
  audio: z.strictObject({ keepOriginal: z.literal(true), normalize: z.boolean().optional(), denoise: z.enum(["light", "strong"]).optional(), volume: z.number().min(0).max(2).optional(), fadeIn: z.number().min(0).max(5).optional(), fadeOut: z.number().min(0).max(5).optional(),
    music: z.strictObject({ mediaId: z.string().min(1), volume: share, from: time.optional(), fadeIn: z.number().min(0).max(10).optional(), fadeOut: z.number().min(0).max(10).optional(), under: z.number().min(6).max(40) }).optional() }),
  color: z.enum(["none", "natural", "warm", "cool", "punchy"]).optional(),
  lut: z.strictObject({ mediaId: z.string().min(1), strength: z.number().min(0.05).max(1) }).optional(),
  blur: z.number().min(0.1).max(1).optional(),
  brand: z.string().min(1).max(40).optional(),
  stage: z.enum(["rough", "edit"]).optional(),
  cta: z.strictObject({ title: z.string().min(1).max(40), subtitle: z.string().max(40).optional() }).optional(),
  removed: z.array(z.strictObject({ mediaId: z.string(), start: time, end: time, reason: z.enum(["silence", "not selected", "false start", "repeated", "filler", "feedback"]) })).max(500),
  limitations: z.array(z.string().max(300)).max(30),
  provenance: z.strictObject({ references: z.array(z.string()), analyses: z.array(z.string()) }),
});

/** Throws unless every instruction refers to this project's own footage and stays inside it. */
export function validatePlan(plan: unknown, projectId: string, media: EditMedia[]): PlanBody {
  const parsed = planSchema.safeParse(plan);
  const bad = (why: string): never => { throw new AppError(`Invalid editing plan: ${why}`, 422); };
  if (!parsed.success) bad(`${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
  const p = parsed.data!;
  if (p.projectId !== projectId) bad("it belongs to another project");
  const own = new Map(media.filter(m => m.projectId === projectId && m.role === "raw").map(m => [m.id, m]));
  for (const id of p.sources) if (!own.has(id)) bad("a source file is missing or not part of this project");
  let previous = 0;
  for (const [i, c] of p.clips.entries()) {
    const m = own.get(c.mediaId);
    if (!m || !p.sources.includes(c.mediaId)) bad(`clip ${c.id} uses a file that is not a source of this project`);
    const length = c.end - c.start;
    if (length < 0.3) bad(`clip ${c.id} is shorter than 0.3 s or ends before it starts`);
    if (c.end > m!.probe.duration + 0.05) bad(`clip ${c.id} runs past the end of its source`);
    const shown = length / (c.speed ?? 1);
    if (shown < 0.25) bad(`clip ${c.id} is too short at that speed`);
    const { type, duration } = c.transition;
    if (type === "cut" && duration !== 0) bad("a cut has no duration");
    if (type === "fade" && duration < 0.1) bad("a fade needs 0.1 to 0.5 s");
    // A longer crossfade would overlap speech from both clips: it only spans the padding.
    if (type === "crossfade" && (i === 0 || duration < 0.1 || duration > 2 * PAD || duration > Math.min(shown, previous) / 2)) bad(`clip ${c.id} has an invalid crossfade`);
    for (const id of c.scene?.assets ?? []) if (!media.some(x => x.id === id && x.projectId === projectId && x.role === "broll")) bad(`clip ${c.id} uses a picture that is not in this project`);
    if (c.keyframes?.some((k, n) => n && k.at <= c.keyframes![n - 1].at)) bad(`the zoom keyframes of clip ${c.id} are not in order`);
    if (c.tail && i !== p.clips.length - 1) bad("only the last clip can hold an end card");
    for (const q of [c.callout, c.broll]) if (q && (q.end <= q.start || q.start < c.start - 0.01 || q.end > c.end + 0.01)) bad(`an overlay is outside clip ${c.id}`);
    if (c.broll && !media.some(x => x.id === c.broll!.mediaId && x.projectId === projectId && x.role === "broll")) bad(`clip ${c.id} uses B-roll that is not in this project`);
    for (const q of c.captions) if (q.end <= q.start || q.start < c.start - 0.01 || q.end > c.end + 0.01) bad(`a caption is outside clip ${c.id}`);
    previous = shown;
  }
  if (new Set(p.clips.map(c => c.id)).size !== p.clips.length) bad("clip ids repeat");
  const ids = new Set(p.clips.map(c => c.id)), mine = (id: string, role: string) => media.some(x => x.id === id && x.projectId === projectId && x.role === role);
  for (const e of p.elements ?? []) {
    if (!ids.has(e.clip)) bad(`layer ${e.id} belongs to a clip that is not there`);
    if (e.kind === "text" ? !e.text : e.kind === "graphic" ? !e.template || !e.fields : !e.asset) bad(`layer ${e.id} has nothing to show`);
    if (e.kind === "graphic") { const why = graphicProblem(e.template!, e.fields!); if (why) bad(why); for (const id of e.fields!.pictures ?? []) { const m = media.find(x => x.id === id && x.projectId === projectId); if (m?.role !== "broll" || m.probe.duration) bad(`layer ${e.id} uses a picture that is not in this project`); } }
    else if (e.template || e.fields || e.accent || e.motion) bad(`layer ${e.id} is not a graphic`);
    const file = media.find(x => x.id === e.asset && x.projectId === projectId);
    if (e.kind === "image" && (file?.role !== "broll" || file.probe.duration)) bad(`layer ${e.id} uses a picture that is not in this project`);
    if (e.kind === "video" && (!file?.probe.duration || (file.role !== "broll" && file.role !== "raw"))) bad(`layer ${e.id} uses a video that is not in this project`);
    if (e.kind === "sound" && file?.role !== "music") bad(`layer ${e.id} uses a sound that is not in this project`);
    if ((e.kind === "video" || e.kind === "sound") && (e.from ?? 0) + e.seconds > file!.probe.duration + 0.05) bad(`layer ${e.id} plays past the end of "${file!.name}", which is ${file!.probe.duration.toFixed(1)} s long. Make it shorter or begin earlier in the file`);
    if (e.moves?.some((k, n) => n && k.at <= e.moves![n - 1].at)) bad(`the positions of layer ${e.id} are not in order`);
    if ((e.enter?.seconds ?? 0) + (e.exit?.seconds ?? 0) > e.seconds + 0.001) bad(`layer ${e.id} stays ${e.seconds} s, which is too short for its entrance and exit`);
    if (e.kind === "sound" && (e.enter || e.exit || e.mask || e.border || e.shadow || e.blur)) bad(`layer ${e.id} is a sound and has no look`);
    if ((e.kind === "text" || e.kind === "graphic") && (e.mask || e.border || e.shadow)) bad(`layer ${e.id} is no picture; masks, borders and shadows are for pictures and videos`);
  }
  if (new Set(p.elements?.map(e => e.id)).size !== (p.elements?.length ?? 0)) bad("layer ids repeat");
  if (p.audio.music && !mine(p.audio.music.mediaId, "music")) bad("the background sound is not in this project");
  if (p.lut && !mine(p.lut.mediaId, "lut")) bad("the colour table is not in this project");
  return p;
}

/** Candidate pieces: everything that is not silence, widened so that no transcribed speech is cut. */
export function segmentsOf(sources: Source[], removeSilence: boolean): { segments: Segment[]; limitations: string[] } {
  const out: Segment[] = [], limitations: string[] = [];
  for (const { media, analysis } of sources) {
    const d = media.probe.duration;
    let spans: [number, number][];
    if (media.probe.hasAudio && removeSilence) {
      let from = 0;
      spans = [];
      const words = analysis.transcript.segments.flatMap(s => s.words);
      for (const [s, e] of pauseCuts(words, analysis.silences, analysis.pauses ?? [], d)) { if (s > from) spans.push([from, s]); from = Math.max(from, e); }
      if (from < d) spans.push([from, d]);
      spans = spans.filter(([s, e]) => e - s > 0.1);
      // Speech is never removed because it was quiet. Without word times the transcript line is the guide.
      spans.push(...(words.length ? words : analysis.transcript.segments).map(s => [Math.max(0, s.start - 0.05), Math.min(d, s.end + 0.05)] as [number, number]));
      if (!spans.length) limitations.push(`${media.name}: the whole track is below the silence level, so nothing was removed.`);
    } else {
      // No audio to guide the cuts: keep everything, divided at scene changes.
      const points = media.probe.hasAudio ? [0, d] : [0, ...analysis.scenes, d];
      spans = points.slice(1).map((end, i) => [points[i], end]);
      if (!media.probe.hasAudio) limitations.push(`${media.name} has no audio: nothing is removed as silence.`);
    }
    if (!spans.length) spans = [[0, d]];
    spans.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const [s, e] of spans) {
      const last = merged.at(-1);
      if (last && s <= last[1] && (media.probe.hasAudio || s < last[1])) last[1] = Math.max(last[1], e);
      else merged.push([s, e]);
    }
    for (const [s, e] of merged.filter(([s, e]) => e - s >= 0.3)) {
      const text = analysis.transcript.segments.filter(t => t.start < e && t.end > s).map(t => t.text).join(" ");
      out.push({ id: `s${out.length + 1}`, mediaId: media.id, start: round(s), end: round(e), text });
    }
  }
  return { segments: out, limitations };
}

interface Choice { keep: string[]; captionPosition: "bottom" | "middle" | "top"; captionSize: "medium" | "large"; transition: "cut" | "fade" | "crossfade"; zoom: "none" | "punch" | "slow"; rationale?: string }

export function fallbackChoice(segments: Segment[], style: Characteristics): Choice {
  return {
    keep: segments.map(s => s.id), captionPosition: style.captionPosition ?? "bottom", captionSize: style.captionSize ?? "medium",
    transition: style.transition ?? "cut", zoom: style.zoom ?? (style.pace === "fast" ? "punch" : "none"),
  };
}

export interface Brief { context?: string; instructions?: string; targetSec?: number; brand?: string; id?: string; cloud?: { provider: string }; memory?: Recall }

/** Divides a long take at sentence ends or pauses, so framing can change without touching the sound. */
function splitLong(s: Segment, analysis: MediaAnalysis, every: number): Segment[] {
  if (s.end - s.start <= every * 1.5) return [s];
  const marks = [...analysis.transcript.segments.map(t => t.end), ...(analysis.pauses ?? []).map(([a, b]) => (a + b) / 2)]
    .map(round).filter(t => t > s.start + 2 && t < s.end - 2).sort((a, b) => a - b);
  const points = [s.start];
  for (const m of marks) if (m - points.at(-1)! >= every) points.push(m);
  points.push(s.end);
  return points.slice(1).map((end, i) => ({ ...s, start: points[i], end }));
}

export function buildPlan(input: { projectId: string; aspect: Aspect; sources: Source[]; refs: EditReference[]; segments: Segment[]; dropped: Dropped[]; units: Segment[]; choice: Choice; style: Characteristics; limitations: string[]; brief?: Brief; broll?: EditMedia[] }): PlanBody {
  const { projectId, aspect, sources, refs, segments, units, choice, style, brief = {} } = input;
  const byMedia = new Map(sources.map(s => [s.media.id, s]));
  const target = SIZES[aspect].width / SIZES[aspect].height;
  const captionsPossible = sources.some(s => s.analysis.transcript.segments.length);
  const captionsOn = captionsPossible && style.captions !== false;
  const limitations = [...input.limitations, "No visual model: the edit does not know what is on screen."];
  if (!captionsPossible) limitations.push(`No captions: ${sources.map(s => s.analysis.transcript.detail).filter((v, i, a) => a.indexOf(v) === i).join("; ")}`);

  const chosen = choice.keep.map(id => units.find(s => s.id === id)!).filter(Boolean);
  // Neighbouring units that were both kept stay one continuous take.
  const takes: Segment[] = [];
  for (const u of chosen) {
    const last = takes.at(-1);
    if (last && last.mediaId === u.mediaId && Math.abs(u.start - last.end) < 0.02) last.end = u.end;
    else takes.push({ ...u });
  }
  // A fast style, or a face to punch in on, gets framing changes inside long takes.
  const every = style.pace === "fast" ? 2.5 : style.zoom !== "none" && sources.some(s => s.analysis.subject) ? 6 : 0;
  if (takes.length > MAX_CLIPS) throw new AppError(`This footage needs ${takes.length} separate cuts and one plan holds ${MAX_CLIPS}. Nothing was dropped and no plan was saved: set a target length, or upload the recording in shorter parts.`, 422);
  const divide = (every: number) => takes.flatMap(s => (every ? splitLong(s, byMedia.get(s.mediaId)!.analysis, every) : [s]).map((p, i) => ({ ...p, split: i > 0 })));
  // Dividing long takes is only for framing, so a long video is divided less often rather than cut short.
  let step = every, pieces = divide(step);
  while (pieces.length > MAX_CLIPS) pieces = divide(step = step > 3600 ? 0 : step * 1.5);
  const punch = choice.zoom === "punch" || (every === 6 && choice.zoom === "none" && style.zoom === undefined);

  let previous = 0;
  const clips: Clip[] = pieces.map((s, i) => {
    const { media, analysis } = byMedia.get(s.mediaId)!;
    const ratio = media.probe.width / media.probe.height;
    // Cropping blind can lose what matters: it needs a request, an almost identical shape, or a face to follow.
    const framing = style.framing === "crop" || Math.abs(ratio / target - 1) < 0.05 || (style.framing !== "fit" && analysis.subject) ? "crop" : "fit";
    const length = s.end - s.start;
    let type = i === 0 ? (choice.transition === "fade" ? "fade" : "cut") : s.split ? "cut" : choice.transition;
    const duration = type === "cut" ? 0 : type === "fade" ? 0.25 : round(Math.min(0.25, previous / 2, length / 2));
    if (type === "crossfade" && duration < 0.1) type = "cut";
    previous = length;
    return {
      id: `c${i + 1}`, mediaId: s.mediaId, start: s.start, end: s.end, framing, cropX: framing === "crop" ? cropFor(media, analysis, aspect, s.start, s.end) : 0.5,
      zoom: punch ? (i % 2 ? "punch" : "none") : choice.zoom,
      transition: { type, duration: type === "cut" ? 0 : duration },
      captions: captionsOn ? cuesFor(analysis, s.start, s.end) : [],
    };
  });
  // Punch in where the words carry weight; when nothing stands out, alternate so long takes still move.
  if (punch && clips.some(emphatic)) {
    let held = false;
    clips.forEach((c, i) => { const on: boolean = i > 0 && !held && (emphatic(c) || i % 3 === 2); c.zoom = on ? "punch" : "none"; held = on; });
  }
  if (captionsOn) calloutsFor(clips).forEach((q, i) => { if (q) clips[i].callout = q; });
  const assets = input.broll ?? [];
  if (assets.length) {
    const { cuts, unused } = cutawaysFor(clips, assets);
    cuts.forEach((q, i) => { if (q) clips[i].broll = q; });
    if (unused.length) limitations.push(`B-roll not placed, because no spoken word matches its file name: ${unused.join(", ")}. Ask for it by clip.`);
  }
  if (clips.some(c => c.framing === "fit")) limitations.push("Footage with a different shape is fitted over a blurred background, so nothing is cropped away.");
  for (const { media, analysis } of sources) {
    if (analysis.subjectNote) limitations.push(`${media.name}: ${analysis.subjectNote}`);
    if (analysis.transcript.status === "done" && analysis.transcript.detail.includes("could not be")) limitations.push(`${media.name}: ${analysis.transcript.detail}`);
  }

  const removed: Dropped[] = [...input.dropped];
  for (const { media } of sources) {
    const all = segments.filter(s => s.mediaId === media.id);
    let from = 0;
    for (const s of all) { if (s.start - from > 0.2) removed.push({ mediaId: media.id, start: round(from), end: s.start, reason: "silence" }); from = Math.max(from, s.end); }
    if (media.probe.duration - from > 0.2) removed.push({ mediaId: media.id, start: round(from), end: media.probe.duration, reason: "silence" });
    for (const u of units.filter(u => u.mediaId === media.id)) if (!choice.keep.includes(u.id)) removed.push({ mediaId: media.id, start: u.start, end: u.end, reason: "not selected" });
  }
  return {
    projectId, aspect, sources: sources.map(s => s.media.id), clips,
    captions: { enabled: captionsOn, position: choice.captionPosition, size: choice.captionSize, animation: "word" },
    audio: { keepOriginal: true, normalize: true }, color: "natural", ...(brief.brand ? { brand: brief.brand.slice(0, 40) } : {}),
    removed: removed.sort((a, b) => a.start - b.start).slice(0, 500), limitations: limitations.map(l => l.slice(0, 300)).slice(0, 30),
    provenance: { references: refs.filter(r => r.status === "usable").map(r => r.id), analyses: sources.map(s => s.analysis.id) },
  };
}

export async function makePlan(input: { projectId: string; aspect: Aspect; sources: Source[]; refs: EditReference[]; brief?: Brief; broll?: EditMedia[]; rulesOnly?: boolean }, llm?: LlmProvider): Promise<PlanBody & Pick<EditPlan, "planner" | "ai">> {
  const started = Date.now();
  const brief = input.brief ?? {};
  // What the user typed for this edit outranks any reference.
  // The client's usual style comes last, what was kept for this project goes before its references.
  const style: Characteristics = { ...brief.memory?.base, ...mergeStyle(input.refs), ...brief.memory?.own, ...fromDescription(brief.instructions ?? "") };
  const { segments, limitations } = segmentsOf(input.sources, true);
  const { units: all, dropped } = refine(segments, input.sources);
  const about = `${brief.context ?? ""} ${brief.instructions ?? ""}`;
  const units = brief.targetSec ? fitTarget(all, input.sources, about, brief.targetSec) : all;
  const skipped: Dropped[] = all.filter(u => !units.includes(u)).map(u => ({ mediaId: u.mediaId, start: u.start, end: u.end, reason: "not selected" }));
  for (const r of input.refs) if (r.status !== "usable") limitations.push(`Reference not used, ${r.label}: ${r.limitations[0] ?? "unavailable"}`);
  let choice = fallbackChoice(units, style);
  const by = aiChoice();
  let planner: EditPlan["planner"] = { source: "fallback", ms: 0, note: "" };
  const ai: AiReport = { calls: 0, asked: 1, accepted: 0, retried: 0, failures: [], fallback: [] };

  if (input.rulesOnly) planner.note = "First timeline by rules: pauses and false starts removed. No model was asked.";
  else if (editingProblem(brief)) planner.note = `Rule-based plan, no model was asked: ${editingProblem(brief)}.`.slice(0, 300);
  else try {
    // Keep the prompt short: CPU inference. Long footage gets a style decision only.
    // Which parts to keep is only the model's to choose when there is a target length. Otherwise everything stays, so it
    // is not asked: a wrong list once cost two long calls for an answer that was never going to be used.
    const listable = units.length <= 30, choosing = listable && !!brief.targetSec;
    const request = {
      about: brief.context?.slice(0, 300) || undefined, instructions: brief.instructions?.slice(0, 300) || undefined,
      segments: listable ? units.map(s => ({ ...(choosing ? { id: s.id } : {}), seconds: Math.round((s.end - s.start) * 10) / 10, speech: s.text.slice(0, 80) })) : `${units.length} segments`,
      ...(choosing ? {} : { keep: "All segments are kept. Return keep as []" }),
      client: forModel(brief.memory),
      reference: { ...style, notes: input.refs.filter(r => r.status === "usable" && r.text).map(r => r.text!.slice(0, 200)).join(" ").slice(0, 400) || undefined },
    };
    const total = units.reduce((n, s) => n + s.end - s.start, 0);
    const kept = (ids: string[]) => units.filter(s => ids.includes(s.id)).reduce((n, s) => n + s.end - s.start, 0);
    ai.calls++;
    const result = await runTask("editplan", `Plan this edit.\n${block(request)}`, { provider: llm, project: brief });
    const v = result.value;
    // Unknown and repeated ids are left out rather than costing another call. Too short a list is not used at all.
    const listed = choosing ? units.filter(s => v.keep.includes(s.id)).map(s => s.id) : [];
    const enough = listed.length > 0 && kept(listed) >= total * 0.6;
    if (choosing && !enough) limitations.unshift("The model's choice of what to keep was not usable, so rules chose the parts. Its style choices were used.");
    // What the user wrote or what was measured wins over the model.
    choice = {
      keep: enough ? listed : choice.keep, rationale: v.rationale,
      captionPosition: style.captionPosition ?? choice.captionPosition, captionSize: style.captionSize ?? v.captionSize,
      transition: style.transition ?? v.transition, zoom: style.zoom ?? (style.pace === "fast" ? "punch" : v.zoom),
    };
    planner = { source: result.source, model: result.model, ms: 0, note: v.rationale };
    ai.accepted = 1;
  } catch (e: any) {
    planner.note = `Rule-based plan because ${by === "ollama" || by === "template" || by === "invalid" ? "the local model" : NAMES[by]} failed: ${String(e?.message).slice(0, 200)}`;
    ai.failures.push(String(e?.message).slice(0, 200));
    limitations.unshift(planner.note);
  }
  const body = buildPlan({ ...input, segments, dropped: [...dropped, ...skipped], units, choice, style, limitations });
  planner.ms = Date.now() - started;
  return { ...validatePlan(body, input.projectId, [...input.sources.map(s => s.media), ...(input.broll ?? [])]), planner, ai };
}

/** The editable part of a stored plan, without its bookkeeping. */
export function planBody(plan: EditPlan): PlanBody {
  const { id: _i, version: _v, createdAt: _c, planner: _p, ai: _a, parentVersion: _pv, changes: _ch, feedback: _f, key: _k, restores: _r, redo: _u, memory: _m, ...body } = plan;
  return body;
}
