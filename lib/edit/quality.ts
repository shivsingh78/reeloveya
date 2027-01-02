/** Checks that compare the finished video with the recording it was cut from and with what was laid over it. Like the rest
 *  of the review these are measurements and rules; no model is asked. */
import { existsSync } from "node:fs";
import path from "node:path";
import { ffmpegPath, ffprobePath, run } from "../render/probe.ts";
import type { Finding } from "./critic.ts";
import { INPUT_GUARD } from "./media.ts";
import { CAPTION_SIZE, captionTop, drawn, FLOATING, PANEL, stage } from "./scene-markup.ts";
import type { Source } from "./select.ts";
import { contentWords, cueWords, sameWord } from "./sound.ts";
import { FPS, overlaysFor, place, SAFE, SIZES, type Placed } from "./timeline.ts";
import type { Clip, EditMedia, PlanBody } from "./types.ts";

type Found = Omit<Finding, "scene" | "time"> & { clip: string; time: number };
const inside = (x: number, [a, b]: [number, number], room = 0) => x >= a - room && x <= b + room;

// ---- sound -------------------------------------------------------------------------------------------------------------
const RATE = 4000, STEP = 0.01, N = RATE * STEP, FLOOR = -70;
/** Level in dB for every hundredth of a second. Rumble is taken out, because the levelled voice has none either. */
async function levels(file: string, from = 0, seconds?: number): Promise<Float32Array> {
  const { stdout } = await run(ffmpegPath(), ["-v", "error", "-ss", from.toFixed(3), ...(seconds ? ["-t", seconds.toFixed(3)] : []), ...INPUT_GUARD, "-i", path.resolve(file), "-vn", "-map", "0:a:0", "-af", `aresample=${RATE}:async=1:first_pts=0,highpass=f=100,aformat=sample_fmts=s16:channel_layouts=mono`, "-f", "s16le", "-"],
    { timeout: 600_000, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }) as unknown as { stdout: Buffer };
  const pcm = new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length - (stdout.length % 2)));
  return Float32Array.from({ length: Math.floor(pcm.length / N) }, (_, i) => { let e = 0; for (let k = i * N; k < (i + 1) * N; k++) e += pcm[k] * pcm[k]; return Math.max(FLOOR, 10 * Math.log10(e / N / 32768 ** 2 + 1e-12)); });
}
const middle = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const around = (x: Float32Array, i: number, pick: (...n: number[]) => number) => { let v = x[i] ?? FLOOR; for (let k = Math.max(0, i - 3); k <= Math.min(x.length - 1, i + 3); k++) v = pick(v, x[k]); return v; };

