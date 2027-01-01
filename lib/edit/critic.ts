/** Looks at a rendered preview and at what the plan put on it, and reports what is wrong with evidence. These are
 *  measurements and rules: no model sees the picture, so taste and graphic relevance are not judged. */
import path from "node:path";
import { ffmpegPath, ffprobePath, run } from "../render/probe.ts";
import { applyOps, lockedLayer, type Op } from "./revise.ts";
import { captionPlace, PANEL } from "./compose.ts";
import { planDuration } from "./timeline.ts";
import { inspectOutput } from "./quality.ts";
import type { Source } from "./select.ts";
import type { AiReport, EditMedia, Finding as Stored, PlanBody } from "./types.ts";

export type Finding = Stored & { op?: Op };
export const WEIGHT = { blocking: 10, major: 4, minor: 1 } as const;
export const score = (findings: Finding[]) => Math.max(0, 100 - findings.reduce((n, f) => n + WEIGHT[f.severity], 0));
export const NOT_CHECKED = ["Whether graphics look right or fit the meaning (no vision model)", "Caption spelling (no reference text)", "Audio by ear", "Whether lips match the words (only that the voice is where the recording has it)"];

export interface Measured { duration: number; video: number; audio: number; loudness?: number; peak?: number; black: [number, number][]; frozen: [number, number][]; panels?: Panel[] }
/** How much picture detail a graphic panel holds shortly after it appears: the spread of its brightness, 0 to 255. */
export interface Panel { clip: string; time: number; detail: number }

export async function measure(file: string): Promise<Measured> {
  const { stdout } = await run(ffprobePath(), ["-v", "error", "-show_entries", "stream=codec_type,duration:format=duration", "-of", "json", path.resolve(file)], { timeout: 60_000 });
  const probe = JSON.parse(stdout);
  const of = (type: string) => Number(probe.streams.find((s: any) => s.codec_type === type)?.duration ?? 0);
  const log = String((await run(ffmpegPath(), ["-hide_banner", "-nostats", "-i", path.resolve(file), "-vf", "blackdetect=d=0.3:pic_th=0.97,freezedetect=n=-60dB:d=1.5", "-af", "ebur128=peak=true", "-f", "null", "-"], { timeout: 600_000, maxBuffer: 30 * 1024 * 1024 })).stderr);
  const summary = log.slice(log.lastIndexOf("Summary:"));
  const spans = (start: RegExp, end: RegExp) => { const ends = [...log.matchAll(end)].map(m => Number(m[1])); return [...log.matchAll(start)].map((m, i) => [Number(m[1]), ends[i] ?? Number(probe.format.duration)] as [number, number]); };
  return {
    duration: Number(probe.format.duration), video: of("video"), audio: of("audio"),
    loudness: Number(/I:\s*(-?[\d.]+) LUFS/.exec(summary)?.[1] ?? NaN), peak: Number(/Peak:\s*(-?[\d.]+) dBFS/.exec(summary)?.[1] ?? NaN),
    black: spans(/black_start:([\d.]+)/g, /black_end:([\d.]+)/g), frozen: spans(/freeze_start: ([\d.]+)/g, /freeze_end: ([\d.]+)/g),
  };
}

/** Seconds a viewer may look at a panel before it shows something. */
export const PANEL_BY = 0.4;
/** Below this a panel is a flat colour. A panel with one short line of faint text measures about 8. */
export const BLANK = 4;
/** Looks at each split or full-screen graphic once, just after it should have filled. */
export async function measurePanels(file: string, plan: PlanBody): Promise<Panel[]> {
  const out: Panel[] = [];
  let at = 0;
  for (const c of plan.clips) {
    const from = at;
    at += planDuration([{ ...c, transition: { type: "cut", duration: 0 } }]) - (c.transition.type === "crossfade" ? c.transition.duration : 0);
    if (c.scene?.hidden || (c.scene?.layout !== "split" && c.scene?.layout !== "card")) continue;
    const time = Math.round((from + PANEL_BY) * 100) / 100;
    const { stdout } = await run(ffmpegPath(), ["-v", "error", "-ss", String(time), "-i", path.resolve(file), "-frames:v", "1", "-vf", `crop=iw:ih*${c.scene.layout === "card" ? 0.68 : PANEL}:0:0,scale=108:-2,format=gray`, "-f", "rawvideo", "-"], { timeout: 60_000, encoding: "buffer", maxBuffer: 1024 * 1024 }) as unknown as { stdout: Buffer };
    if (!stdout.length) continue;
    const mean = stdout.reduce((n, v) => n + v, 0) / stdout.length;
    out.push({ clip: c.id, time, detail: Math.round(Math.sqrt(stdout.reduce((n, v) => n + (v - mean) ** 2, 0) / stdout.length) * 10) / 10 });
  }
  return out;
}

