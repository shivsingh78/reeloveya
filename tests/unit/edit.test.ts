/** Real FFmpeg and HyperFrames on generated footage. MOCKED: the language model and the transcriber. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { env, tempData } from "./helpers";
const dir = tempData("edit");
import { startMockOllama } from "../mock-ollama.mjs";
import { addMedia, addReference, createProject, mediaFile, projectDetail, removeReference } from "../../lib/edit/service";
import { startJob, retryJob } from "../../lib/edit/jobs";
import { fromDescription, normalizeUrl } from "../../lib/edit/references";
import { makePlan, planBody, segmentsOf, validatePlan } from "../../lib/edit/plan";
import { mediaPath, planDuration, projectDir } from "../../lib/edit/render";
import { sha256 } from "../../lib/edit/media";
import { repo } from "../../lib/store";
import { stopJobs } from "../../lib/jobs/queue";
import { postgresRepository } from "../../lib/db/postgres";
import type { Principal } from "../../lib/auth";
import type { EditJob, EditPlan } from "../../lib/edit/types";

const FFMPEG = "node_modules/ffmpeg-static/ffmpeg", FFPROBE = "node_modules/ffprobe-static/bin/linux/x64/ffprobe";
const ff = (args: string[]) => execFileSync(FFMPEG, ["-v", "error", "-y", ...args]);
/** Tone and white picture together from 0 to 2 s and 4 to 6 s; black and silent otherwise. */
const make = (file: string, size: string, seconds = 6) => ff([
  "-f", "lavfi", "-i", `color=c=black:s=${size}:r=30:d=${seconds},drawbox=c=white:t=fill:enable='lt(t,2)+gte(t,4)'`,
  "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds},volume=enable='between(t,2,4)':volume=0`,
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file]);
const landscape = path.join(dir, "land.mp4"), ref = path.join(dir, "ref.mp4");
make(landscape, "640x360");
ff(["-f", "lavfi", "-i", "color=c=red:s=360x640:r=30:d=2", "-f", "lavfi", "-i", "color=c=blue:s=360x640:r=30:d=2", "-filter_complex", "[0:v][1:v]concat=n=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", ref]);
// Stand-in for Faster-Whisper: fixed words, no model.
const fake = path.join(dir, "fake-python");
const words = (from: number, list: string[]) => ({ start: from, end: from + 1.6, text: list.join(" "), words: list.map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.35 })) });
writeFileSync(fake, `#!/bin/sh\necho '${JSON.stringify([words(0.2, ["Number", "each", "invoice."]), words(4.2, ["हर", "सोमवार", "जाँचें।"])])}'\n`);
chmodSync(fake, 0o755);

const mock = await startMockOllama();
// With TEST_DATABASE_URL the same tests run on a throwaway PostgreSQL database with pg-boss.
const admin = process.env.TEST_DATABASE_URL, dbName = `rv_edit_${Date.now()}`;
const databaseUrl = admin ? Object.assign(new URL(admin), { pathname: `/${dbName}` }).href : "";
const sql = async (statement: string) => { const c = new pg.Client(admin); await c.connect(); await c.query(statement); await c.end(); };
if (admin) {
  await sql(`CREATE DATABASE ${dbName}`);
  const r = postgresRepository(databaseUrl);
  await r.migrate(); await r.close();
}
const set = (vars: Record<string, string> = {}) => { env({ ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}), ...vars }); process.env.REELOVEYA_DATA_DIR = dir; };
set();
after(async () => {
  await stopJobs(); await repo.close(); await mock.close();
  if (admin) await sql(`DROP DATABASE ${dbName} WITH (FORCE)`);
  rmSync(dir, { recursive: true, force: true });
});

const alice: Principal = { id: "alice", email: "a@test", role: "editor" }, bob: Principal = { id: "bob", email: "b@test", role: "approver" };
const stream = (file: string) => new Blob([readFileSync(file)]).stream();
const upload = (projectId: string, file: string, name = path.basename(file), role = "raw", who = alice) => addMedia(who, projectId, { name, role, rights: true }, stream(file));
async function finished(job: EditJob): Promise<EditJob> {
  for (let i = 0; i < 1200; i++) {
    const j = (await repo.read()).editJobs.find(x => x.id === job.id)!;
    if (j.status === "completed" || j.status === "failed") return j;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error("job did not finish");
}
/** A grey level 0 to 255 at one point of one frame. */
const pixel = (file: string, t: number, x: number, y: number) =>
  execFileSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `crop=2:2:${x}:${y},format=gray`, "-f", "rawvideo", "-"])[0];