/** What the finished sound should be like, and where it is not: words that went missing, and sound beside the picture. */
export function compareSound(out: Float32Array, wanted: { p: Placed; speech: number; source: Float32Array }[]): Found[] {
  const found: Found[] = [];
  const loud = Float32Array.from(wanted.flatMap(w => [...w.source])).sort(), speaks = Math.max(-50, (loud[Math.floor(loud.length * 0.95)] ?? 0) - 25);
  for (const { p, speech, source } of wanted) {
    const speed = p.c.speed ?? 1, steps = Math.floor(speech / STEP), at = Math.round(p.from / STEP), expect = Float32Array.from({ length: steps }, (_, i) => source[Math.round(i * speed)] ?? FLOOR);
    if ((p.c.volume ?? 1) < 0.1 || steps < 20) continue;
    const heard = (i: number) => out[at + i] ?? FLOOR, spoken = [...expect.keys()].filter(i => expect[i] > speaks);
    if (spoken.length < 20) continue;
    // How much louder or quieter this clip is made on the whole. A moment far below that is a hole, not levelling.
    const gain = middle(spoken.map(i => heard(i) - expect[i]));
    let run = 0, worst = 0, end = 0;
    for (let i = 6; i < steps - 6; i++) {
      const gone = around(expect, i, Math.min) > speaks && around(out, at + i, Math.max) < around(expect, i, Math.min) + gain - 15;
      run = gone ? run + 1 : 0;
      if (run > worst) { worst = run; end = i; }
    }
    if (gain < -25) found.push({ clip: p.c.id, time: p.from, code: "sound-lost", severity: "blocking", evidence: "Speech in the recording can hardly be heard here", confidence: 0.9 });
    else if (worst * STEP >= 0.08) found.push({ clip: p.c.id, time: p.from + (end - worst) * STEP, code: "dropout", severity: "blocking", evidence: `The sound drops out for ${(worst * STEP + 0.06).toFixed(2)} s while the recording has speech`, confidence: 0.85 });
    // Where the ups and downs of the voice fit best. A steady sound has none, and then nothing can be said.
    if (steps < 150) continue;
    const like = (lag: number) => {
      let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
      for (let i = 40; i < steps - 40; i++) { const a = Math.max(speaks - 15, expect[i]), b = Math.max(speaks - 15, heard(i + lag) - gain); n++; x += a; y += b; xx += a * a; yy += b * b; xy += a * b; }
      const sx = Math.sqrt(Math.max(0, xx / n - (x / n) ** 2)), sy = Math.sqrt(Math.max(0, yy / n - (y / n) ** 2));
      return sx < 3 || sy < 3 ? 0 : (xy / n - (x / n) * (y / n)) / (sx * sy);
    };
    let best = 0, fit = like(0);
    const now = fit;
    for (let lag = -40; lag <= 40; lag++) { const v = like(lag); if (v > fit) { fit = v; best = lag; } }
    if (fit > 0.7 && fit > now + 0.05 && Math.abs(best) >= 6) found.push({ clip: p.c.id, time: p.from, code: "out-of-step", severity: "blocking", evidence: `The voice comes ${Math.abs(best * 10)} ms ${best > 0 ? "after" : "before"} the picture`, confidence: Math.min(0.95, fit) });
  }
  return found;
}

/** Recorded too loud: the tops of the sound waves are cut off flat. Nothing done here caused it or can undo it. */
async function distorted(file: string): Promise<boolean> {
  const { stderr } = await run(ffmpegPath(), ["-hide_banner", "-nostats", ...INPUT_GUARD, "-i", path.resolve(file), "-vn", "-map", "0:a:0", "-af", "aformat=sample_fmts=s16,astats=measure_perchannel=none:measure_overall=Peak_level+Flat_factor", "-f", "null", "-"], { timeout: 600_000, maxBuffer: 20 * 1024 * 1024 });
  const value = (name: string) => Number(new RegExp(`${name}[^:]*: (-?[\\d.]+)`).exec(String(stderr))?.[1] ?? NaN);
  return value("Peak level") > -0.3 && value("Flat factor") > 5;
}

// ---- picture -----------------------------------------------------------------------------------------------------------
const W = 48, SIZE = W * W;
/** Empty frames and single frames that flash, looked for in every frame of the file, very small. */
export function blanks(frames: Uint8Array, covered: (t: number) => boolean): { time: number; seconds: number; kind: "blank" | "flash" }[] {
  const count = Math.floor(frames.length / SIZE), out: { time: number; seconds: number; kind: "blank" | "flash" }[] = [];
  const spread = (f: number) => { let s = 0, q = 0; for (let k = f * SIZE; k < (f + 1) * SIZE; k++) { s += frames[k]; q += frames[k] ** 2; } return Math.sqrt(Math.max(0, q / SIZE - (s / SIZE) ** 2)); };
  const apart = (a: number, b: number) => { let d = 0; for (let k = 0; k < SIZE; k++) d += Math.abs(frames[a * SIZE + k] - frames[b * SIZE + k]); return d / SIZE; };
  let from = -1;
  for (let f = 0; f <= count; f++) {
    const empty = f < count && !covered(f / FPS) && spread(f) < 1.5;
    if (empty && from < 0) from = f;
    if (!empty && from >= 0) { out.push({ time: from / FPS, seconds: (f - from) / FPS, kind: "blank" }); from = -1; }
    if (f > 0 && f < count - 1 && !empty && !covered(f / FPS)) { const a = apart(f - 1, f), b = apart(f, f + 1); if (a > 25 && b > 25 && apart(f - 1, f + 1) < 6) out.push({ time: f / FPS, seconds: 1 / FPS, kind: "flash" }); }
  }
  return out;
}

