/** Executes a validated plan. Sources are only read; every argument is passed as a list, never through a shell. */
import { mixed, needsMix, soundtrack, type Laid } from "./soundtrack.ts";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { ffmpegPath, inspect, run } from "../render/probe.ts";
import { dataDir } from "../store.ts";
import { renderCaptions, type Art } from "./captions.ts";
import { drawn, PANEL, renderScenes, windowOf, type Picture, type Segment } from "./compose.ts";
import { AUDIO_GUARD, IMAGE_GUARD, INPUT_GUARD, sha256 } from "./media.ts";
import { planBody, validatePlan } from "./plan.ts";
import { SIZES } from "./timeline.ts";
import type { Clip, EditMedia, EditPlan, Ease } from "./types.ts";
import { curveOf, ease } from "./motion.ts";
import { inFilter, lutFile } from "./lut.ts";

import { FPS, frameCount, heard, overlaysFor, place, planDuration, shows, type Overlay } from "./timeline.ts";
export { frameCount, planDuration };
export const projectDir = (projectId: string) => path.join(dataDir(), "edits", path.basename(projectId));
export const mediaPath = (m: EditMedia) => path.join(projectDir(m.projectId), m.role, path.basename(m.file));
const ffmpeg = (args: string[]) => run(ffmpegPath(), ["-v", "error", "-y", "-filter_complex_threads", String(config().edit.threads), ...args], { timeout: config().render.timeoutSec * 1000, maxBuffer: 20 * 1024 * 1024 });
const pre = () => ["-threads", String(config().edit.threads), "-c:v", "libx264"];

/** Fixed, gentle corrections. Plans choose a name; the filter text is never taken from a plan or a model. */
const COLORS = {
  none: "", natural: "eq=contrast=1.04:gamma=1.03", warm: "eq=contrast=1.03,colorbalance=rm=0.04:bm=-0.04",
  cool: "eq=contrast=1.03,colorbalance=rm=-0.04:bm=0.04", punchy: "eq=contrast=1.1:saturation=1.12",
};

/** Follows the speaker: straight lines between the planned camera positions. Numbers only, never text from a plan. */
export function cropExpression(c: Clip): string {
  const p = c.track;
  if (!p?.length) return String(c.cropX);
  let e = p.at(-1)![1].toFixed(4);
  for (let i = p.length - 2; i >= 0; i--) e = `if(lt(t,${p[i + 1][0].toFixed(3)}),${p[i][1].toFixed(4)}+(${(p[i + 1][1] - p[i][1]).toFixed(4)})*clip((t-${p[i][0].toFixed(3)})/${(p[i + 1][0] - p[i][0]).toFixed(3)},0,1),${e})`;
  return e;
}

/** The camera leaves a smear while it zooms: several pictures of each frame, a moment apart, laid over one another.
 *  `still` names the two places of the camera between which one single picture is taken. */
export interface Smeared { amount: number; still?: boolean }
const SHUTTER = 8;
/** How many pictures make one frame, and from when to when they are taken, in frames around its moment. */
export const shutter = (amount: number) => { const n = Math.max(2, Math.round(amount * SHUTTER)), last = Math.floor(n / 2); return { n, last, from: (last - n + 1) / SHUTTER, to: last / SHUTTER }; };

