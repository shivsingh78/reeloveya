/** Read-only inspection of untrusted video files with FFmpeg/FFprobe. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { ffmpegPath, ffprobePath, run } from "../render/probe.ts";
import { AppError } from "../store.ts";
import type { MediaProbe } from "./types.ts";

// Only local files in these containers: a playlist dressed up as a video cannot make FFmpeg open anything else.
export const INPUT_GUARD = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"];
export const IMAGE_GUARD = ["-protocol_whitelist", "file", "-format_whitelist", "png_pipe,jpeg_pipe,image2"];
export const AUDIO_GUARD = ["-protocol_whitelist", "file", "-format_whitelist", "mp3,wav,mov,mp4,m4a,aac,ogg,flac"];
const round = (n: number) => Math.round(n * 1000) / 1000;

export async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function probeMedia(file: string): Promise<MediaProbe> {
  let data: any;
  try {
    const { stdout } = await run(ffprobePath(), ["-v", "error", ...INPUT_GUARD, "-show_streams", "-show_format", "-of", "json", path.resolve(file)], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
    data = JSON.parse(stdout);
  } catch { throw new AppError("That file is not a readable MP4, MOV or WebM video"); }
  const video = data.streams?.find((s: any) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = data.streams?.find((s: any) => s.codec_type === "audio");
  const duration = Number(data.format?.duration ?? video?.duration);
  if (!video?.width || !video.height || !(duration > 0.2)) throw new AppError("That file has no readable video stream");
  if (video.width > 4096 || video.height > 4096) throw new AppError("Video must be 4096 pixels or smaller on each side");
  // Phone footage is often stored sideways with a rotation flag; report the displayed size.
  const rotation = Math.abs(Number(video.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? 0));
  const turned = rotation === 90 || rotation === 270;
  const [a, b] = String(video.avg_frame_rate ?? "0/1").split("/").map(Number);
  return {
    duration: round(duration), width: turned ? video.height : video.width, height: turned ? video.width : video.height,
    fps: b ? Math.round((a / b) * 100) / 100 : 0, videoCodec: video.codec_name, audioCodec: audio?.codec_name, hasAudio: !!audio,
    container: String(data.format?.format_name ?? ""),
  };
}

/** Runs a detection filter and returns FFmpeg's log, where these filters report. */
async function detect(file: string, args: string[]) {
  const { stderr } = await run(ffmpegPath(), ["-hide_banner", "-nostats", "-threads", String(config().edit.threads), ...INPUT_GUARD, "-i", path.resolve(file), ...args, "-f", "null", "-"], { timeout: 600_000, maxBuffer: 20 * 1024 * 1024 });
  return stderr;
}

export async function detectScenes(file: string): Promise<number[]> {
  const log = await detect(file, ["-an", "-vf", "scale=320:-2,scdet=threshold=10"]);
  return [...log.matchAll(/lavfi\.scd\.time:\s*([\d.]+)/g)].map(m => round(Number(m[1]))).filter((t, i, all) => t > 0.2 && (i === 0 || t - all[i - 1] > 0.3));
}

/** Silence is judged against the recording's own level, so a quiet voice is not mistaken for silence. */
export async function silenceThreshold(file: string): Promise<number> {
  const log = await detect(file, ["-vn", "-af", "volumedetect"]);
  const mean = Number(/mean_volume:\s*(-?[\d.]+)/.exec(log)?.[1] ?? -25);
  return Math.round(Math.min(-30, Math.max(-55, mean - 10)));
}

export async function detectSilences(file: string, duration: number, noise = -35, minimum = 0.6): Promise<[number, number][]> {
  const log = await detect(file, ["-vn", "-af", `silencedetect=noise=${noise}dB:d=${minimum}`]);
  const starts = [...log.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map(m => Math.max(0, Number(m[1])));
  const ends = [...log.matchAll(/silence_end:\s*([\d.]+)/g)].map(m => Number(m[1]));
  return starts.map((s, i) => [round(s), round(Math.min(ends[i] ?? duration, duration))]);
}

export async function detectFades(file: string): Promise<number> {
  const log = await detect(file, ["-an", "-vf", "scale=160:-2,blackdetect=d=0.05:pic_th=0.97"]);
  return [...log.matchAll(/black_start:/g)].length;
}

export async function extractFrame(file: string, t: number, out: string) {
  await run(ffmpegPath(), ["-v", "error", "-y", "-ss", String(t), ...INPUT_GUARD, "-i", path.resolve(file), "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "4", out], { timeout: 60_000 });
}

/** Brightness and blur about twice a second, for choosing between takes. */
export async function detectQuality(file: string): Promise<{ t: number; luma: number; blur: number }[]> {
  const log = await detect(file, ["-an", "-vf", "fps=2,scale=320:-2,format=yuv420p,blurdetect,signalstats,metadata=print"]);
  const out: { t: number; luma: number; blur: number }[] = [];
  for (const line of log.split("\n")) {
    const t = /pts_time:([\d.]+)/.exec(line);
    if (t) out.push({ t: round(Number(t[1])), luma: 0, blur: 0 });
    const v = /lavfi\.(signalstats\.YAVG|blur)=([\d.]+)/.exec(line);
    if (v && out.length) out.at(-1)![v[1] === "blur" ? "blur" : "luma"] = round(Number(v[2]));
  }
  return out;
}

/** Background sound. A cover picture inside the file is ignored. */
export async function probeSound(file: string): Promise<MediaProbe> {
  let data: any;
  try { data = JSON.parse((await run(ffprobePath(), ["-v", "error", ...AUDIO_GUARD, "-show_streams", "-show_format", "-of", "json", path.resolve(file)], { timeout: 30_000, maxBuffer: 1024 * 1024 })).stdout); } catch {}
  const audio = data?.streams?.find((s: any) => s.codec_type === "audio"), duration = Number(data?.format?.duration ?? audio?.duration);
  if (!audio || !(duration > 0.5)) throw new AppError("That file is not a readable MP3, M4A, WAV, OGG or FLAC sound");
  return { duration: round(duration), width: 0, height: 0, fps: 0, videoCodec: "", audioCodec: audio.codec_name, hasAudio: true, container: String(data.format?.format_name ?? "") };
}

/** A still picture used as B-roll. Its duration is 0. */
export async function probeImage(file: string): Promise<MediaProbe> {
  let video: any;
  try {
    const { stdout } = await run(ffprobePath(), ["-v", "error", ...IMAGE_GUARD, "-show_streams", "-of", "json", path.resolve(file)], { timeout: 30_000, maxBuffer: 1024 * 1024 });
    video = JSON.parse(stdout).streams?.[0];
  } catch {}
  if (!video?.width || !video.height || !["png", "mjpeg"].includes(video.codec_name)) throw new AppError("That file is not a readable PNG or JPEG image");
  if (video.width > 6000 || video.height > 6000) throw new AppError("Images must be 6000 pixels or smaller on each side");
  return { duration: 0, width: video.width, height: video.height, fps: 0, videoCodec: video.codec_name, hasAudio: false, container: "image" };
}
