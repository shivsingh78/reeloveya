import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "../env.ts";
import { runStoppable, signalHere, type RunOptions } from "../live/work.ts";

// An explicit existing path wins; otherwise the binaries shipped by npm packages.
const pick = (configured: string, bundled: string) => (configured && configured !== "ffmpeg" && configured !== "ffprobe" && existsSync(configured) ? configured : path.join(process.cwd(), bundled));
export const ffmpegPath = () => pick(config().render.ffmpeg, "node_modules/ffmpeg-static/ffmpeg");
export const ffprobePath = () => pick(config().render.ffprobe, "node_modules/ffprobe-static/bin/linux/x64/ffprobe");
const plain = promisify(execFile);
/** Inside a job the program can be stopped; elsewhere this is execFile. */
export const run = ((file: string, args: string[], options?: RunOptions) => {
  const signal = signalHere();
  return signal ? runStoppable(file, args, signal, options) : plain(file, args, options as object);
}) as unknown as typeof plain;
export const ffmpeg = (args: string[]) => run(ffmpegPath(), ["-v", "error", "-y", ...args], { timeout: 180_000 });

export async function inspect(file: string) {
  const { stdout } = await run(ffprobePath(), ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=duration,size", "-of", "json", file], { timeout: 60_000 });
  const data = JSON.parse(stdout);
  const video = data.streams?.find((s: any) => s.codec_type === "video");
  const audio = data.streams?.find((s: any) => s.codec_type === "audio");
  return {
    width: video?.width as number | undefined, height: video?.height as number | undefined, videoCodec: video?.codec_name as string | undefined,
    audioCodec: audio?.codec_name as string | undefined, hasVideo: !!video, hasAudio: !!audio,
    duration: Math.round(Number(data.format?.duration || 0) * 100) / 100, sizeBytes: Number(data.format?.size || 0),
  };
}
export async function probe(file: string) {
  const info = await inspect(file);
  if (!info.hasVideo) throw new Error("No video stream in file");
  return info;
}