/** Zoom over the clip's own output time. Eased between keyframes and held before the first and after the last. */
export function zoomFilter(c: Clip, W: number, H: number, seconds: number, blur?: Smeared): string {
  const speed = c.speed ?? 1;
  const points = c.keyframes?.length ? c.keyframes.map(k => ({ ...k, t: (k.at - c.start) / speed }))
    : c.zoom === "slow" ? [{ t: 0, scale: 1, x: 0.5, y: 0.5 }, { t: seconds, scale: 1.06, x: 0.5, y: 0.5 }] : [];
  if (!points.length || points.every(p => p.scale === 1)) return "";
  // For a smear the clock runs faster, and only a clip that moves needs one.
  const smeared = blur && points.some(p => p.scale !== points[0].scale || p.x !== points[0].x || p.y !== points[0].y) ? shutter(blur.amount).n : 0, now = smeared && !blur!.still ? `on/${FPS * SHUTTER}` : `on/${FPS}`;
  const eased = !!c.keyframes?.some(k => k.ease);
  const curve = (key: "scale" | "x" | "y") => {
    if (smeared && blur!.still) return `${points[0][key].toFixed(5)}+(${(points.at(-1)![key] - points[0][key]).toFixed(5)})*on/${smeared - 1}`;
    if (eased) {
      // A Bezier curve as 24 short straight pieces, each added once its time has come.
      const parts = [points[0][key].toFixed(5)], PIECES = 24;
      points.slice(1).forEach((b, i) => {
        const a = points[i], d = b[key] - a[key], curve = "ease" in b && b.ease ? curveOf(b.ease as Ease) : curveOf("smooth"), piece = (b.t - a.t) / PIECES;
        if (Math.abs(d) > 1e-6) for (let n = 0; n < PIECES; n++) { const step = d * (ease(curve, (n + 1) / PIECES) - ease(curve, n / PIECES)); if (Math.abs(step) > 1e-6) parts.push(`(${step.toFixed(6)})*clip((${now}-(${(a.t + n * piece).toFixed(4)}))/${piece.toFixed(5)},0,1)`); }
      });
      return `clip(${parts.join("+")},${key === "scale" ? "1,10" : "0,1"})`;
    }
    let e = points.at(-1)![key].toFixed(4);
    for (let i = points.length - 2; i >= 0; i--) {
      const a = points[i], b = points[i + 1], u = `clip((${now}-(${a.t.toFixed(3)}))/${(b.t - a.t).toFixed(3)},0,1)`;
      const moved = c.keyframes?.length ? `(${u}*${u}*(3-2*${u}))` : u;
      e = `if(lt(${now},${b.t.toFixed(3)}),${a[key].toFixed(4)}+(${(b[key] - a[key]).toFixed(4)})*${moved},${e})`;
    }
    return e;
  };
  // Enlarged first, because positions are whole pixels: without it a slow move trembles.
  return `scale=${W * 2}:${H * 2},zoompan=z='${curve("scale")}':x='(iw-iw/zoom)*(${curve("x")})':y='(ih-ih/zoom)*(${curve("y")})':d=${smeared ? (blur!.still ? smeared : SHUTTER) : 1}:s=${W}x${H}:fps=${smeared ? FPS * SHUTTER : FPS}${!smeared ? "" : `,tmix=frames=${smeared},select='${blur!.still ? `eq(n,${smeared - 1})` : `eq(mod(n,${SHUTTER}),${shutter(blur!.amount).last})`}',setpts=N/${FPS}/TB,fps=${FPS}`}`;
}

export function clipFilter(c: Clip, size: { width: number; height: number }, fadeOut: number, color: keyof typeof COLORS = "none", more: { lut?: string; blur?: Smeared } = {}): { video: string; audio: string } {
  const { width: W } = size, seconds = frameCount(c) / FPS, speed = c.speed ?? 1, spoken = (c.end - c.start) / speed;
  // Under a panel the speaker gets the lower part of the frame.
  const split = drawn(c)?.layout === "split", panel = split ? Math.round((size.height * PANEL) / 2) * 2 : 0;
  const H = size.height - panel;
  const start = `[0:v]${speed === 1 ? "" : `setpts=(PTS-STARTPTS)/${speed},`}fps=${FPS}:start_time=0,setsar=1`;
  let video = c.framing === "crop"
    ? `${start},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:x='(iw-${W})*(${cropExpression(c)})':y='(ih-${H})/2'[f0]`
    : `${start},split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:2,eq=brightness=-0.12[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[f0]`;
  // "Slow" used to drift to the top left corner, because crop keeps the position it had at the first frame.
  const moving = zoomFilter(c, W, H, seconds, more.blur);
  if (moving) video += `;[f0]${moving}[z]`;
  else if (c.zoom === "punch") video += `;[f0]scale=${Math.round(W * 0.54) * 2}:${Math.round(H * 0.54) * 2},crop=${W}:${H}[z]`;
  else video += `;[f0]null[z]`;
  // The end card holds the last frame; nothing of the source after the cut is shown or heard.
  const held = [...(c.tail ? [`trim=duration=${spoken.toFixed(6)}`, `tpad=stop_mode=clone:stop_duration=${(c.tail + 0.1).toFixed(3)}`] : []), ...(panel ? [`pad=${W}:${size.height}:0:${panel}`] : [])];
  const fades: string[] = [], afades: string[] = [];
  // Video fades through black; the audio ramp is very short so that words are not swallowed.
  if (c.transition.type === "fade") { fades.push(`fade=t=in:st=0:d=${c.transition.duration}`); afades.push("afade=t=in:st=0:d=0.05"); }
  if (fadeOut) { fades.push(`fade=t=out:st=${Math.max(0, seconds - fadeOut).toFixed(3)}:d=${fadeOut}`); afades.push(`afade=t=out:st=${Math.max(0, seconds - 0.05).toFixed(3)}:d=0.05`); }
  return {
    video: `${video};[z]${[COLORS[color], ...(more.lut ? [`format=gbrp,lut3d=file=${inFilter(more.lut)}:interp=tetrahedral`] : []), ...held, ...fades, "scale=out_range=tv", "setsar=1", "format=yuv420p"].filter(Boolean).join(",")}`,
    // aresample keeps any audio/video offset of the source; apad and atrim make both streams the same length.
    audio: ["aresample=48000:async=1:first_pts=0", "aformat=channel_layouts=stereo", ...(speed === 1 ? [] : [`atempo=${speed}`]), ...(c.tail ? [`atrim=duration=${spoken.toFixed(6)}`] : []), "apad", `atrim=duration=${seconds.toFixed(6)}`, ...afades].join(","),
  };
}

