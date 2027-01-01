/** The voice of a whole timeline, taken sample by sample from the original recording. Cutting sound together with a
 *  filtered picture now and then lost a second of speech inside ffmpeg, so the two are cut apart and meet at the end. */
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ffmpegPath, run } from "../render/probe.ts";
import { INPUT_GUARD } from "./media.ts";
import { FPS, frameCount } from "./timeline.ts";
import type { Clip } from "./types.ts";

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

/** Writes the track as raw 48 kHz stereo and returns the ffmpeg input for it. */
export async function soundtrack(clips: Clip[], source: (mediaId: string) => { file: string; hasAudio: boolean }, work: string): Promise<string[]> {
  const { spans, seconds } = spansOf(clips), files = new Map<string, { fd: number; size: number }>();
  const ffmpeg = (args: string[]) => run(ffmpegPath(), ["-v", "error", "-y", ...args], { timeout: 600_000 });
  try {
    for (const id of new Set(spans.map(s => s.mediaId))) {
      const m = source(id);
      if (!m.hasAudio) continue;
      const pcm = path.join(work, `sound-${files.size}.raw`);
      // From the beginning and without the picture. A gap or late start in the recording stays where it is.
      await ffmpeg([...INPUT_GUARD, "-i", m.file, "-vn", "-map", "0:a:0", "-af", "aresample=48000:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo", ...RAW, pcm]);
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
