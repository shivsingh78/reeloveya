/** The voice of a whole timeline, taken sample by sample from the original recording. Cutting sound together with a
 *  filtered picture now and then lost a second of speech inside ffmpeg, so the two are cut apart and meet at the end. */
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync, renameSync } from "node:fs";
import path from "node:path";
import { ffmpegPath, run } from "../render/probe.ts";
import { AUDIO_GUARD, INPUT_GUARD } from "./media.ts";
import { FPS, frameCount, heard, place } from "./timeline.ts";
import type { Clip, PlanBody } from "./types.ts";

export const RATE = 48_000;
const BYTES = 4; // two channels of 16 bits
/** Half of the overlap at a cut: long enough to hide the step, too short to hear a second word. */
const SOFT = 0.012;
/** How far voice and picture may part before a run of touching clips starts afresh. Well under what anyone notices. */
const DRIFT = 0.045;

interface Fade { from: number; to: number }
/** One uninterrupted stretch of a recording. Times are seconds of output, except `source`. */
export interface Span { mediaId: string; source: number; at: number; length: number; speed: number; fadeIn: Fade; fadeOut: Fade }

/** Where every stretch goes. Clips that only divide a recording, without leaving anything out, stay one stretch. */
export function spansOf(clips: Clip[]): { spans: Span[]; seconds: number } {
  const spans: Span[] = [];
  let at = 0;
  clips.forEach((c, i) => {
    const t = c.transition, before = clips[i - 1], last = spans.at(-1), speed = c.speed ?? 1, frames = frameCount(c) / FPS;
    if (i && t.type === "crossfade") at -= t.duration;
    const length = c.tail ? Math.min(frames, (c.end - c.start) / speed) : frames;
    const goesOn = last && before && t.type === "cut" && speed === 1 && last.speed === 1 && !before.tail && last.mediaId === c.mediaId && Math.abs(before.end - c.start) < 0.002
      && Math.abs(last.source + (at - last.at) - c.start) < DRIFT;
    if (goesOn) { last.length = at + length - last.at; last.fadeOut = { from: at + length - SOFT, to: at + length }; }
    else {
      const d = t.type === "crossfade" ? t.duration : t.type === "fade" ? 0.05 : SOFT;
      if (last) last.fadeOut = t.type === "crossfade" ? { from: at, to: at + d } : t.type === "fade" ? { from: at - d, to: at } : { from: at - d, to: at + (before.tail ? 0 : d) };
      if (last && before.tail) last.fadeOut = { from: last.at + last.length - SOFT, to: last.at + last.length };
      const soft = i && t.type === "cut";
      spans.push({ mediaId: c.mediaId, source: c.start, at, length, speed, fadeIn: { from: soft ? at - d : at, to: i ? at + d : at + 0.005 }, fadeOut: { from: at + length - SOFT, to: at + length } });
    }
    at += frames;
  });
  return { spans, seconds: at };
}

/** Lays the stretches on one track. `read` gives samples of a recording, silence outside it. */
export function mix(spans: Span[], seconds: number, read: (s: Span, from: number, count: number) => Int16Array): Int16Array {
  const total = Math.round(seconds * RATE), out = new Int16Array(total * 2), n = (t: number) => Math.round(t * RATE);
  for (const s of spans) {
    const from = Math.max(0, n(s.fadeIn.from)), to = Math.min(total, Math.max(n(s.at + s.length), n(s.fadeOut.to)));
    const samples = read(s, from - n(s.at), to - from), a = n(s.fadeIn.from), b = n(s.fadeIn.to), c = n(s.fadeOut.from), d = n(s.fadeOut.to);
    for (let i = from; i < to; i++) {
      // Equal power, so the level does not dip in the middle of a cut.
      const gain = (i < b ? Math.sin(((i - a + 0.5) / (b - a)) * Math.PI / 2) : 1) * (i >= d ? 0 : i >= c ? Math.cos(((i - c + 0.5) / (d - c)) * Math.PI / 2) : 1);
      for (const side of [0, 1]) { const k = i * 2 + side; out[k] = Math.max(-32768, Math.min(32767, out[k] + Math.round((samples[(i - from) * 2 + side] ?? 0) * gain))); }
    }
  }
  return out;
}

const RAW = ["-f", "s16le", "-ar", String(RATE), "-ac", "2"];
const as16 = (b: Buffer) => new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length - (b.length % BYTES))));

