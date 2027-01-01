/** One clean picture of the speaker as a clip shows it, for the editor's canvas. Cut, cropped and zoomed by the renderer's
 *  own filters; the editor draws captions and graphics over it with the renderer's own markup. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import type { Principal } from "../auth.ts";
import { ffmpegPath, run } from "../render/probe.ts";
import { AppError, newId, repo } from "../store.ts";
import { INPUT_GUARD } from "./media.ts";
import { clipFilter, mediaPath, projectDir } from "./render.ts";
import { owned } from "./service.ts";
import { FPS, SIZES } from "./timeline.ts";
import type { Clip } from "./types.ts";
import { planAt } from "./versions.ts";

const between = (points: [number, number][], t: number) => {
  const i = points.findLastIndex(p => p[0] <= t), a = points[Math.max(0, i)], b = points[i + 1];
  return i < 0 || !b ? a[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
};
/** The camera of a clip, held still where it is at this moment. */
export function heldAt(c: Clip, source: number): Clip {
  const speed = c.speed ?? 1, t = (source - c.start) / speed, seconds = (c.end - c.start) / speed;
  const still: Clip = { ...c, start: source, end: source + 1 / FPS, captions: [], transition: { type: "cut", duration: 0 }, speed: undefined, tail: undefined, track: undefined, keyframes: undefined, ...(c.track?.length ? { cropX: between(c.track, t) } : {}) };
  if (c.keyframes?.length) {
    const k = c.keyframes, i = k.findLastIndex(p => p.at <= source), a = k[Math.max(0, i)], b = k[i + 1] ?? a, u = i < 0 || a === b ? 0 : (source - a.at) / (b.at - a.at), e = u * u * (3 - 2 * u);
    const mid = (key: "scale" | "x" | "y") => a[key] + (b[key] - a[key]) * e;
    still.keyframes = [{ at: source, scale: mid("scale"), x: mid("x"), y: mid("y") }];
  } else if (c.zoom === "slow") { still.zoom = "none"; still.keyframes = [{ at: source, scale: 1 + (0.06 * t) / seconds, x: 0.5, y: 0.5 }]; }
  return still;
}

let line: Promise<unknown> = Promise.resolve();
/** Path of the still. Pictures are made one at a time, and each is made once. */
export async function clipFrame(who: Principal, projectId: string, version: number, clipId: string, time: number): Promise<string> {
  const db = await repo.read();
  owned(db, who, projectId);
  const plan = planAt(db, projectId, version), c = plan.clips.find(x => x.id === clipId), media = db.editMedia.find(m => m.id === c?.mediaId && m.projectId === projectId);
  if (!c || !media || !Number.isFinite(time)) throw new AppError("Frame not found", 404);
  const source = Math.round(Math.max(c.start, Math.min(c.end - 2 / FPS, time)) * FPS) / FPS, size = SIZES[plan.aspect];
  const still = heldAt(c, source), { captions: _c, ...look } = still;
  const dir = path.join(projectDir(projectId), "cache"), file = path.join(dir, `still-${createHash("sha1").update(JSON.stringify([1, media.sha256, look, size, plan.color ?? "none"])).digest("hex")}.jpg`);
  if (existsSync(file)) return file;
  const make = line.then(async () => {
    if (existsSync(file)) return;
    mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.${newId()}.jpg`);
    await run(ffmpegPath(), ["-v", "error", "-y", "-threads", "2", "-ss", source.toFixed(3), ...INPUT_GUARD, "-i", mediaPath(media), "-filter_complex", clipFilter(still, size, 0, plan.color ?? "none").video + "[v]", "-map", "[v]", "-frames:v", "1", "-q:v", "3", tmp], { timeout: 60_000 });
    renameSync(tmp, file);
  });
  line = make.catch(() => {});
  await make;
  return file;
}