/** Frames of the scenes in order, four in a row, on as many pictures as it takes. */
export const PER_SHEET = 12, MOST_SHEETS = 4;
export async function contactSheets(file: string, plan: PlanBody, to: (n: number) => string): Promise<{ scenes: number[] }[]> {
  const placed = place(plan.clips), every = Math.max(1, placed.length / (PER_SHEET * MOST_SHEETS));
  // A little after the middle, when a graphic has come in and its lines have been said.
  const shown = Array.from({ length: Math.ceil(placed.length / every) }, (_, i) => placed[Math.floor(i * every)]), sheets: { scenes: number[] }[] = [];
  for (let i = 0; i < shown.length; i += PER_SHEET) {
    const part = shown.slice(i, i + PER_SHEET), frames = part.map(p => Math.round((p.from + p.length * 0.6) * FPS));
    await run(ffmpegPath(), ["-v", "error", "-y", "-i", path.resolve(file), "-an", "-vf", `select='${frames.map(f => `eq(n\\,${f})`).join("+")}',scale=240:-2,tile=${Math.min(4, part.length)}x${Math.ceil(part.length / 4)}:padding=6:color=black`, "-frames:v", "1", "-fps_mode", "passthrough", "-q:v", "4", to(sheets.length + 1)], { timeout: 600_000 });
    sheets.push({ scenes: part.map(p => p.i + 1) });
  }
  return sheets;
}

// ---- layout and words: these need only the plan ------------------------------------------------------------------------
type Box = { left: number; right: number; top: number; bottom: number };
/** What the platforms draw over a vertical video themselves: name, buttons and the description. */
const letters = (s: string) => [...s.replace(/\p{Mn}/gu, "")].length;
/** Where a line of captions is drawn, as shares of the frame. Widths are estimated on the wide side. */
export function captionBox(c: Clip, plan: PlanBody, text: string): Box {
  const { width: U, height: V, vertical } = stage(SIZES[plan.aspect]), o = plan.captions, px = CAPTION_SIZE[o.size] * (o.scale ?? 1), room = 960 - 52;
  let lines = 1, x = 0, widest = 0;
  for (const w of text.split(/\s+/)) { const n = letters(w) * px * 0.6; if (x && x + px * 0.28 + n > room) { lines++; x = n; } else x += (x ? px * 0.28 : 0) + n; widest = Math.max(widest, x); }
  const top = Math.round(captionTop(drawn(c), o, vertical) * V), wide = lines > 1 ? 960 : Math.min(960, widest + 52), left = (o.x ?? 0.5) * U - 480 + (o.align === "left" ? 0 : o.align === "right" ? 960 - wide : (960 - wide) / 2);
  return { left: left / U, right: (left + wide) / U, top: top / V, bottom: (top + lines * px * 1.6) / V };
}
const meets = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.02 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.015;