/** How loud a recording is where nobody speaks: the quietest twentieth of its moments, in dB below full scale.
 *  Undefined when there is nothing there to take away. */
export function floorOf(pcm: Int16Array): number | undefined {
  const step = (RATE / 20) * 2, levels: number[] = [];
  for (let i = 0; i + step <= pcm.length; i += step) { let e = 0; for (let k = i; k < i + step; k++) e += pcm[k] * pcm[k]; levels.push(10 * Math.log10(e / step + 1e-9) - 90.3); }
  const some = levels.filter(l => l > -80).sort((x, y) => x - y); // digital silence says nothing about the noise
  return some.length ? some[Math.floor(some.length / 20)] : undefined;
}
/** Takes steady noise such as a fan or hiss away. Its level is measured in the recording; the filter's own guess is far
 *  too careful. The filter answers 1200 samples (25 ms) late, which is put right here. */
export const quieter = (how: "light" | "strong", floor: number) => `highpass=f=70,apad=pad_len=1200,afftdn=nr=${how === "light" ? 12 : 24}:nf=${Math.round(Math.max(-75, Math.min(-25, floor + 9)))},atrim=start_sample=1200,asetpts=N/SR/TB`;
/** The first five minutes of a raw file: enough to know its noise, and bounded in memory. */
const head = (file: string) => { const fd = openSync(file, "r"), b = Buffer.alloc(Math.min(statSync(file).size, 300 * RATE * BYTES)); try { readSync(fd, b, 0, b.length, 0); } finally { closeSync(fd); } return b; };
/** Writes the track as raw 48 kHz stereo and returns the ffmpeg input for it. */
export async function soundtrack(clips: Clip[], source: (mediaId: string) => { file: string; hasAudio: boolean }, work: string, denoise?: "light" | "strong"): Promise<string[]> {
  const { spans, seconds } = spansOf(clips), files = new Map<string, { fd: number; size: number }>();
  const ffmpeg = (args: string[]) => run(ffmpegPath(), ["-v", "error", "-y", ...args], { timeout: 600_000 });
  try {
    for (const id of new Set(spans.map(s => s.mediaId))) {
      const m = source(id);
      if (!m.hasAudio) continue;
      const pcm = path.join(work, `sound-${files.size}.raw`);
      // From the beginning and without the picture. A gap or late start in the recording stays where it is.
      await ffmpeg([...INPUT_GUARD, "-i", m.file, "-vn", "-map", "0:a:0", "-af", "aresample=48000:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo", ...RAW, pcm]);
      const floor = denoise && floorOf(as16(head(pcm)));
      if (floor) { await ffmpeg([...RAW, "-i", pcm, "-af", quieter(denoise, floor), ...RAW, `${pcm}.quiet`]); renameSync(`${pcm}.quiet`, pcm); }
      files.set(id, { fd: openSync(pcm, "r"), size: statSync(pcm).size });
    }
    const cut = (id: string, first: number, count: number) => {
      const f = files.get(id), out = Buffer.alloc(Math.max(0, count) * BYTES);
      if (!f) return out;
      const skip = Math.max(0, -first), left = Math.min(count - skip, f.size / BYTES - first - skip);
      if (left > 0) readSync(f.fd, out, skip * BYTES, Math.floor(left) * BYTES, (first + skip) * BYTES);
      return out;
    };
    // Changed speed keeps its pitch, which needs ffmpeg. A little more on both sides leaves room for the overlap.
    const fast = new Map<Span, Int16Array>(), room = 0.1;
    for (const [i, s] of spans.entries()) if (s.speed !== 1) {
      const a = path.join(work, `speed-${i}.raw`), b = path.join(work, `speed-${i}-out.raw`);
      writeFileSync(a, cut(s.mediaId, Math.round((s.source - room * s.speed) * RATE), Math.round((s.length + 2 * room) * s.speed * RATE)));
      await ffmpeg([...RAW, "-i", a, "-af", `atempo=${s.speed}`, ...RAW, b]);
      fast.set(s, as16(readFileSync(b)));
    }
    const track = mix(spans, seconds, (s, from, count) => {
      const f = fast.get(s);
      if (f) { const k = Math.max(0, from + Math.round(room * RATE)); return f.subarray(k * 2, (k + count) * 2); }
      return as16(cut(s.mediaId, Math.round(s.source * RATE) + from, count));
    });
    const out = path.join(work, "voice.raw");
    writeFileSync(out, new Uint8Array(track.buffer, track.byteOffset, track.byteLength));
    return [...RAW, "-i", out];
  } finally { for (const f of files.values()) closeSync(f.fd); }
}

