/** Looks at a rendered preview and at what the plan put on it, and reports what is wrong with evidence. These are
 *  measurements and rules: no model sees the picture, so taste and graphic relevance are not judged. */
import path from "node:path";
import { ffmpegPath, ffprobePath, run } from "../render/probe.ts";
import { applyOps, type Op } from "./revise.ts";
import { planDuration } from "./timeline.ts";
import type { Source } from "./select.ts";
import type { PlanBody } from "./types.ts";

export interface Finding {
  scene: number; time: number; code: string; severity: "blocking" | "major" | "minor";
  evidence: string; fix?: string; op?: Op; confidence: number;
}
export const WEIGHT = { blocking: 10, major: 4, minor: 1 } as const;
export const score = (findings: Finding[]) => Math.max(0, 100 - findings.reduce((n, f) => n + WEIGHT[f.severity], 0));
export const NOT_CHECKED = ["Whether graphics look right or fit the meaning (no vision model)", "Caption spelling (no reference text)", "Audio by ear"];

export interface Measured { duration: number; video: number; audio: number; loudness?: number; peak?: number; black: [number, number][]; frozen: [number, number][] }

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

/** `locked` scenes were approved by a person: they are reported on but never changed. */
export function critique(plan: PlanBody, m: Measured, sources: Source[], locked = new Set<string>()): Finding[] {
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
  if (Number.isFinite(m.loudness) && Math.abs(m.loudness! + 14) > 3) add(whole, { code: "loudness", severity: "major", evidence: `${m.loudness} LUFS; the target is -14`, confidence: 1, ...(plan.audio.normalize ? {} : { fix: "Level the audio", op: { op: "audio" as const, normalize: true } }) });
  if (Number.isFinite(m.peak) && m.peak! > -0.5) add(whole, { code: "clipping", severity: "major", evidence: `True peak ${m.peak} dBFS`, confidence: 0.9 });
  for (const [s, e] of m.black) add(sceneAt(s), { code: "black", severity: "blocking", evidence: `Black picture from ${s.toFixed(1)} to ${e.toFixed(1)} s`, confidence: 0.95 }, s);
  for (const [s, e] of m.frozen) {
    const p = sceneAt(s);
    if (s >= p.from + p.speech - 0.2) continue; // the end card holds the last frame on purpose
    add(p, { code: "frozen", severity: "major", evidence: `Picture does not move from ${s.toFixed(1)} to ${e.toFixed(1)} s`, confidence: 0.7 }, s);
  }

  for (const [i, p] of placed.entries()) {
    const { c } = p, template = c.scene?.template ?? "talk";
    if (c.scene?.need?.status === "missing") add(p, { code: "missing-asset", severity: "major", evidence: `Wants: ${c.scene.need.what}`, fix: undefined, confidence: 0.9 });
    if (i && template !== "talk" && template !== "channels" && template === placed[i - 1].c.scene?.template)
      add(p, { code: "repeated-graphic", severity: "minor", evidence: `${template} again straight after the last scene`, fix: "Keep the speaker on screen", op: { op: "visual", on: false, clips: [c.id] }, confidence: 0.6 });
    if (template === "talk" && c.zoom === "none" && p.speech > 4.5)
      add(p, { code: "static", severity: "minor", evidence: `${p.speech.toFixed(1)} s of the speaker with no change of framing`, fix: "Push in slowly", op: { op: "zoom", value: "slow", clips: [c.id] }, confidence: 0.6 });
    for (const q of c.captions) {
      const seconds = (q.end - q.start) / (c.speed ?? 1), rate = q.text.length / Math.max(0.05, seconds);
      if (plan.captions.enabled && rate > 28) { add(p, { code: "caption-fast", severity: "minor", evidence: `"${q.text}" shows for ${seconds.toFixed(1)} s (${Math.round(rate)} characters a second)`, confidence: 0.8 }, p.from + (q.start - c.start)); break; }
    }
    const talking = c.captions.length;
    if (!talking && p.speech > 2.5) add(p, { code: "no-caption", severity: "major", evidence: `${p.speech.toFixed(1)} s with no caption`, confidence: 0.6 });
    // The face is measured in the source; cropping sideways keeps its height in the frame.
    const face = sources.find(s => s.media.id === c.mediaId)?.analysis.subject;
    if (plan.captions.enabled && face && c.scene?.layout !== "split" && c.scene?.layout !== "card" && plan.captions.position !== "bottom") {
      const line = plan.captions.position === "middle" ? 0.5 : 0.48;
      if (Math.abs(face.cy - line) < face.size / 2 + 0.06) add(p, { code: "caption-over-face", severity: "major", evidence: `Captions sit at ${Math.round(line * 100)}% of the height, where the face is`, fix: "Move captions to the bottom", op: { op: "captions", position: "bottom" }, confidence: 0.75 });
    }
  }
  return findings;
}

/** Applies every safe fix once. Returns nothing when there is nothing to change. */
export function fixes(plan: PlanBody, findings: Finding[], sources: Source[]): { body: PlanBody; changes: string[] } | undefined {
  const ops = new Map(findings.filter(f => f.op).map(f => [JSON.stringify(f.op), f.op!]));
  return ops.size ? applyOps(plan, [...ops.values()], sources) : undefined;
}