type Size = { width: number; height: number };
type Spoken = { art: Art; start: number; end: number };

/** What the captions of one clip show, moment by moment, in the clip's output time. */
export function captionStates(c: Clip, animation: EditPlan["captions"]["animation"]): { states: Spoken[]; starts: number[] } {
  const speed = c.speed ?? 1, to = (t: number) => Math.max(0, (t - c.start) / speed);
  const states: Spoken[] = [], starts: number[] = [];
  for (const q of c.captions) {
    starts.push(to(q.start));
    if (animation !== "word") { states.push({ art: { kind: "line", text: q.text }, start: to(q.start), end: to(q.end) }); continue; }
    const words = q.text.split(/\s+/);
    // Edited text no longer matches the measured words, so it is spread evenly instead.
    const timed = q.words?.map(w => w.word).join(" ") === q.text ? q.words!.map(w => w.start) : words.map((_, i) => q.start + ((q.end - q.start) * i) / words.length);
    words.forEach((_, i) => {
      const from = i ? timed[i] : q.start, until = i + 1 < words.length ? timed[i + 1] : q.end;
      if (until - from > 0.01) states.push({ art: { kind: "line", text: q.text, words, active: i }, start: to(from), end: to(until) });
    });
  }
  return { states, starts };
}

const key = (a: Art) => JSON.stringify(a);

interface Layers { images: Map<string, string>; blank: string; broll?: EditMedia; scene?: string; lut?: string }