/** `locked` scenes were approved by a person: they are reported on but never changed. */
export function critique(plan: PlanBody, m: Measured, sources: Source[], locked = new Set<string>(), ai?: AiReport): Finding[] {
  const findings: Finding[] = [];
  let at = 0;
  const placed = plan.clips.map(c => { const from = at, speech = (c.end - c.start) / (c.speed ?? 1); at += speech + (c.tail ?? 0); return { c, from, speech }; });
  const sceneAt = (t: number) => placed.findLast(p => p.from <= t + 0.01) ?? placed[0];
  const add = (p: (typeof placed)[number], f: Omit<Finding, "scene" | "time">, time = p.from) => {
    const scene = Number(p.c.id.slice(1));
    findings.push({ scene, time: Math.round(time * 10) / 10, ...f, ...(locked.has(p.c.id) ? { op: undefined, fix: undefined } : {}) });
  };
  const whole = placed[0];

  const expected = planDuration(plan.clips);
  if (Math.abs(m.duration - expected) > 0.15) add(whole, { code: "length", severity: "blocking", evidence: `The file lasts ${m.duration.toFixed(2)} s; the plan is ${expected.toFixed(2)} s`, confidence: 1 });
  if (Math.abs(m.video - m.audio) > 0.1) add(whole, { code: "sync", severity: "blocking", evidence: `Picture ${m.video.toFixed(2)} s, sound ${m.audio.toFixed(2)} s`, confidence: 1 });
  if (Number.isFinite(m.loudness) && (plan.audio.volume ?? 1) === 1 && Math.abs(m.loudness! + 14) > 1) add(whole, { code: "loudness", severity: "major", evidence: `${m.loudness} LUFS; the target is -14`, confidence: 1, ...(plan.audio.normalize ? {} : { fix: "Level the audio", op: { op: "audio" as const, normalize: true } }) });
  if (Number.isFinite(m.peak) && m.peak! > -0.5) add(whole, { code: "clipping", severity: "major", evidence: `True peak ${m.peak} dBFS`, confidence: 0.9 });
  for (const [s, e] of m.black) add(sceneAt(s), { code: "black", severity: "blocking", evidence: `Black picture from ${s.toFixed(1)} to ${e.toFixed(1)} s`, confidence: 0.95 }, s);
  for (const [s, e] of m.frozen) {
    const p = sceneAt(s);
    if (s >= p.from + p.speech - 0.2) continue; // the end card holds the last frame on purpose
    add(p, { code: "frozen", severity: "major", evidence: `Picture does not move from ${s.toFixed(1)} to ${e.toFixed(1)} s`, confidence: 0.7 }, s);
  }

  for (const q of m.panels ?? []) if (q.detail < BLANK) {
    const p = placed.find(x => x.c.id === q.clip);
    if (p) add(p, { code: "blank-panel", severity: "major", evidence: `The panel is still empty ${PANEL_BY} s after it appears`, fix: "Keep the speaker on screen", op: { op: "visual", on: false, clips: [q.clip] }, confidence: 0.85 }, q.time);
  }
  // Left-over moments and a speaker shown small are faults of the cut and the framing, so a rough cut is checked for them.
  for (const [i, p] of placed.entries()) {
    const a = sources.find(s => s.media.id === p.c.mediaId)?.analysis;
    if (placed.length > 1 && !p.c.tail && p.speech < 1 && a?.transcript.segments.some(t => t.words.length)
      && !a.transcript.segments.some(t => t.words.some(w => (w.start + w.end) / 2 >= p.c.start && (w.start + w.end) / 2 < p.c.end)))
      add(p, { code: "stray-clip", severity: "major", evidence: `Scene ${i + 1} lasts ${p.speech.toFixed(1)} s and nothing is said in it`, fix: "Remove it", op: { op: "removeClips", clips: [p.c.id] }, confidence: 0.8 });
  }
  const small = placed.find(p => { const s = sources.find(x => x.media.id === p.c.mediaId); return s && !s.analysis.subject && p.c.framing === "fit" && plan.aspect === "9:16" && s.media.probe.width > s.media.probe.height && !p.c.broll; });
  if (small) add(small, { code: "shown-small", severity: "major", evidence: "Wide footage is shown small over a blurred background, because no face position is known for it", fix: "Write \"crop\" under What should change, if the speaker is near the middle", confidence: 0.7 });
  // A rough cut has no captions, zooms or graphics yet, so only what was measured applies to it.
  if (plan.stage === "rough") return findings;
  for (const f of ai?.fallback ?? []) {
    const p = placed.find(x => x.c.id === `c${f.scene}`);
    if (p) add(p, { code: "rule-made", severity: "minor", evidence: `Rules chose this scene, not the model: ${f.why}`, confidence: 1 });
  }
  const pictures = new Map<string, number>();
  for (const [i, p] of placed.entries()) {
    for (const id of p.c.scene?.assets ?? []) {
      const before = pictures.get(id);
      if (before) add(p, { code: "repeated-picture", severity: "minor", evidence: `The same picture as in scene ${before}`, fix: "Keep the speaker on screen", op: { op: "visual", on: false, clips: [p.c.id] }, confidence: 0.7 });
      else pictures.set(id, Number(p.c.id.slice(1)));
    }
    const { c } = p, template = c.scene?.template ?? "talk";
    if (c.scene?.need?.status === "missing") add(p, { code: "missing-asset", severity: "major", evidence: `Wants: ${c.scene.need.what}`, fix: undefined, confidence: 0.9 });
    if (i && template !== "talk" && template !== "channels" && template === placed[i - 1].c.scene?.template)
      add(p, { code: "repeated-graphic", severity: "minor", evidence: `${template} again straight after the last scene`, fix: "Keep the speaker on screen", op: { op: "visual", on: false, clips: [c.id] }, confidence: 0.6 });
    if (template === "talk" && c.zoom === "none" && !c.keyframes && p.speech > 4.5)
      add(p, { code: "static", severity: "minor", evidence: `${p.speech.toFixed(1)} s of the speaker with no change of framing`, fix: "Push in slowly", op: { op: "zoom", value: "slow", clips: [c.id] }, confidence: 0.6 });
    for (const q of c.captions) {
      const seconds = (q.end - q.start) / (c.speed ?? 1), rate = q.text.length / Math.max(0.05, seconds);
      if (plan.captions.enabled && rate > 28) { add(p, { code: "caption-fast", severity: "minor", evidence: `"${q.text}" shows for ${seconds.toFixed(1)} s (${Math.round(rate)} characters a second)`, confidence: 0.8 }, p.from + (q.start - c.start)); break; }
    }
    const talking = c.captions.length;
    if (!talking && p.speech > 2.5) add(p, { code: "no-caption", severity: "major", evidence: `${p.speech.toFixed(1)} s with no caption`, confidence: 0.6 });
    // The face is measured in the source; cropping sideways keeps its height in the frame.
    const face = sources.find(s => s.media.id === c.mediaId)?.analysis.subject;
    const place = captionPlace(c.scene, plan.captions.position), own = plan.captions.y;
    if (plan.captions.enabled && face && c.scene?.layout !== "split" && c.scene?.layout !== "card" && (place !== "bottom" || own !== undefined)) {
      const line = own !== undefined ? own + 0.03 : place === "middle" ? 0.5 : 0.48;
      if (Math.abs(face.cy - line) < face.size / 2 + 0.06) add(p, { code: "caption-over-face", severity: "major", evidence: `Captions sit at ${Math.round(line * 100)}% of the height, where the face is`, fix: "Move captions to the bottom", ...(own === undefined ? { op: { op: "captions" as const, position: "bottom" as const } } : {}), confidence: 0.75 });
    }
  }
  return findings;
}