const times = (file: string, filter: string[], key: string) => {
  const log = execFileSync("sh", ["-c", `"$0" -hide_banner -i "$1" "$2" "$3" -f null - 2>&1`, FFMPEG, file, filter[0], filter[1]]).toString();
  return [...log.matchAll(new RegExp(`${key}:\\s*([\\d.]+)`, "g"))].map(m => Number(m[1]));
};
let projectId = "", mediaId = "", originalHash = "";
const plans = async () => (await repo.read()).editPlans.filter(p => p.projectId === projectId);
const preview = async (p: EditPlan) => {
  const job = await finished(await startJob(alice, projectId, "preview", p.version));
  assert.equal(job.status, "completed", job.error);
  return path.join(projectDir(projectId), "previews", job.file!);
};

test("uploads are checked by content, size and length; originals are stored read-only", async () => {
  set();
  projectId = (await createProject(alice, { name: "Test", aspect: "9:16" })).id;
  const text = path.join(dir, "notes.mp4");
  writeFileSync(text, "not a video");
  await assert.rejects(upload(projectId, text), /not a readable/);
  // A playlist that points at a local file must not be followed.
  writeFileSync(text, `#EXTM3U\n#EXTINF:6,\nfile://${landscape}\n#EXT-X-ENDLIST\n`);
  await assert.rejects(upload(projectId, text), /not a readable/);
  await assert.rejects(upload(projectId, landscape, "clip.avi"), /Allowed file types/);
  await assert.rejects(addMedia(alice, projectId, { name: "a.mp4", role: "raw", rights: false }, stream(landscape)), /right to use/);
  set({ EDIT_MAX_FILE_MB: "0.001" });
  await assert.rejects(upload(projectId, landscape), /or smaller/);
  set({ EDIT_MAX_DURATION_SEC: "3" });
  await assert.rejects(upload(projectId, landscape), /shorter/);
  set();
  const m = await upload(projectId, landscape, "../../evil name.mp4");
  mediaId = m.id;
  assert.equal(m.name, "evil name.mp4");
  assert.deepEqual([m.probe.width, m.probe.height, m.probe.hasAudio], [640, 360, true]);
  assert.ok(!("file" in m));
  await assert.rejects(upload(projectId, landscape), /already in the project/);
  originalHash = (await repo.read()).editMedia[0].sha256;
});

test("another user cannot see or act on a project", async () => {
  for (const attempt of [
    () => projectDetail(bob, projectId), () => mediaFile(bob, projectId, mediaId), () => upload(projectId, ref, "r.mp4", "raw", bob),
    () => addReference(bob, projectId, { description: "fast cuts" }), () => startJob(bob, projectId, "analyze"),
  ]) await assert.rejects(attempt(), /not found/);
});

test("analysis finds silence and says when transcription is unavailable; repeat clicks share one job", async () => {
  await assert.rejects(startJob(alice, projectId, "plan"), /Analyse/);
  const [a, b] = await Promise.all([startJob(alice, projectId, "analyze"), startJob(alice, projectId, "analyze")]);
  assert.equal(a.id, b.id);
  assert.equal((await finished(a)).status, "completed");
  const { analyses, capabilities } = await projectDetail(alice, projectId);
  assert.equal(analyses[0].transcript.status, "unavailable");
  assert.equal(capabilities.visual.available, false);
  const [[from, to]] = analyses[0].silences;
  assert.ok(Math.abs(from - 2) < 0.15 && Math.abs(to - 4) < 0.15, `silence ${from} to ${to}`);
  assert.ok(analyses[0].frames.length > 0 && analyses[0].scenes.length >= 1);
});

test("references: links are not downloaded, duplicates are refused, a reference video is measured", async () => {
  assert.equal(normalizeUrl("http://WWW.instagram.com/reel/abc/?igsh=1"), "https://instagram.com/reel/abc");
  const link = await addReference(alice, projectId, { url: "https://www.instagram.com/reel/abc/" });
  assert.equal(link.status, "unavailable");
  assert.match(link.limitations[0], /not downloaded/);
  await assert.rejects(addReference(alice, projectId, { url: "https://instagram.com/reel/abc?utm_source=x" }), /already/);
  await assert.rejects(addReference(alice, projectId, { url: "file:///etc/passwd" }), /valid web address/);
  assert.deepEqual(fromDescription("Fast pace with crossfades and big captions at the top, no zoom"),
    { pace: "fast", transition: "crossfade", captions: true, captionPosition: "top", captionSize: "large", zoom: "none" });
  await upload(projectId, ref, "ref.mp4", "reference");
  assert.equal((await finished(await startJob(alice, projectId, "analyze"))).status, "completed");
  const video = (await repo.read()).editReferences.find(r => r.kind === "video")!;
  assert.equal(video.status, "usable");
  assert.equal(video.characteristics.aspect, "9:16");
  assert.ok(video.characteristics.avgShotSec! < 2.5);
  assert.ok(video.limitations.some(l => /no visual model/.test(l)));
  await removeReference(alice, projectId, video.id);
  await upload(projectId, ref, "ref.mp4", "reference"); // can be added again
  assert.equal((await finished(await startJob(alice, projectId, "analyze"))).status, "completed");
});