async function renderClip(c: Clip, m: EditMedia, size: Size, fadeOut: number, plan: EditPlan, layers: Layers, work: string, out: string) {
  const frames = frameCount(c), seconds = frames / FPS, speed = c.speed ?? 1;
  const f = clipFilter(c, size, fadeOut, plan.color ?? "none", { lut: layers.lut, blur: plan.blur ? { amount: plan.blur } : undefined });
  const inputs = ["-ss", c.start.toFixed(3), "-t", (seconds * speed + 0.5).toFixed(3), ...INPUT_GUARD, "-i", mediaPath(m)];
  if (!m.probe.hasAudio) inputs.push("-f", "lavfi", "-t", seconds.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo");
  let next = m.probe.hasAudio ? 1 : 2, label = "v0";
  let graph = `${f.video}[v0];${m.probe.hasAudio ? "[0:a]" : "[1:a]"}${f.audio}[a]`;
  const overlay = (input: string[], options: string, prepare = "") => {
    inputs.push(...input);
    const from = prepare ? `p${next}` : `${next}:v`;
    if (prepare) graph += `;[${next}:v]${prepare}[${from}]`;
    graph += `;[${label}][${from}]overlay=${options}[v${next}]`;
    label = `v${next++}`;
  };
  const at = (t: number) => ((t - c.start) / speed).toFixed(3);
  if (c.broll && layers.broll) {
    const b = layers.broll, { width: W, height: H } = size, start = at(c.broll.start), end = at(c.broll.end);
    const still = !b.probe.duration;
    // The picture changes; the voice underneath is untouched.
    overlay([...(still ? ["-loop", "1", "-framerate", String(FPS)] : []), "-t", (Number(end) - Number(start) + 0.1).toFixed(3), ...(still ? IMAGE_GUARD : INPUT_GUARD), "-i", mediaPath(b)],
      `0:0:eof_action=pass:enable='between(t,${start},${end})'`, `fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setpts=PTS-STARTPTS+${start}/TB`);
  }
  const rise = plan.captions.animation === "none" ? 0 : Math.round(size.width * 0.04);
  const lift = (starts: number[], over: number) => starts.map(s => `between(t,${s.toFixed(3)},${(s + over).toFixed(3)})*(1-(t-${s.toFixed(3)})/${over})`).join("+");
  // In the edit stage one rendered sequence holds the scene's graphics, captions and brand mark.
  if (layers.scene) overlay(["-framerate", String(FPS), "-i", path.join(layers.scene, "%05d.png")], "0:0:eof_action=repeat", "format=rgba");
  else if (plan.brand) overlay(["-i", layers.images.get(key({ kind: "brand", text: plan.brand }))!], "0:0");
  const { states, starts } = !layers.scene && plan.captions.enabled ? captionStates(c, plan.captions.animation) : { states: [], starts: [] };
  if (states.length) {
    // All caption pictures form one track, so memory stays flat however many words there are.
    const rows: [string, number][] = [];
    let t = 0;
    for (const s of states) {
      if (s.start - t > 0.001) rows.push([layers.blank, s.start - t]);
      const from = Math.max(t, s.start), length = Math.min(seconds, s.end) - from;
      if (length > 0.001) { rows.push([layers.images.get(key(s.art))!, length]); t = from + length; }
    }
    rows.push([layers.blank, Math.max(0.05, seconds - t)]);
    const list = `${out}.captions.txt`;
    writeFileSync(list, `ffconcat version 1.0\n${rows.map(([file, d]) => `file '${file.replaceAll("'", "'\\''")}'\nduration ${d.toFixed(3)}`).join("\n")}\nfile '${layers.blank}'\n`);
    overlay(["-f", "concat", "-safe", "0", "-i", list], rise ? `x=0:y='${rise}*(${lift(starts, 0.16)})':eof_action=pass` : "0:0:eof_action=pass", `fps=${FPS},format=rgba`);
  }
  if (c.callout && !layers.scene) {
    const s = Number(at(c.callout.start));
    overlay(["-i", layers.images.get(key({ kind: "callout", text: c.callout.text }))!], `x=0:y='${rise}*(${lift([s], 0.2)})':enable='between(t,${s.toFixed(3)},${at(c.callout.end)})'`);
  }
  await ffmpeg([...inputs, "-filter_complex", graph, "-map", `[${label}]`, "-map", "[a]", "-frames:v", String(frames), "-t", seconds.toFixed(6),
    ...pre(), "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-f", "mov", out]);
}

/** The colour table of a plan, ready for the filters. */
export async function lutOf(plan: Pick<EditPlan, "lut" | "projectId">, media: EditMedia[]): Promise<string | undefined> {
  const m = plan.lut && media.find(x => x.id === plan.lut!.mediaId && x.projectId === plan.projectId && x.role === "lut");
  if (!m) return undefined;
  if (!existsSync(mediaPath(m)) || (await sha256(mediaPath(m))) !== m.sha256) throw new Error(`The colour table ${m.name} is missing or has changed.`);
  return lutFile(mediaPath(m), m.sha256, plan.lut!.strength, path.join(projectDir(plan.projectId), "cache"));
}

/** Everything that changes how a clip looks or sounds. A clip with the same key is not rendered again. */
export function clipKey(c: Clip, source: EditMedia, size: Size, fadeOut: number, plan: EditPlan, broll?: EditMedia, assets: EditMedia[] = [], overlays: Overlay[] = []) {
  const { id: _id, transition, volume: _volume, ...rest } = c; // the sound is mixed apart from the pictures
  const clip = plan.captions.enabled ? rest : { ...rest, captions: [] }; // words that are not drawn do not change the picture
  return createHash("sha1").update(JSON.stringify([7, plan.stage ?? "", plan.cta ?? "", assets.map(a => a.sha256), source.sha256, clip, transition.type === "fade" ? transition.duration : 0, fadeOut, size, plan.color ?? "none", plan.captions, plan.brand ?? "", broll?.sha256 ?? "", ...(plan.lut || plan.blur ? [{ lut: plan.lut, blur: plan.blur }] : []), ...(overlays.length ? [overlays.map(o => ({ ...o, element: { ...o.element, volume: undefined, fadeIn: undefined, fadeOut: undefined, duck: undefined } }))] : [])])).digest("hex");
}

const CACHE_BYTES = 2 * 1024 ** 3;
/** Oldest intermediates go first. They can always be rendered again. */
function prune(dir: string) {
  const files = readdirSync(dir).map(n => ({ file: path.join(dir, n), ...statSync(path.join(dir, n)) })).sort((a, b) => b.mtimeMs - a.mtimeMs);
  let total = 0;
  for (const f of files) if ((total += f.size) > CACHE_BYTES) rmSync(f.file, { force: true });
}

/** Joins the prepared clips. Video and audio are always shortened together, so they stay in step. One of the two can be
 *  left out: each clip's sound and picture are the same length, so joining them apart gives the same timing. */
export function joinFilter(clips: Clip[], only?: "video" | "audio"): string {
  const V = only !== "audio", A = only !== "video";
  const pads = (...p: (string | false)[]) => p.filter(Boolean).join("");
  const norm = clips.map((_, i) => [V && `[${i}:v]setpts=PTS-STARTPTS,fps=${FPS},setsar=1,settb=1/${FPS}[v${i}]`, A && `[${i}:a]asetpts=PTS-STARTPTS[a${i}]`].filter(Boolean).join(";"));
  let v = "v0", a = "a0", length = frameCount(clips[0]) / FPS;
  const steps: string[] = [];
  for (let i = 1; i < clips.length; i++) {
    const t = clips[i].transition, seconds = frameCount(clips[i]) / FPS;
    if (t.type === "crossfade") {
      if (V) steps.push(`[${v}][v${i}]xfade=transition=fade:duration=${t.duration}:offset=${(length - t.duration).toFixed(6)},settb=1/${FPS}[x${i}]`);
      if (A) steps.push(`[${a}][a${i}]acrossfade=d=${t.duration}[y${i}]`);
      length += seconds - t.duration;
    } else {
      steps.push(`${pads(V && `[${v}]`, A && `[${a}]`, V && `[v${i}]`, A && `[a${i}]`)}concat=n=2:v=${V ? 1 : 0}:a=${A ? 1 : 0}${pads(V && `[c${i}]`, A && `[y${i}]`)}`);
      if (V) steps.push(`[c${i}]fps=${FPS},setsar=1,settb=1/${FPS}[x${i}]`);
      length += seconds;
    }
    v = `x${i}`; a = `y${i}`;
  }
  return [...norm, ...steps, ...(V ? [`[${v}]fps=${FPS},format=yuv420p[vout]`] : []), ...(A ? [`[${a}]anull[aout]`] : [])].join(";");
}

export const LOUDNESS = -14;
/** Integrated loudness of a file's sound, or NaN when there is nothing to measure. */
export async function loudnessOf(file: string): Promise<number> {
  const { stderr } = await run(ffmpegPath(), ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "ebur128=framelog=quiet", "-f", "null", "-"], { timeout: config().render.timeoutSec * 1000, maxBuffer: 20 * 1024 * 1024 });
  return Number([...String(stderr).matchAll(/\bI:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1] ?? NaN);
}

/** One pass of loudnorm lands about 1 LU low on short speech, so its result is measured and the rest is made up with
 *  a plain gain under a peak limiter. */
async function levelled(voice: string[], clips: Clip[], work: string): Promise<string> {
  // loudnorm gives shifted times after a crossfade, and trimming by those would cut the end of the speech.
  const length = planDuration(clips).toFixed(6), first = path.join(work, "level0.wav");
  await ffmpeg([...voice, "-filter_complex", `[0:a]highpass=f=70,loudnorm=I=${LOUDNESS}:TP=-1.5:LRA=11,aresample=48000,asetpts=N/SR/TB,apad,atrim=duration=${length}[level]`, "-map", "[level]", "-c:a", "pcm_s24le", first]);
  let file = first, gain = 0, now = await loudnessOf(first);
  for (let i = 1; i <= 3 && Number.isFinite(now) && now > -40 && Math.abs(now - LOUDNESS) > 0.2; i++) {
    gain = Math.max(-6, Math.min(6, gain + LOUDNESS - now));
    file = path.join(work, `level${i}.wav`);
    await ffmpeg(["-i", first, "-af", `volume=${gain.toFixed(2)}dB,alimiter=limit=0.79:attack=5:release=60:level=disabled:latency=1`, "-c:a", "pcm_s24le", file]);
    now = await loudnessOf(file);
  }
  return file;
}

export type Profile = "preview" | "sharp" | "export"; // sharp: a preview in the size of the export, so its clips are there when that is made
/** Preview is small and quick; the export is full HD, or 4K when the footage and the frame both are. */
export function outputSize(plan: Pick<EditPlan, "aspect" | "sources">, media: EditMedia[], profile: Profile) {
  const base = SIZES[plan.aspect];
  if (profile === "preview") return base;
  const uhd = plan.aspect === "16:9" && media.filter(m => plan.sources.includes(m.id)).every(m => m.probe.width >= 3840);
  return { width: base.width * (uhd ? 4 : 2), height: base.height * (uhd ? 4 : 2) };
}

export async function renderPlan(plan: EditPlan, media: EditMedia[], jobId: string, profile: Profile, progress: (text: string) => Promise<unknown> = async () => {}) {
  validatePlan(planBody(plan), plan.projectId, media); // again: stored data is not trusted blindly
  const size = outputSize(plan, media, profile);
  const dir = projectDir(plan.projectId), work = path.join(dir, "work", jobId), published = path.join(dir, profile === "export" ? "exports" : "previews");
  try {
    for (const d of [work, published]) mkdirSync(d, { recursive: true });
    const sources = new Map(media.filter(m => plan.sources.includes(m.id)).map(m => [m.id, m]));
    const verify = async () => {
      for (const m of sources.values()) if (!existsSync(mediaPath(m)) || (await sha256(mediaPath(m))) !== m.sha256) throw new Error(`The original file ${m.name} is missing or has changed. Upload it again.`);
    };
    await verify();

    const cache = path.join(dir, "cache");
    mkdirSync(cache, { recursive: true });
    const assets = new Map(media.filter(m => (m.role === "broll" || m.role === "raw") && m.projectId === plan.projectId).map(m => [m.id, m]));
    const table = await lutOf(plan, media);
    const layers = plan.stage === "edit" ? overlaysFor(place(plan.clips), plan.elements) : [];
    const jobsFor = plan.clips.map((c, i) => {
      const following = plan.clips[i + 1]?.transition, fadeOut = following?.type === "fade" ? following.duration : 0;
      const broll = c.broll ? assets.get(c.broll.mediaId) : undefined;
      const known = (ids: (string | undefined)[]): EditMedia[] => ids.flatMap(x => { const a = assets.get(x ?? ""); return a ? [a] : []; });
      const overlays = layers[i] ?? [], used = known(drawn(c)?.assets ?? []), pictures = known(overlays.flatMap(o => [o.element.asset, ...(o.element.fields?.pictures ?? [])]));
      return { c, fadeOut, broll, used, overlays, pictures, file: path.join(cache, `${clipKey(c, sources.get(c.mediaId)!, size, fadeOut, plan, broll, [...used, ...pictures], overlays)}.mov`) };
    });
    const missing = jobsFor.filter(j => !existsSync(j.file));
    for (const j of missing) if (j.broll && (!existsSync(mediaPath(j.broll)) || (await sha256(mediaPath(j.broll))) !== j.broll.sha256)) throw new Error(`The B-roll file ${j.broll.name} is missing or has changed.`);

    const composed = plan.stage === "edit";
    const scenes = new Map<string, string>();
    if (composed && missing.length) {
      await progress(`Preparing ${missing.length} changed scene(s) of ${plan.clips.length}`);
      const segments: Segment[] = [];
      // A clip with nothing drawn on it needs no graphics pass.
      for (const [i, j] of missing.filter(j => plan.brand || j.overlays.length || (plan.captions.enabled && j.c.captions.length) || (j.c.scene && j.c.scene.template !== "talk") || (j.c.tail && plan.cta)).entries()) {
        for (const a of [...j.used, ...j.pictures]) if (!existsSync(mediaPath(a)) || (await sha256(mediaPath(a))) !== a.sha256) throw new Error(`The picture ${a.name} is missing or has changed.`);
        let still: string | undefined;
        if (j.c.scene?.template === "previous") {
          still = path.join(work, `still${i}.jpg`);
          await ffmpeg(["-ss", j.c.start.toFixed(3), ...INPUT_GUARD, "-i", mediaPath(sources.get(j.c.mediaId)!), "-frames:v", "1", "-vf", "scale=780:-2", still]);
        }
        const pictures: Record<string, Picture> = {};
        for (const o of j.overlays) {
          const e = o.element, a = assets.get(e.asset ?? "");
          for (const id of e.fields?.pictures ?? []) { const p = assets.get(id); if (p) pictures[p.id] = { src: mediaPath(p), width: p.probe.width, height: p.probe.height }; }
          if (!a) continue;
          const { width, height } = a.probe;
          if (e.kind === "image") { pictures[a.id] = { src: mediaPath(a), width, height }; continue; }
          // Just the part this clip shows, in the size it is seen, every frame on its own: quick to film and never off by one.
          const begin = (e.from ?? 0) + Math.max(0, -o.from), seconds = Math.min(frameCount(j.c) / FPS, o.to) - Math.max(0, o.from), file = path.join(work, `layer${i}-${e.id}.mp4`);
          if (seconds < 0.01) continue;
          const wide = Math.min(width, Math.ceil((e.width * size.width * Math.max(1, ...(e.moves ?? []).map(m => m.scale))) / windowOf(e, a.probe).w / 2) * 2);
          await ffmpeg(["-ss", begin.toFixed(3), "-t", (seconds + 0.2).toFixed(3), ...INPUT_GUARD, "-i", mediaPath(a), "-an", "-vf", `fps=${FPS}:start_time=0,scale=${wide}:-2,setsar=1,tpad=stop_mode=clone:stop_duration=0.5`, "-t", (seconds + 0.1).toFixed(3), ...pre(), "-preset", "ultrafast", "-crf", "14", "-g", "1", "-pix_fmt", "yuv420p", file]);
          pictures[e.id] = { src: file, width, height, video: true };
        }
        const out = path.join(work, `scene${i}`);
        scenes.set(j.file, out);
        segments.push({ clip: j.c, plan, assets: j.used.map(mediaPath), still, out, overlays: j.overlays, pictures });
      }
      await renderScenes(segments, size, work);
    }
    await progress("Drawing captions");
    const wanted = new Map<string, Art>();
    for (const { c } of composed ? [] : missing) {
      for (const s of plan.captions.enabled ? captionStates(c, plan.captions.animation).states : []) wanted.set(key(s.art), s.art);
      if (c.callout) wanted.set(key({ kind: "callout", text: c.callout.text }), { kind: "callout", text: c.callout.text });
      if (plan.brand) wanted.set(key({ kind: "brand", text: plan.brand }), { kind: "brand", text: plan.brand });
    }
    const lines = await renderCaptions([...wanted.values()], size, plan.captions, work);
    const images = new Map([...wanted.keys()].map((k, i) => [k, lines[i]]));
    const blank = path.join(work, "blank.png");
    await ffmpeg(["-f", "lavfi", "-i", `color=c=black@0.0:s=${size.width}x${size.height},format=rgba`, "-frames:v", "1", blank]);
    for (const [i, j] of jobsFor.entries()) {
      if (existsSync(j.file)) { utimesSync(j.file, new Date(), new Date()); continue; }
      await progress(`Cutting clip ${i + 1} of ${plan.clips.length}`);
      const partial = path.join(work, `clip${i}.mov`);
      await renderClip(j.c, sources.get(j.c.mediaId)!, size, j.fadeOut, plan, { images, blank, broll: j.broll, scene: scenes.get(j.file), lut: table }, work, partial);
      renameSync(partial, j.file);
    }
    const parts = jobsFor.map(j => j.file);
    await progress(profile === "export" ? "Joining and encoding the final video" : "Joining and encoding the preview");
    const tmp = path.join(work, "output.mp4");
    const voice = await soundtrack(plan.clips, id => { const m = sources.get(id)!; return { file: mediaPath(m), hasAudio: !!m.probe.hasAudio }; }, work, plan.audio.denoise);
    const level = plan.audio.normalize ? ["-i", await levelled(voice, plan.clips, work)] : voice;
    const music = plan.audio.music && media.find(m => m.id === plan.audio.music!.mediaId && m.projectId === plan.projectId);
    if (music && (!existsSync(mediaPath(music)) || (await sha256(mediaPath(music))) !== music.sha256)) throw new Error(`The sound ${music.name} is missing or has changed.`);
    const placed = place(plan.clips), laid: Laid[] = [];
    for (const e of composed ? plan.elements ?? [] : []) {
      const m = media.find(x => x.id === e.asset && x.projectId === plan.projectId), t = shows(placed, e);
      if (!heard(e) || !m?.probe.hasAudio || !t) continue;
      if (!existsSync(mediaPath(m)) || (await sha256(mediaPath(m))) !== m.sha256) throw new Error(`The sound ${m.name} is missing or has changed.`);
      laid.push({ file: mediaPath(m), guard: e.kind === "sound" ? AUDIO_GUARD : INPUT_GUARD, at: t.from, seconds: e.seconds, from: e.from ?? 0, volume: heard(e), fadeIn: e.fadeIn, fadeOut: e.fadeOut, duck: e.duck });
    }
    const sound = needsMix(plan) ? await mixed(level, plan, music ? mediaPath(music) : undefined, work, laid) : level;
    await ffmpeg([...parts.flatMap(p => ["-i", p]), ...sound, "-filter_complex", joinFilter(plan.clips, "video"), "-map", "[vout]", "-map", `${parts.length}:a`,
      ...pre(), "-preset", profile === "export" ? "medium" : "veryfast", "-crf", profile === "export" ? "18" : profile === "sharp" ? "22" : "27", "-g", String(FPS),
      "-c:a", "aac", "-b:a", profile === "export" ? "192k" : "128k", "-movflags", "+faststart", tmp]);

    await progress("Checking the output");
    const info = await inspect(tmp), expected = planDuration(plan.clips);
    const problems = [
      info.width !== size.width || info.height !== size.height ? `size ${info.width}x${info.height}` : "",
      info.videoCodec !== "h264" ? `video codec ${info.videoCodec}` : "", info.audioCodec !== "aac" ? `audio codec ${info.audioCodec}` : "",
      Math.abs(info.duration - expected) > 0.25 + plan.clips.length * 0.005 ? `duration ${info.duration}s instead of ${expected.toFixed(2)}s` : "",
    ].filter(Boolean);
    if (problems.length) throw new Error(`Output failed validation: ${problems.join(", ")}`);
    const quality = await checkOutput(tmp, info.duration);
    await verify(); // the originals are untouched
    const file = `${jobId}.mp4`;
    renameSync(tmp, path.join(published, file)); // published only when complete and checked
    prune(cache);
    return { file, info: { width: info.width!, height: info.height!, duration: info.duration, sizeBytes: info.sizeBytes, hasAudio: info.hasAudio, ...quality, reusedClips: plan.clips.length - missing.length } };
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // Windows keeps a file a moment after its program ended
  }
}

/** Fails on a file that will not decode; reports, without failing, what a person should check. */
async function checkOutput(file: string, duration: number) {
  const { stderr } = await run(ffmpegPath(), ["-hide_banner", "-nostats", "-i", file, "-vf", "blackdetect=d=0.5:pic_th=0.98", "-af", "ebur128=framelog=quiet", "-f", "null", "-"], { timeout: config().render.timeoutSec * 1000, maxBuffer: 20 * 1024 * 1024 });
  const loud = Number([...stderr.matchAll(/\bI:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1]);
  const black = [...stderr.matchAll(/black_duration:([\d.]+)/g)].reduce((n, m) => n + Number(m[1]), 0);
  if (black > duration * 0.9) throw new Error("Output failed validation: the picture is black");
  const warnings = [
    black > 0.5 ? `${black.toFixed(1)} s of black picture` : "",
    Number.isFinite(loud) && loud < -30 ? `Very quiet sound (${loud} LUFS)` : "",
  ].filter(Boolean);
  return { loudness: Number.isFinite(loud) ? loud : undefined, warnings };
}
