import { hyperframes } from "../programs.ts";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assetPath } from "../assets.ts";
import { config } from "../env.ts";
import { dataDir } from "../store.ts";
import { beats, totalDuration } from "../timing.ts";
import type { Database, Render } from "../types.ts";
import { synthesizeSegments } from "../voice/segments.ts";
import type { VoiceProvider } from "../voice/sarvam.ts";
import { compositionHtml, fontFiles, FONTS, type Media } from "./composition.ts";
import { ffmpeg, ffmpegPath, ffprobePath, inspect, probe, run } from "./probe.ts";

const FILL = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1";

/** Turns an approved snapshot into a checked MP4. Throws on any failure, never downgrades voice silently. */
export async function produce(render: Render, db: Database, options: { voice?: VoiceProvider } = {}): Promise<Partial<Render>> {
  const c = config();
  const content = render.content, settings = db.settings;
  const nm = path.join(process.cwd(), "node_modules");
  const work = path.join(dataDir(), "work", render.id);
  const preview = render.quality === "preview";
  try {
    for (const d of ["fonts", "media"]) mkdirSync(path.join(work, d), { recursive: true });
    mkdirSync(path.join(dataDir(), "renders"), { recursive: true });
    const font = FONTS[settings.font] ? settings.font : "noto";
    for (const f of fontFiles(font)) copyFileSync(path.join(nm, "@fontsource", FONTS[font].pkg, "files", f), path.join(work, "fonts", f));
    copyFileSync(path.join(nm, "gsap/dist/gsap.min.js"), path.join(work, "gsap.min.js"));

    // Voice: the user's recording, else the provider when enabled, else silent.
    let voice: NonNullable<Render["voice"]> = "none";
    let segments: { file: string; duration: number }[] | undefined;
    if (content.narrationFile) voice = "upload";
    else if (options.voice || c.sarvam.enabled) { segments = await synthesizeSegments(content, render.id, options.voice); voice = "sarvam"; }

    const list = beats(content, segments?.map(s => s.duration));
    const total = totalDuration(list);
    const media: Media = { total, visuals: [] };

    if (segments) media.audio = segments.map((s, i) => {
      copyFileSync(s.file, path.join(work, "media", `voice${i}.wav`));
      return { src: `media/voice${i}.wav`, start: list[i].start, duration: s.duration };
    });
    if (voice === "upload") {
      const source = path.join(dataDir(), "uploads", path.basename(content.narrationFile!));
      const name = `media/narration${path.extname(source)}`;
      copyFileSync(source, path.join(work, name));
      media.audio = [{ src: name, start: 0, duration: total }];
    }

    for (const [i, beat] of list.entries()) {
      if (!beat.assetId) continue;
      const asset = db.assets.find(a => a.id === beat.assetId && a.kind !== "audio");
      if (!asset) throw new Error("A selected scene asset no longer exists");
      const name = `media/bg${i}.${asset.kind === "video" ? "mp4" : "jpg"}`;
      // Normalise to 1080x1920; short clips loop, long ones are trimmed.
      if (asset.kind === "video") await ffmpeg(["-stream_loop", "-1", "-i", assetPath(asset.file), "-t", String(beat.duration), "-vf", `${FILL},fps=30`, "-an", "-c:v", "libx264", "-preset", "veryfast", "-g", "30", "-pix_fmt", "yuv420p", path.join(work, name)]);
      else await ffmpeg(["-i", assetPath(asset.file), "-vf", FILL, "-frames:v", "1", "-q:v", "3", path.join(work, name)]);
      media.visuals![i] = { kind: asset.kind as "image" | "video", src: name };
    }
    const logo = db.assets.find(a => a.id === settings.logoAssetId && a.kind === "image");
    if (logo) { media.logo = `media/logo${path.extname(logo.file)}`; copyFileSync(assetPath(logo.file), path.join(work, media.logo)); }

    writeFileSync(path.join(work, "index.html"), compositionHtml(content, settings, list, media));
    const file = `${render.id}.mp4`;
    const out = path.join(dataDir(), "renders", file);
    const raw = preview ? path.join(work, "raw.mp4") : out;
    await run(...hyperframes(["render", work, "-o", raw, "--fps", preview ? "15" : "30", "--quality", preview ? "draft" : "high", "--workers", "4"]), {
      timeout: c.render.timeoutSec * 1000, maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, HYPERFRAMES_FFMPEG_PATH: ffmpegPath(), HYPERFRAMES_FFPROBE_PATH: ffprobePath(), DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1" },
    });
    if (preview) await ffmpeg(["-i", raw, "-vf", "scale=540:960", "-c:v", "libx264", "-crf", "26", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out]);

    const info = await probe(out);
    validateOutput(info, { width: preview ? 540 : 1080, height: preview ? 960 : 1920, duration: total, audio: voice !== "none" });
    await ffmpeg(["-ss", "1.2", "-i", out, "-frames:v", "1", "-vf", "scale=540:960", out.replace(/mp4$/, "jpg")]);
    return {
      file, voice, width: info.width, height: info.height, duration: info.duration, sizeBytes: info.sizeBytes, hasAudio: info.hasAudio,
      captionSync: segments ? "segment audio" : "estimated",
      note: total > content.duration + 0.05 ? `Narration needed ${total}s, longer than the chosen ${content.duration}s.` : undefined,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function validateOutput(info: Awaited<ReturnType<typeof inspect>>, want: { width: number; height: number; duration: number; audio: boolean }) {
  const problems = [
    info.width !== want.width || info.height !== want.height ? `size ${info.width}x${info.height}` : "",
    info.videoCodec !== "h264" ? `video codec ${info.videoCodec}` : "",
    Math.abs(info.duration - want.duration) > 0.35 ? `duration ${info.duration}s instead of ${want.duration}s` : "",
    info.hasAudio !== want.audio ? (want.audio ? "audio is missing" : "unexpected audio") : "",
    want.audio && info.audioCodec !== "aac" ? `audio codec ${info.audioCodec}` : "",
  ].filter(Boolean);
  if (problems.length) throw new Error(`Output failed validation: ${problems.join(", ")}`);
}