test("a transcriber gives captions; the mock model plan is labelled, and a stopped model falls back", async () => {
  set({ TRANSCRIBE_PYTHON: fake, AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url });
  assert.equal((await finished(await startJob(alice, projectId, "analyze"))).status, "completed"); // re-runs the missing transcript
  await addReference(alice, projectId, { description: "crossfades between clips, captions at the bottom" });
  assert.equal((await finished(await startJob(alice, projectId, "plan"))).status, "completed");
  const [plan] = await plans();
  assert.equal(plan.planner.source, "ollama");
  assert.equal(mock.requests.at(-1).keep_alive, 0);
  assert.equal(plan.version, 1);
  assert.equal(plan.clips.length, 2);
  assert.equal(plan.clips[1].transition.type, "crossfade");
  assert.equal(plan.clips[0].framing, "fit"); // landscape into vertical is never cropped on a guess
  assert.ok(plan.clips.every(c => c.captions.length > 0));
  assert.ok(plan.removed.some(r => r.reason === "silence"));
  set({ TRANSCRIBE_PYTHON: fake, AI_PROVIDER: "ollama", OLLAMA_BASE_URL: "http://127.0.0.1:9" });
  assert.equal((await finished(await startJob(alice, projectId, "plan"))).status, "completed");
  const all = await plans();
  assert.equal(all.length, 2);
  assert.equal(all[1].planner.source, "fallback");
  assert.match(all[1].planner.note, /local model failed/);
  assert.deepEqual(all[0], JSON.parse(JSON.stringify(plan))); // versions are immutable
});

test("the validator refuses anything outside the project's own footage", async () => {
  const db = await repo.read();
  const good = planBody(db.editPlans[0]);
  const check = (change: (p: any) => void, why: RegExp) => { const p = structuredClone(good) as any; change(p); assert.throws(() => validatePlan(p, projectId, db.editMedia), why); };
  validatePlan(good, projectId, db.editMedia);
  check(p => { p.clips[0].mediaId = "nope"; }, /not a source/);
  check(p => { p.sources = [db.editMedia.find(m => m.role === "reference")!.id]; }, /not part of this project/);
  check(p => { p.projectId = "other"; }, /another project/);
  check(p => { p.clips[0].start = -1; }, /start/);
  check(p => { p.clips[0].end = 60; }, /past the end/);
  check(p => { p.clips[0].end = p.clips[0].start; }, /shorter/);
  check(p => { p.clips[0].command = "rm -rf /"; }, /Invalid editing plan/);
  check(p => { p.clips[1].transition = { type: "wipe", duration: 0.2 }; }, /transition/);
  check(p => { p.clips[1].transition = { type: "crossfade", duration: 0.45 }; }, /crossfade/);
  check(p => { p.clips[0].captions[0].end = 99; }, /caption/);
  check(p => { p.clips[0].captions[0].text = ""; }, /captions/);
  check(p => { p.clips[0].cropX = 2; }, /cropX/);
});

test("speech is never cut: a word crossing a silence boundary widens the segment", () => {
  const media: any = { id: "m", name: "m", probe: { duration: 10, hasAudio: true } };
  const analysis: any = { silences: [[2, 6]], scenes: [], transcript: { segments: [{ start: 1.5, end: 2.6, text: "x", words: [] }] } };
  const [first] = segmentsOf([{ media, analysis }], true).segments;
  assert.ok(first.end >= 2.6);
});