export function placement(plan: PlanBody): Found[] {
  const found: Found[] = [], { width: U, height: V, vertical } = stage(SIZES[plan.aspect]), safe = vertical ? SAFE.vertical : SAFE.other;
  const placed = place(plan.clips), layers = overlaysFor(placed, plan.elements), told = new Set<string>();
  const once = (key: string, f: Found) => { if (!told.has(key)) { told.add(key); found.push(f); } };
  for (const p of placed) {
    const { c } = p, s = drawn(c), speed = c.speed ?? 1;
    for (const q of plan.captions.enabled ? c.captions : []) {
      const box = captionBox(c, plan, q.text), from = (q.start - c.start) / speed, to = (q.end - c.start) / speed, time = p.from + Math.max(0, from);
      if (box.bottom > safe.bottom || box.top < safe.top || box.left < safe.left - 0.02 || box.right > safe.right + 0.02)
        once("edge", { clip: c.id, time, code: "caption-edge", severity: "major", evidence: `The caption "${q.text}" reaches ${box.bottom > safe.bottom ? "so low that buttons and the description of the app cover it" : "too close to the edge"}`, confidence: 0.7, ...(box.bottom > safe.bottom && plan.captions.size === "large" && !plan.captions.scale ? { fix: "Use medium captions", op: { op: "captions" as const, size: "medium" as const } } : {}) });
      if (to - from < 0.25) found.push({ clip: c.id, time, code: "caption-flash", severity: "minor", evidence: `The caption "${q.text}" shows for only ${Math.max(0, to - from).toFixed(2)} s`, confidence: 0.9 });
      if (s && s.template !== "talk") {
        const g = vertical ? 1 : V / 1920, dy = s.dy ?? 0, k = s.scale ?? 1;
        const own = s.layout === "split" ? { left: 0, right: 1, top: 0, bottom: PANEL } : s.layout === "full" && FLOATING.includes(s.template) ? s.template === "lowerthird" ? { left: 0.05, right: 0.9, top: (950 * g) / V + dy, bottom: ((950 + 170 * k) * g) / V + dy } : { left: 0.1, right: 0.9, top: (210 * g) / V + dy, bottom: ((210 + 150 * k) * g) / V + dy } : undefined;
        if (own && meets(box, own)) once("graphic", { clip: c.id, time, code: "caption-over-graphic", severity: "major", evidence: `Captions and the graphic of scene ${p.i + 1} are drawn over each other`, confidence: 0.7, ...(plan.captions.y === undefined ? { fix: "Move captions to the bottom", op: { op: "captions" as const, position: "bottom" as const } } : { fix: "Move one of them in the editor" }) });
      }
      for (const o of layers[p.i] ?? []) {
        const e = o.element;
        if (e.hidden || e.under || (e.opacity ?? 1) < 0.15 || e.moves?.length || Math.min(o.to, to) - Math.max(o.from, from) < 0.1) continue;
        const size = (e.size ?? 0.07) * Math.min(U, V), lines = e.kind === "text" ? Math.max(1, Math.ceil((letters(e.text ?? "") * size * 0.55) / (e.width * U))) : 0;
        const high = e.kind === "text" ? (lines * size * 1.35) / V : (e.width * U * 0.6) / V, wide = e.kind === "text" && lines === 1 ? Math.min(e.width, (letters(e.text ?? "") * size * 0.55) / U) : e.width;
        if (meets(box, { left: e.x - wide / 2, right: e.x + wide / 2, top: e.y - high / 2, bottom: e.y + high / 2 })) once(`layer${e.id}`, { clip: c.id, time: p.from + Math.max(from, o.from), code: "caption-covered", severity: "major", evidence: `${e.kind === "text" ? `The title "${e.text}"` : e.kind === "video" ? "A video layer" : e.kind === "graphic" ? "A motion graphic" : "A picture"} lies over the captions`, fix: "Move one of them in the editor", confidence: 0.65 });
      }
    }
  }
  return found;
}

