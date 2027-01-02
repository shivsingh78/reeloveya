/** One clean picture of the speaker as a clip shows it, for the editor's canvas. Cut, cropped and zoomed by the renderer's
 *  own filters; the editor draws captions and graphics over it with the renderer's own markup. */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Principal } from "../auth.ts";
import { config } from "../env.ts";
import { ffmpegPath, run } from "../render/probe.ts";
import { AppError, newId, repo } from "../store.ts";
import { AUDIO_GUARD, INPUT_GUARD } from "./media.ts";
import { cameraAt } from "./motion.ts";
import { clipFilter, lutOf, mediaPath, projectDir, shutter } from "./render.ts";
import { owned } from "./service.ts";
import { FPS, heldAt, SIZES, stripOf, WAVE } from "./timeline.ts";
import { planAt } from "./versions.ts";

let line: Promise<unknown> = Promise.resolve();
/** Path of the still. Pictures are made one at a time, and each is made once. */
export async function clipFrame(who: Principal, projectId: string, version: number, clipId: string, time: number): Promise<string> {
  const db = await repo.read();
  owned(db, who, projectId);
  const plan = planAt(db, projectId, version), c = plan.clips.find(x => x.id === clipId), media = db.editMedia.find(m => m.id === c?.mediaId && m.projectId === projectId);
  if (!c || !media || !Number.isFinite(time)) throw new AppError("Frame not found", 404);
  const source = Math.round(Math.max(c.start, Math.min(c.end - 2 / FPS, time)) * FPS) / FPS, size = SIZES[plan.aspect];
  const still = heldAt(c, source), { captions: _c, ...look } = still, keys = c.keyframes, blur = plan.blur && (keys || c.zoom === "slow") ? plan.blur : 0;
  // With a smear the camera is taken from half a shutter before this moment to half a shutter after it.
  if (blur) { const s = shutter(blur), step = (c.speed ?? 1) / FPS, at = (t: number) => ({ ...(keys ? cameraAt(keys, t) : heldAt(c, t).keyframes![0]), at: t }); still.keyframes = [at(source + s.from * step), at(source + s.to * step)]; }
  const dir = path.join(projectDir(projectId), "cache"), file = path.join(dir, `still-${createHash("sha1").update(JSON.stringify([1, media.sha256, look, size, plan.color ?? "none", ...(plan.lut || blur ? [plan.lut, blur, still.keyframes] : [])])).digest("hex")}.jpg`);
  if (existsSync(file)) return file;
  const table = await lutOf(plan, db.editMedia);
  const make = line.then(async () => {
    if (existsSync(file)) return;
    mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.${newId()}.jpg`);
    await run(ffmpegPath(), ["-v", "error", "-y", "-threads", "2", "-ss", source.toFixed(3), ...INPUT_GUARD, "-i", mediaPath(media), "-filter_complex", clipFilter(still, size, 0, plan.color ?? "none", { lut: table, blur: blur ? { amount: blur, still: true } : undefined }).video + "[v]", "-map", "[v]", "-frames:v", "1", "-q:v", "3", tmp], { timeout: 60_000 });
    renameSync(tmp, file);
  });
  line = make.catch(() => {});
  await make;
  return file;
}

const making = new Map<string, Promise<void>>();
/** A small copy of the footage that a browser can play and jump around in. Made once, on first use, in the background;
 *  undefined until it is ready. The original is only read, and nothing of the copy is ever rendered from. */
export async function playable(who: Principal, projectId: string, mediaId: string): Promise<string | undefined> {
  const db = await repo.read();
  owned(db, who, projectId);
  const m = db.editMedia.find(x => x.id === mediaId && x.projectId === projectId && (x.role === "raw" || (x.role === "broll" && x.probe.duration > 0)));
  if (!m) throw new AppError("File not found", 404);
  const dir = path.join(projectDir(projectId), "proxies"), file = path.join(dir, `${m.sha256}.mp4`);
  if (existsSync(file)) return file;
  const failed = broken.get(file);
  if (failed) { broken.delete(file); throw new AppError(failed, 500); }
  if (!making.has(file)) {
    mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.${newId()}.mp4`);
    // In line with the stills: this computer does one such thing at a time.
    const made = line.then(async () => {
      try {
        await run(ffmpegPath(), ["-v", "error", "-y", "-threads", String(Math.min(4, config().edit.threads)), ...INPUT_GUARD, "-i", mediaPath(m), "-map", "0:v:0", "-map", "0:a:0?", "-vf", `scale='if(gt(iw,ih),-2,min(iw,540))':'if(gt(iw,ih),min(ih,540),-2)',fps=${FPS}:start_time=0,format=yuv420p`,
          "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-g", "15", "-af", "aresample=48000:async=1:first_pts=0", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", tmp], { timeout: 900_000 });
        renameSync(tmp, file);
      } catch { rmSync(tmp, { force: true }); broken.set(file, "The footage could not be prepared for playing. Rendered previews still work."); }
      finally { making.delete(file); }
    });
    making.set(file, made);
    line = made;
  }
  return undefined;
}
const broken = new Map<string, string>();

/** One moment of a video layer, for the editor's canvas. */
export async function layerStill(who: Principal, projectId: string, mediaId: string, time: number): Promise<string> {
  const db = await repo.read();
  owned(db, who, projectId);
  const m = db.editMedia.find(x => x.id === mediaId && x.projectId === projectId && (x.role === "broll" || x.role === "raw"));
  if (!m?.probe.duration || !Number.isFinite(time)) throw new AppError("File not found", 404);
  const t = Math.round(Math.max(0, Math.min(m.probe.duration - 2 / FPS, time)) * FPS) / FPS, dir = path.join(projectDir(projectId), "cache"), file = path.join(dir, `still-${m.sha256.slice(0, 40)}-${t.toFixed(2)}.jpg`);
  if (existsSync(file)) return file;
  const make = line.then(async () => {
    if (existsSync(file)) return;
    mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.${newId()}.jpg`), copy = path.join(projectDir(projectId), "proxies", `${m.sha256}.mp4`);
    await run(ffmpegPath(), ["-v", "error", "-y", "-threads", "2", "-ss", t.toFixed(3), ...INPUT_GUARD, "-i", existsSync(copy) ? copy : mediaPath(m), "-an", "-frames:v", "1", "-vf", "scale='min(iw,960)':-2", "-q:v", "3", tmp], { timeout: 60_000 });
    renameSync(tmp, file);
  });
  line = make.catch(() => {});
  await make;
  return file;
}

/** What the timeline draws of a file: "strip", one picture with small stills at even distances, or "wave", how loud each
 *  moment is, one byte for each. Made once per file and only ever looked at; nothing is rendered from it. */
export async function glimpse(who: Principal, projectId: string, mediaId: string, kind: "strip" | "wave"): Promise<string> {
  const db = await repo.read();
  owned(db, who, projectId);
  const m = db.editMedia.find(x => x.id === mediaId && x.projectId === projectId);
  if (!m || (kind === "strip" ? m.role === "music" || !m.probe.duration : !m.probe.hasAudio)) throw new AppError("File not found", 404);
  const dir = path.join(projectDir(projectId), "proxies"), file = path.join(dir, `${m.sha256}.${kind === "strip" ? "jpg" : "wave"}`);
  if (existsSync(file)) return file;
  const make = line.then(async () => {
    if (existsSync(file)) return;
    mkdirSync(dir, { recursive: true });
    const id = newId(), tmp = path.join(dir, `.${id}.jpg`), raw = path.join(dir, `.${id}.pcm`), input = ["-v", "error", "-y", "-threads", "2"];
    try {
      if (kind === "strip") {
        const s = stripOf(m.probe), copy = path.join(dir, `${m.sha256}.mp4`), small = existsSync(copy);
        // Long or large recordings are read at their key frames only, which is many times faster.
        const quick = !small && m.probe.duration * m.probe.width * m.probe.height > 60 * 1920 * 1080 ? ["-skip_frame", "nokey"] : [];
        await run(ffmpegPath(), [...input, ...quick, ...INPUT_GUARD, "-i", small ? copy : mediaPath(m), "-an", "-frames:v", "1", "-vf", `fps=1/${s.every}:start_time=0,scale=${s.width}:${s.height},tpad=stop=${s.columns}:stop_mode=clone,tile=${s.columns}x${s.rows}`, "-q:v", "5", tmp], { timeout: 300_000 });
        renameSync(tmp, file);
      } else {
        await run(ffmpegPath(), [...input, ...(m.role === "music" ? AUDIO_GUARD : INPUT_GUARD), "-i", mediaPath(m), "-vn", "-map", "0:a:0", "-af", "aresample=8000:async=1:first_pts=0", "-ac", "1", "-f", "s16le", raw], { timeout: 300_000 });
        const step = 8000 / WAVE, out: number[] = [];
        let peak = 0, n = 0, odd: Buffer = Buffer.alloc(0);
        for await (const part of createReadStream(raw)) {
          const b = Buffer.concat([odd, part as Buffer]), whole = b.length - (b.length % 2);
          for (let i = 0; i < whole; i += 2) { peak = Math.max(peak, Math.abs(b.readInt16LE(i))); if (++n === step) { out.push(Math.round((Math.min(32767, peak) / 32767) * 255)); peak = n = 0; } }
          odd = b.subarray(whole);
        }
        if (n) out.push(Math.round((Math.min(32767, peak) / 32767) * 255));
        writeFileSync(tmp, Buffer.from(out));
        renameSync(tmp, file);
      }
    } finally { for (const f of [tmp, raw]) rmSync(f, { force: true }); }
  });
  line = make.catch(() => {});
  await make;
  return file;
}