/** Steps in which the level of voice and background sound is compared. */
const STEP = RATE / 100;
const db = (n: number) => 10 ** (n / 20);

const rms = (x: Float32Array) => Float32Array.from({ length: Math.ceil(x.length / 2 / STEP) }, (_, i) => { let e = 0, n = 0; for (let k = i * STEP * 2; k < Math.min(x.length, (i + 1) * STEP * 2); k++, n++) e += x[k] * x[k]; return Math.sqrt(e / Math.max(1, n)); });
const mean = (list: number[]) => Math.sqrt(list.reduce((n, v) => n + v * v, 0) / Math.max(1, list.length));
/** What counts as speech in a voice track, and how loud that speech is. */
export function listen(voice: Float32Array): { least: number; level: number } {
  const v = rms(voice), loud = Float32Array.from(v).sort()[Math.floor(v.length * 0.95)] ?? 0, least = Math.max(db(-50), loud * db(-22)), spoken = Array.from(v).filter(x => x > least);
  return { least, level: spoken.length > 20 ? mean(spoken) : db(-16) };
}

/** How loud the background sound may be at each step: as asked between sentences, and at least `under` dB below the
 *  voice from just before it speaks. Measured from the sound itself, so it also holds where the transcript is wrong. */
export function duck(voice: Float32Array, music: Float32Array, volume: number, under: number | undefined, whole = listen(voice)): { gain: Float32Array; speech: Uint8Array; level: number } {
  const steps = Math.ceil(voice.length / 2 / STEP);
  const v = rms(voice), m = rms(music), { least, level } = whole, speaks = (i: number) => v[i] > least;
  const speech = new Uint8Array(steps);
  for (let i = 0, last = -1000; i < steps; i++) { if (speaks(i)) { if (i - last < 50) speech.fill(1, last, i); last = i; speech[i] = 1; } }
  const own = mean(Array.from(m).filter(x => x > db(-60))) || 1, asked = (level / own) * volume, gain = new Float32Array(steps).fill(asked);
  if (under === undefined) return { gain, speech, level };
  for (let i = 0; i < steps; i++) if (speech[i]) {
    let peak = 0;
    for (let k = Math.max(0, i - 20); k <= Math.min(steps - 1, i + 20); k++) peak = Math.max(peak, m[k]);
    if (peak) gain[i] = Math.min(asked, (level * db(-under)) / peak);
  }
  // Down within about a sixth of a second before the first word, back up over more than half a second.
  for (let i = steps - 2; i >= 0; i--) gain[i] = Math.min(gain[i], gain[i + 1] * db(1.2));
  for (let i = 1; i < steps; i++) gain[i] = Math.min(gain[i], gain[i - 1] * db(0.3));
  return { gain, speech, level };
}

export const needsMix = (p: Pick<PlanBody, "audio" | "clips" | "elements">) => !!(p.audio.music || p.elements?.some(e => heard(e) > 0) || p.audio.fadeIn || p.audio.fadeOut || (p.audio.volume ?? 1) !== 1 || p.clips.some(c => (c.volume ?? 1) !== 1));

/** A sound placed in time: from when, for how long, and from where in its file. */
export interface Laid { file: string; guard: string[]; at: number; seconds: number; from: number; volume: number; fadeIn?: number; fadeOut?: number; duck?: number }