test("preview: real MP4, clip timing, audio in step with picture, fitted frame, captions, original unchanged", async () => {
  set({ TRANSCRIBE_PYTHON: fake });
  const [rough] = await plans();
  // The planned cut is a rough cut: no captions yet. The caption checks below switch them on.
  assert.deepEqual([rough.stage, rough.captions.enabled], ["rough", false]);
  const first = { ...structuredClone(rough), id: "captioned", version: 89, stage: undefined, captions: { ...rough.captions, enabled: true } };
  await repo.update(db => { db.editPlans.push(first); });
  const [a, b] = await Promise.all([startJob(alice, projectId, "preview", first.version), startJob(alice, projectId, "preview", first.version)]);
  assert.equal(a.id, b.id);
  const job = await finished(a);
  assert.equal(job.status, "completed", job.error);
  assert.equal((await startJob(alice, projectId, "preview", first.version)).id, a.id);
  const out = path.join(projectDir(projectId), "previews", job.file!);
  const info = JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_entries", "stream=codec_name,width,height,duration", "-of", "json", out]).toString()).streams;
  assert.deepEqual([info[0].codec_name, info[0].width, info[0].height, info[1].codec_name], ["h264", 540, 960, "aac"]);
  const expected = planDuration(first.clips);
  assert.ok(expected < 5, "silence was removed");
  assert.ok(Math.abs(Number(info[0].duration) - expected) < 0.1 && Math.abs(Number(info[1].duration) - Number(info[0].duration)) < 0.1, `${info[0].duration} ${info[1].duration} ${expected}`);
  // Landscape into vertical: the whole picture is in the middle, with a background above and below.
  assert.ok(pixel(out, 0.8, 270, 480) > 200);
  assert.ok(pixel(out, 0.8, 270, 100) > 100 && pixel(out, 0.8, 270, 100) < 245);

  // Without captions and transitions the sync can be measured exactly: tone and white restart together.
  const cuts = { ...structuredClone(first), id: "cutsonly", version: 90, captions: { ...first.captions, enabled: false } };
  cuts.clips.forEach(c => { c.transition = { type: "cut", duration: 0 }; c.captions = []; });
  await repo.update(db => { db.editPlans.push(cuts); });
  const plain = await preview(cuts);
  const white = times(plain, ["-vf", "crop=540:200:0:380,negate,blackdetect=d=0.2:pic_th=0.9"], "black_start");
  const tone = times(plain, ["-af", "silencedetect=noise=-35dB:d=0.2"], "silence_end");
  console.log("sync: white", white.join(), "tone", tone.join());
  assert.ok(tone.length && white.some(w => Math.abs(w - tone.at(-1)!) < 0.1), `white at ${white}, tone at ${tone}`);
  // Captions draw on the lower part of the picture, in both scripts, and only when a line is due.
  const region = (file: string, t: number) => execFileSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "crop=540:200:0:640,format=gray", "-f", "rawvideo", "-"]);
  for (const c of first.clips) {
    const at = first.clips.indexOf(c) === 0 ? c.captions[0].start - c.start + 0.2 : planDuration([first.clips[0]]) - first.clips[1].transition.duration + c.captions[0].start - c.start + 0.3;
    const withText = region(out, at), without = region(plain, at + (first.clips.indexOf(c) ? first.clips[1].transition.duration : 0));
    let differ = 0;
    for (let i = 0; i < withText.length; i++) if (Math.abs(withText[i] - without[i]) > 60) differ++;
    assert.ok(differ > 1500, `caption pixels ${differ}`);
  }
  const media = (await repo.read()).editMedia.find(m => m.id === mediaId)!;
  assert.equal(await sha256(mediaPath(media)), originalHash);
});

test("zoom, fade and crop render, and a failed preview can be retried without re-uploading", async () => {
  set();
  const [first] = await plans();
  const next = { ...structuredClone(first), id: "crop", version: 91, captions: { ...first.captions, enabled: false } };
  next.clips.forEach((c, i) => { c.framing = "crop"; c.zoom = i ? "punch" : "slow"; c.captions = []; c.transition = { type: "fade", duration: 0.25 }; });
  await repo.update(db => { db.editPlans.push(next); });
  const media = (await repo.read()).editMedia.find(m => m.id === mediaId)!;
  const file = mediaPath(media), bytes = readFileSync(file);
  chmodSync(file, 0o644); writeFileSync(file, Buffer.concat([bytes, Buffer.from("x")]));
  const job = await finished(await startJob(alice, projectId, "preview", next.version));
  assert.equal(job.status, "failed");
  assert.match(job.error!, /changed/);
  assert.ok(!job.error!.includes(dir), "server paths are hidden");
  assert.equal((await plans()).some(p => p.version === 91), true);
  writeFileSync(file, bytes);
  await assert.rejects(retryJob(bob, projectId, job.id), /not found/);
  const again = await finished(await retryJob(alice, projectId, job.id));
  assert.equal(again.status, "completed", again.error);
  const out = path.join(projectDir(projectId), "previews", again.file!);
  assert.ok(pixel(out, 0.8, 270, 40) > 200, "cropped picture fills the frame");
  assert.ok(pixel(out, 0, 270, 480) < 40, "fade starts from black");
});

test("without a model selected the plan is a labelled fallback", async () => {
  set();
  const db = await repo.read();
  const sources = db.editMedia.filter(m => m.role === "raw" && m.projectId === projectId).map(media => ({ media, analysis: db.editAnalyses.find(a => a.mediaId === media.id)! }));
  const plan = await makePlan({ projectId, aspect: "1:1", sources, refs: [] });
  assert.equal(plan.planner.source, "fallback");
  assert.equal(plan.aspect, "1:1");
});