/** Cuts that go through a word, by the measured words and the level of the recording. */
export function cutWords(plan: PlanBody, sources: Source[]): Found[] {
  const found: Found[] = [], placed = place(plan.clips);
  for (const p of placed) {
    const { c } = p, a = sources.find(s => s.media.id === c.mediaId)?.analysis;
    if (!a || (c.volume ?? 1) < 0.1) continue;
    const others = plan.clips.filter(x => x !== c && x.mediaId === c.mediaId), words = a.transcript.segments.flatMap(s => s.words), fix: { start?: number; end?: number } = {}, said: string[] = [];
    for (const side of ["start", "end"] as const) {
      const at = c[side], before = placed[p.i - 1]?.c, after = placed[p.i + 1]?.c;
      const goesOn = side === "start" ? before?.mediaId === c.mediaId && Math.abs(before.end - at) < 0.05 : after?.mediaId === c.mediaId && Math.abs(after.start - at) < 0.05;
      // A word that seems to last longer than this was measured across a pause.
      const w = words.find(x => x.start + 0.08 < at && at < x.end - 0.08 && x.end - x.start < 1.2);
      if (goesOn || !w || [...a.pauses ?? [], ...a.silences].some(s => inside(at, s, 0.02))) continue;
      const most = side === "start" ? w.end - at > at - w.start : at - w.start > w.end - at;
      const to = side === "start" ? (most ? Math.max(0, w.start - 0.04) : w.end + 0.02) : most ? w.end + 0.06 : w.start - 0.02;
      if (!others.some(x => to > x.start && to < x.end)) fix[side] = Math.round(to * 1000) / 1000;
      said.push(w.word);
      found.push({ clip: c.id, time: side === "start" ? p.from : p.from + p.length, code: "cut-word", severity: "major", evidence: `The cut goes through the word "${w.word}"`, confidence: 0.65 });
    }
    const start = fix.start ?? c.start, end = Math.min(fix.end ?? c.end, sources.find(s => s.media.id === c.mediaId)!.media.probe.duration);
    if (said.length && (fix.start !== undefined || fix.end !== undefined) && end - start > 0.5 && !c.keyframes && !c.broll) Object.assign(found.at(-1)!, { fix: "Move the cut to the edge of the word", op: { op: "trimClip", clip: c.id, start, end } });
  }
  return found;
}

/** A title none of whose words are said in its scene or beside it. It may still be right, so it is only pointed out. */
export function titles(plan: PlanBody, sources: Source[]): Found[] {
  return plan.clips.flatMap((c, i) => {
    const s = drawn(c);
    if (!s?.title || s.template === "talk" || s.template === "wordmark" || s.template === "previous") return [];
    const near = plan.clips.slice(Math.max(0, i - 1), i + 2), from = place(plan.clips)[i].from;
    const said = near.flatMap(x => [...contentWords(x.captions.map(q => q.text).join(" ")), ...contentWords(cueWords(x.captions).map(w => w.word).join(" ")), ...(sources.find(y => y.media.id === x.mediaId)?.analysis.transcript.segments ?? []).flatMap(g => g.words).filter(w => w.end > x.start && w.start < x.end).flatMap(w => contentWords(w.word))]);
    const own = contentWords(s.title), brand = contentWords(plan.brand ?? "");
    if (!said.length || !own.length || own.some(w => [...said, ...brand].some(v => sameWord(w, v)))) return [];
    return [{ clip: c.id, time: from, code: "title-unsaid", severity: "minor" as const, evidence: `None of the words of the title "${s.title}" are said around here`, confidence: 0.5 }];
  });
}

/** Pictures and sounds the plan uses that the project no longer has. They are left out of the video without a word. */
export function missing(plan: PlanBody, media: Pick<EditMedia, "id">[]): Found[] {
  const has = new Set(media.map(m => m.id)), gone: Found[] = [], placed = place(plan.clips);
  const say = (clip: string, time: number, what: string) => gone.push({ clip, time, code: "missing-media", severity: "blocking", evidence: `${what} is used here but is no longer in the project`, confidence: 1 });
  for (const p of placed) for (const id of [...(drawn(p.c)?.assets ?? []), ...(p.c.broll ? [p.c.broll.mediaId] : [])]) if (!has.has(id)) say(p.c.id, p.from, "A picture");
  for (const e of plan.elements ?? []) if (e.asset && !e.hidden && !has.has(e.asset)) say(e.clip, placed.find(p => p.c.id === e.clip)?.from ?? 0, e.kind === "sound" ? "A sound" : e.kind === "video" ? "A video layer" : "A picture");
  for (const e of plan.elements ?? []) if (!e.hidden && e.fields?.pictures?.some(p => !has.has(p))) say(e.clip, placed.find(p => p.c.id === e.clip)?.from ?? 0, "A picture");
  if (plan.audio.music && !has.has(plan.audio.music.mediaId)) say(plan.clips[0].id, 0, "The background sound");
  return gone;
}