/** Volumes, fades, background sound and placed sounds, added to the finished voice. Returns the ffmpeg input for the result. */
export async function mixed(voice: string[], plan: Pick<PlanBody, "audio" | "clips">, music: string | undefined, work: string, layers: Laid[] = []): Promise<string[]> {
  const ffmpeg = (args: string[]) => run(ffmpegPath(), ["-v", "error", "-y", ...args], { timeout: 600_000 });
  const floats = ["-f", "f32le", "-ar", String(RATE), "-ac", "2"], load = (f: string) => { const b = readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 8))); };
  const a = path.join(work, "mix-voice.raw"), m = path.join(work, "mix-music.raw"), o = path.join(work, "mix.raw");
  await ffmpeg([...voice, ...floats, a]);
  const out = load(a), total = out.length / 2, { audio } = plan, ramp = 0.012 * RATE;
  const turns = place(plan.clips).map(p => ({ at: Math.round(p.from * RATE), volume: (p.c.volume ?? 1) * (audio.volume ?? 1) }));
  for (let i = 0, n = 0, now = turns[0].volume; i < total; i++) {
    while (n + 1 < turns.length && i >= turns[n + 1].at) n++;
    now += Math.max(-1 / ramp, Math.min(1 / ramp, turns[n].volume - now));
    out[i * 2] *= now; out[i * 2 + 1] *= now;
  }
  // Everything is measured against the voice alone, so one sound never makes another one quieter.
  const whole = layers.length ? listen(out) : undefined, extra: { first: number; data: Float32Array }[] = [];
  for (const [i, l] of layers.entries()) {
    const first = Math.round(l.at * RATE), count = Math.min(total - first, Math.round(l.seconds * RATE)), file = path.join(work, `mix-layer${i}.raw`);
    if (count <= 0) continue;
    // Decoded from the beginning, so it starts at exactly the sample asked for.
    await ffmpeg([...l.guard, "-t", (l.from + l.seconds + 0.5).toFixed(3), "-i", l.file, "-vn", "-map", "0:a:0", "-af", `aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,atrim=start=${l.from.toFixed(6)}:duration=${l.seconds.toFixed(6)},asetpts=PTS-STARTPTS`, ...floats, file]);
    const data = new Float32Array(count * 2); data.set(load(file).subarray(0, count * 2));
    const { gain } = duck(out.subarray(first * 2, (first + count) * 2), data, l.volume, l.duck, whole), soft = 0.005 * RATE, into = Math.max(soft, (l.fadeIn ?? 0) * RATE), outof = Math.max(soft, (l.fadeOut ?? 0) * RATE);
    for (let k = 0; k < count; k++) { const s = k / STEP, j = Math.floor(s), g = (gain[j] + ((gain[j + 1] ?? gain[j]) - gain[j]) * (s - j)) * Math.min(1, k / into, (count - k) / outof); data[k * 2] *= g; data[k * 2 + 1] *= g; }
    extra.push({ first, data });
  }
  if (audio.music && music) {
    const k = audio.music, first = Math.round((k.from ?? 0) * RATE);
    await ffmpeg([...AUDIO_GUARD, "-t", ((k.from ?? 0) + total / RATE + 1).toFixed(3), "-i", music, "-vn", "-map", "0:a:0", ...floats, m]);
    const source = load(m), length = source.length / 2, laid = new Float32Array(out.length);
    // A short sound is repeated from its beginning.
    for (let i = 0; i < total && length; i++) { const at = (i + first < length ? i + first : (i + first) % length) * 2; laid[i * 2] = source[at]; laid[i * 2 + 1] = source[at + 1]; }
    const { gain } = duck(out, laid, k.volume, k.under), into = (k.fadeIn ?? 0) * RATE, outof = (k.fadeOut ?? 0) * RATE;
    for (let i = 0; i < total; i++) {
      const s = i / STEP, j = Math.floor(s), g = gain[j] + ((gain[j + 1] ?? gain[j]) - gain[j]) * (s - j);
      const fade = Math.min(1, into ? i / into : 1, outof ? (total - i) / outof : 1);
      out[i * 2] += laid[i * 2] * g * fade; out[i * 2 + 1] += laid[i * 2 + 1] * g * fade;
    }
  }
  for (const { first, data } of extra) for (let i = 0; i < data.length; i++) out[first * 2 + i] += data[i];
  const into = (audio.fadeIn ?? 0) * RATE, outof = (audio.fadeOut ?? 0) * RATE;
  let peak = 0;
  for (let i = 0; i < total; i++) { const f = Math.min(1, into ? i / into : 1, outof ? (total - i) / outof : 1); for (const k of [i * 2, i * 2 + 1]) { out[k] *= f; peak = Math.max(peak, Math.abs(out[k])); } }
  writeFileSync(o, new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
  return [...floats, ...(peak > 0.79 ? ["-i", await limited(o, floats, work, ffmpeg)] : ["-i", o])];
}
async function limited(file: string, format: string[], work: string, ffmpeg: (a: string[]) => Promise<unknown>) {
  const to = path.join(work, "mix-limited.raw");
  await ffmpeg([...format, "-i", file, "-af", "alimiter=limit=0.79:attack=5:release=60:level=disabled:latency=1", ...format, to]);
  return to;
}
