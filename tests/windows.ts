/** Runs the editing engine on Windows itself, with Windows' own Node, FFmpeg and Chrome and no WSL in between:
 *    node.exe tests/windows.ts          (FFMPEG_PATH and REELOVEYA_DATA_DIR must be set)
 *  Generated footage and a made-up key only. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
if (process.platform !== "win32") throw new Error("This check is for Windows");
process.env.DATABASE_URL = "";
const dir = process.env.REELOVEYA_DATA_DIR!;
const { ffmpegPath, ffprobePath, inspect, run } = await import("../lib/render/probe.ts");
const { asJob, stopWork } = await import("../lib/live/work.ts");
const { renderPlan, mediaPath } = await import("../lib/edit/render.ts");
const { review } = await import("../lib/edit/critic.ts");
const { sha256 } = await import("../lib/edit/media.ts");
const { openAllowed } = await import("../lib/mcp/access.ts");
const { dropKey, readKey, saveKey } = await import("../lib/ai/vault.ts");
let bad = 0;
const check = async (name: string, fn: () => unknown) => {
  const t = Date.now();
  try { await fn(); console.log(`PASS  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e: any) { bad++; console.log(`FAIL  ${name}\n${String(e?.stderr || e?.stack || e).slice(-1500)}`); }
};
const programs = (name: string) => execFileSync("tasklist.exe", ["/FI", `IMAGENAME eq ${name}`, "/FO", "CSV", "/NH"], { encoding: "utf8" }).split("\n").filter(l => l.startsWith(`"${name}"`)).length;

const media: any = { id: "m1", projectId: "p1", role: "raw", name: "talk.mp4", file: "m1.mp4", createdAt: "", sizeBytes: 1 };
await check("FFmpeg and FFprobe start, and footage is measured", async () => {
  mkdirSync(path.dirname(mediaPath(media)), { recursive: true });
  await run(ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=540x960:r=30:d=8", "-f", "lavfi", "-i", "aevalsrc='0.35*sin(2*PI*220*t)*max(0.03,abs(sin(2*PI*1.7*t)*sin(2*PI*0.61*t+0.4)))':s=48000:d=8", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", mediaPath(media)]);
  const i = await inspect(mediaPath(media));
  assert.deepEqual([i.width, i.height, i.hasAudio], [540, 960, true], ffprobePath());
  Object.assign(media, { sha256: await sha256(mediaPath(media)), probe: { duration: i.duration, width: 540, height: 960, fps: 30, videoCodec: "h264", audioCodec: "aac", hasAudio: true, container: "mp4" } });
});

const words = "Water your plants every morning सुबह पानी देना".split(" ").map((word, i) => ({ word, start: 0.3 + i * 0.8, end: 0.9 + i * 0.8 }));
const cue = (w: typeof words) => ({ start: w[0].start, end: w.at(-1)!.end, text: w.map(x => x.word).join(" "), words: w });
const clip = (id: string, start: number, end: number, more: object = {}) => ({ id, mediaId: "m1", start, end, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [cue(words.filter(w => w.start >= start && w.end <= end))], ...more });
const plan: any = {
  id: "x", projectId: "p1", version: 1, createdAt: "", planner: { source: "manual" }, aspect: "9:16", sources: ["m1"],
  clips: [clip("c1", 0, 3.5, { scene: { template: "hook", layout: "full", title: "Water first", reason: "" } }), clip("c2", 4.2, 7.8)],
  captions: { enabled: true, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, stage: "edit", removed: [], limitations: [], provenance: { references: [], analyses: [] },
};
await check("a video with captions and a graphic is rendered and passes its review", async () => {
  const made = await renderPlan(plan, [media], "job1", "preview"), file = path.join(dir, "edits", "p1", "previews", made.file);
  assert.deepEqual([made.info.width, made.info.height, made.info.hasAudio], [540, 960, true]);
  const analysis: any = { scenes: [], silences: [], pauses: [], subject: { cx: 0.5, cy: 0.3, size: 0.1 }, transcript: { status: "done", detail: "", segments: [cue(words)] } };
  const { findings, score } = await review(file, plan, [{ media, analysis }], undefined, [media], mediaPath);
  console.log(`      ${statSync(file).size} bytes, score ${score}, ${findings.map(f => f.code).join(", ") || "nothing found"}`);
  assert.ok(!findings.some(f => f.severity === "blocking" || f.code === "not-checked"), JSON.stringify(findings));
});

await check("stopping a job ends its programs at once", async () => {
  const before = programs("ffmpeg.exe"), job = asJob("stop", () => run(ffmpegPath(), ["-v", "error", "-re", "-f", "lavfi", "-i", "testsrc2=d=60", "-f", "null", "-"], { timeout: 90_000 }));
  const ended = assert.rejects(job, /Cancelled/);
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(programs("ffmpeg.exe"), before + 1);
  const t = Date.now();
  stopWork("stop"); await ended;
  assert.ok(Date.now() - t < 5000);
  assert.equal(programs("ffmpeg.exe"), before);
});

await check("an AI app gets files of approved folders only, and no network addresses", async () => {
  process.env.MCP_MEDIA_DIRS = "C:\\Windows\\Fonts";
  const ok = await openAllowed("C:\\Windows\\Fonts\\arial.ttf");
  await ok.handle.close();
  for (const f of ["C:\\Windows\\win.ini", "C:\\Windows\\Fonts\\..\\win.ini", "\\\\localhost\\C$\\Windows\\Fonts\\arial.ttf", "/mnt/c/Windows/Fonts/arial.ttf"]) await assert.rejects(openAllowed(f));
});

await check("a key is kept by Windows Data Protection", async () => {
  const kind = await saveKey(dir, "anthropic", "sk-ant-made-up-0123456789");
  assert.equal(await readKey(dir, "anthropic", kind), "sk-ant-made-up-0123456789");
  await dropKey(dir, "anthropic", kind);
});
rmSync(path.join(dir, "edits"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(bad ? `${bad} FAILED` : "ALL PASSED");
process.exit(bad ? 1 : 0);