/** Everything above for one finished file. */
export async function inspectOutput(file: string, plan: PlanBody, sources: Source[], media: EditMedia[], pathOf: (m: EditMedia) => string): Promise<Found[]> {
  const placed = place(plan.clips), found: Found[] = [...missing(plan, media), ...cutWords(plan, sources), ...(plan.stage === "rough" ? [] : [...placement(plan), ...titles(plan, sources)])];
  const starts = JSON.parse((await run(ffprobePath(), ["-v", "error", "-show_entries", "stream=codec_type,start_time", "-of", "json", path.resolve(file)], { timeout: 60_000 })).stdout).streams as { start_time?: string }[];
  const apart = Math.abs(Number(starts[0]?.start_time ?? 0) - Number(starts[1]?.start_time ?? 0));
  if (apart > 0.06) found.push({ clip: placed[0].c.id, time: 0, code: "out-of-step", severity: "blocking", evidence: `Sound and picture begin ${Math.round(apart * 1000)} ms apart`, confidence: 1 });

  const fades = placed.flatMap((p): [number, number][] => p.c.transition.type === "fade" ? [[p.from - p.c.transition.duration - 0.07, p.from + p.c.transition.duration + 0.07]] : []);
  const frames = (await run(ffmpegPath(), ["-v", "error", "-i", path.resolve(file), "-an", "-vf", `fps=${FPS},scale=${W}:${W},format=gray`, "-f", "rawvideo", "-"], { timeout: 600_000, encoding: "buffer", maxBuffer: 512 * 1024 * 1024 }) as unknown as { stdout: Buffer }).stdout;
  const at = (t: number) => (placed.findLast(p => p.from <= t + 0.01) ?? placed[0]).c.id;
  for (const b of blanks(frames, t => fades.some(f => inside(t, f))).slice(0, 10)) found.push({ clip: at(b.time), time: b.time, code: b.kind === "blank" ? "blank-frame" : "flash", severity: b.kind === "blank" ? "blocking" : "major", evidence: b.kind === "blank" ? `Nothing is shown for ${b.seconds.toFixed(2)} s` : "One single frame shows something else", confidence: 0.85 });

  if ((plan.audio.volume ?? 1) >= 0.1) {
    const out = await levels(file), wanted: Parameters<typeof compareSound>[1] = [], known = new Map(media.map(m => [m.id, m]));
    for (const p of placed) {
      const m = known.get(p.c.mediaId);
      if (!m?.probe.hasAudio || !existsSync(pathOf(m))) continue;
      const speed = p.c.speed ?? 1, speech = Math.min(p.length, (p.c.end - p.c.start) / speed);
      wanted.push({ p, speech, source: await levels(pathOf(m), p.c.start, speech * speed) });
    }
    const t = placed.at(-1)!, total = t.from + t.length, { fadeIn = 0, fadeOut = 0 } = plan.audio;
    // Where the person asked for a fade, quieter is right.
    found.push(...compareSound(out, wanted).filter(f => f.code !== "dropout" || ((fadeIn === 0 || f.time > fadeIn) && (fadeOut === 0 || f.time < total - fadeOut - 0.2) && !fades.some(x => inside(f.time, x)))));
    for (const m of media) if (m.probe.hasAudio && plan.sources.includes(m.id) && await distorted(pathOf(m))) found.push({ clip: placed.find(p => p.c.mediaId === m.id)?.c.id ?? placed[0].c.id, time: 0, code: "recorded-distorted", severity: "minor", evidence: `"${m.name}" was recorded too loud and sounds rough. That cannot be undone here`, confidence: 0.7 });
  }
  return found;
}