/** Applies every safe fix once. Returns nothing when there is nothing to change. */
export function fixes(plan: PlanBody, findings: Finding[], sources: Source[]): { body: PlanBody; changes: string[] } | undefined {
  const ops = new Map(findings.filter(f => f.op && !lockedLayer(plan, f.op)).map(f => [JSON.stringify(f.op), f.op!]));
  return ops.size ? applyOps(plan, [...ops.values()], sources) : undefined;
}

/** Checks a finished render against its plan. A check that cannot run says so; it never spoils the render. */
export async function review(file: string, plan: PlanBody, sources: Source[], ai?: AiReport, media?: EditMedia[], pathOf?: (m: EditMedia) => string): Promise<{ findings: Finding[]; score: number }> {
  try {
    const findings = critique(plan, { ...await measure(file), panels: plan.stage === "rough" ? [] : await measurePanels(file, plan) }, sources, undefined, ai);
    if (media && pathOf) for (const { clip, ...f } of await inspectOutput(file, plan, sources, media, pathOf)) {
      // What both ways of looking found is told once.
      if (f.code === "blank-frame" && findings.some(x => x.code === "black" && Math.abs(x.time - f.time) < 0.5)) continue;
      findings.push({ scene: Number(clip.slice(1)), ...f, time: Math.round(f.time * 10) / 10 });
    }
    const worst = Object.keys(WEIGHT);
    findings.sort((a, b) => worst.indexOf(a.severity) - worst.indexOf(b.severity) || a.time - b.time);
    return { findings: findings.slice(0, 60), score: score(findings) };
  } catch (e: any) {
    return { findings: [{ scene: 1, time: 0, code: "not-checked", severity: "major", evidence: `The automatic check could not run: ${String(e?.message).split("\n")[0].slice(0, 120)}`, confidence: 1 }], score: 0 };
  }
}
