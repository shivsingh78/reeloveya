/** Where an AI app's split lands, what a split does to the zoom, and that zoom curves are kept. Real renders, generated footage. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("split");
env({ EDIT_MIN_FREE_MB: "0" }); process.env.REELOVEYA_DATA_DIR = dir;
const { repo, now } = await import("../../lib/store");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { operations } = await import("../../lib/mcp/editor-schema");
const { openTimeline } = await import("../../lib/edit/jobs");
const { addPlan, planAt } = await import("../../lib/edit/versions");
const { frameCount } = await import("../../lib/edit/timeline");
const { speechSplit } = await import("../../lib/edit/pauses");
const { cameraAt, CURVES, curveOf, ease } = await import("../../lib/edit/motion");
const { mediaPath, renderPlan, zoomFilter } = await import("../../lib/edit/render");
const { ffmpegPath } = await import("../../lib/render/probe");
after(async () => { await repo.close(); rmSync(dir, { recursive: true, force: true }); });
const ff = (...a: string[]) => execFileSync(ffmpegPath(), ["-v", "error", "-y", ...a], { maxBuffer: 1 << 28 });

// Words as a speech model gives them: one pause before "and", none around "check".
const w = (word: string, start: number, end: number) => ({ word, start, end });
const words = [w("due", 2.14, 2.26), w("date.", 2.26, 2.56), w("and", 2.94, 3.12), w("a", 3.12, 3.26), w("code", 3.26, 4.3), w("I", 8.78, 9.0), w("check", 9.0, 9.34), w("which", 9.34, 9.54), w("ones", 9.54, 10.2)];
const quiet: [number, number][] = [[2.6, 3.02]];
const clip = { start: 1.094, min: 1.4, max: 11.4, speed: 1, fps: 30 }, whole = (t: number, start = 1.094, speed = 1) => Math.abs(((t - start) / speed) * 30 - Math.round(((t - start) / speed) * 30)) < 0.02;

test("a split inside a word moves to the pause beside it, else to the word's edge, on a whole frame", () => {
  const a = speechSplit(3.094, words, quiet, clip);
  assert.ok(a > 2.6 && a < 2.94 && whole(a), `into the pause before "and": ${a}`);
  const b = speechSplit(9.294, words, quiet, clip);
  assert.ok(Math.abs(b - 9.34) <= 1 / 60 && whole(b), `to the end of "check": ${b}`);
  assert.equal(speechSplit(2.8, words, quiet, clip), 2.8, "between words: untouched");
  assert.equal(speechSplit(3.72, [w("long", 2, 6)], [], clip), 3.72, "nothing within 0.6 s: untouched, not thrown far off");
  assert.equal(speechSplit(9.1, words, quiet, { ...clip, min: 9.05, max: 9.2 }), 9.1, "never outside the clip");
  assert.ok(whole(speechSplit(9.2, words, quiet, { ...clip, speed: 1.5 }), 1.094, 1.5));
});

const probe = { duration: 12, width: 640, height: 360, fps: 30, videoCodec: "h264", hasAudio: true, container: "mp4" };
const made = path.join(dir, "made.mp4");
ff("-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=12", "-f", "lavfi", "-i", "sine=f=220:d=12", "-shortest", "-pix_fmt", "yuv420p", "-g", "30", made);
const me: any = { id: "u1", email: "a@test", role: "approver" };
let n = 0;
async function project() {
  const id = `p${++n}`, mediaId = `m${n}`;
  const media: any = { id: mediaId, projectId: id, role: "raw", name: "a.mp4", file: "a.mp4", sha256: createHash("sha256").update(readFileSync(made)).digest("hex"), sizeBytes: 1, createdAt: now(), probe };
  mkdirSync(path.dirname(mediaPath(media)), { recursive: true }); copyFileSync(made, mediaPath(media));
  const analysis: any = { id: mediaId, projectId: id, mediaId, sha256: media.sha256, createdAt: now(), scenes: [], silences: [], pauses: quiet, fades: 0, frames: [], visual: "unavailable", transcript: { status: "done", detail: "", language: "", segments: [{ start: 2, end: 10.2, text: words.map(x => x.word).join(" "), words }] } };
  await repo.update(db => {
    db.editProjects.push({ id, ownerId: "u1", name: id, aspect: "9:16", createdAt: now(), updatedAt: now(), sharing: { text: true, frames: false, by: "u1", at: now() } });
    db.editMedia.push(media); db.editAnalyses.push(analysis);
    const rough: any = { projectId: id, aspect: "9:16", sources: [mediaId], clips: [{ id: "c1", mediaId, start: 1.094, end: 11.5, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [] }], captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: false }, removed: [], limitations: [], provenance: { references: [], analyses: [] } };
    addPlan(db, id, JSON.parse(JSON.stringify(openTimeline(rough, [{ media, analysis }]))), { planner: { source: "fallback", ms: 0, note: "" } });
  });
  return { id, media };
}
const plan = async (id: string, v: number) => planAt(await repo.read(), id, v)!;
const go = (id: string, base: number, source: "agent" | "person", ...ops: any[]) => applyTimeline(me, id, base, operations.parse(ops), { source } as any);

test("through the editor: an AI app's split moves and says so; a person's, and one that asks for it, stay put", async () => {
  const { id } = await project();
  const r = await go(id, 1, "agent", { op: "split", at: 3.094 }, { op: "split", at: 9.294 });
  const ends = (await plan(id, 2)).clips.map(c => c.end);
  assert.ok(ends[0] < 2.94 && Math.abs(ends[1] - 9.34) <= 1 / 60, String(ends));
  assert.match(r.changes.join("; "), /asked for 3\.094 s, which is inside a word.*asked for 9\.294 s/);
  assert.equal((await plan(id, 1)).clips.length, 1, "the earlier version is as it was");
  for (const [source, op] of [["person", { op: "split", at: 3.094 }], ["agent", { op: "split", at: 3.094, exact: true }]] as const) {
    const p = await project(); await go(p.id, 1, source, op);
    assert.equal((await plan(p.id, 2)).clips[0].end, 3.094, source);
  }
});

const KINDS = [...Object.keys(CURVES), [0.7, -0.3, 0.2, 1.4]] as any[];
test("every kind of easing is stored, survives reading again, undo and redo, and the export follows the same curve as the canvas", async () => {
  assert.deepEqual(Object.keys(CURVES).sort(), ["in", "inOut", "linear", "out", "overshoot", "smooth"]);
  const { id } = await project();
  const keys = [{ at: 1.5, scale: 1 }, ...KINDS.map((e, i) => ({ at: 2.5 + i, scale: i % 2 ? 1.1 : 1.5, ease: e }))];
  await go(id, 1, "agent", { op: "zoom_keyframes", clip: "c1", keyframes: keys });
  const stored = (await plan(id, 2)).clips[0].keyframes!;
  assert.deepEqual(stored.map(k => k.ease), [undefined, ...KINDS]);
  const u = await go(id, 2, "agent", { op: "undo" }); assert.equal((await plan(id, u.version)).clips[0].keyframes, undefined);
  const re = await go(id, u.version, "agent", { op: "redo" }); assert.deepEqual((await plan(id, re.version)).clips[0].keyframes, stored);
  // A new process, as after a restart, reads the same.
  const again = execFileSync("node_modules/.bin/tsx", ["-e", `process.env.REELOVEYA_DATA_DIR=${JSON.stringify(dir)};(async()=>{const {repo}=await import("./lib/store");const {planAt}=await import("./lib/edit/versions");console.log(JSON.stringify(planAt(await repo.read(),${JSON.stringify(id)},${re.version}).clips[0].keyframes));await repo.close()})()`], { encoding: "utf8", env: { ...process.env, REELOVEYA_DATA_DIR: dir } });
  assert.deepEqual(JSON.parse(again.trim().split("\n").at(-1)!), stored, "after a restart");
  assert.throws(() => operations.parse([{ op: "zoom_keyframes", clip: "c1", keyframes: [{ at: 2, scale: 1.2, ease: "bounce" }] }]));
  // The filter that makes the export, measured: a white block's width on grey shows the scale, frame by frame.
  for (const e of KINDS) {
    const c: any = { ...(await plan(id, 2)).clips[0], start: 0, end: 2, keyframes: [{ at: 0.5, scale: 1.2, x: 0.5, y: 0.5 }, { at: 1.5, scale: 1.6, x: 0.5, y: 0.5, ease: e }] };
    const raw = ff("-f", "lavfi", "-i", "color=black:s=540x960:r=30:d=2,drawbox=x=170:y=380:w=200:h=200:color=white:t=fill", "-vf", `${zoomFilter(c, 540, 960, 2)},format=gray`, "-f", "rawvideo", "-");
    for (const f of [0, 15, 24, 30, 36, 45, 59]) {
      let wide = 0; for (let x = 0; x < 540; x++) wide += raw[f * 540 * 960 + 480 * 540 + x] / 255;
      const want = 200 * cameraAt(c.keyframes, f / 30).scale;
      assert.ok(Math.abs(wide - want) < 3, `${JSON.stringify(e)} at frame ${f}: ${wide.toFixed(1)} for ${want.toFixed(1)}`);
    }
  }
  assert.ok(ease(curveOf("in"), 0.5) < 0.4 && ease(curveOf("out"), 0.5) > 0.6, "the curves differ");
});

test("a split asked for between two frames lands on one, so nothing after it moves", async () => {
  const { id } = await project();
  await go(id, 1, "person", { op: "split", at: 7.31 });
  const [a, b] = (await plan(id, 2)).clips;
  assert.equal(a.end, b.start);
  assert.ok(Math.abs(a.end - 7.31) <= 1 / 60 && whole(a.end), String(a.end));
  assert.equal(frameCount(a) + frameCount(b), frameCount((await plan(id, 1)).clips[0]));
});

const decoded = (file: string, stream: "v" | "a") => stream === "a" ? ff("-i", file, "-map", "0:a", "-ac", "1", "-f", "s16le", "-") : ff("-i", file, "-map", "0:v", "-vf", "scale=135:240,format=gray", "-f", "rawvideo", "-");
const render = async (id: string, v: number, media: any, job: string) => { const r = await renderPlan(await plan(id, v), [media], job, "preview"); return path.join(dir, "edits", id, "previews", r.file); };
for (const zoom of ["none", "slow"] as const) test(`splitting a clip (zoom ${zoom}) changes neither the sound nor the picture`, async () => {
  const { id, media } = await project();
  const base = zoom === "slow" ? (await go(id, 1, "person", { op: "zoom", value: "slow" })).version : 1;
  assert.equal((await plan(id, base)).clips[0].zoom, zoom);
  const one = await render(id, base, media, `a${id}`);
  const cut = (await go(id, base, "agent", { op: "split", at: 3.094 }, { op: "split", at: 9.294 })).version;
  assert.equal((await plan(id, cut)).clips.length, 3);
  const three = await render(id, cut, media, `b${id}`);
  const [a, b] = [decoded(one, "a"), decoded(three, "a")];
  assert.equal(b.length, a.length, "same length of sound");
  let worst = 0; for (let i = 0; i + 1 < a.length; i += 2) worst = Math.max(worst, Math.abs(a.readInt16LE(i) - b.readInt16LE(i)));
  assert.ok(worst < 400, `the sound differs by ${worst} of 32768 at most: no gap, repeat or click`);
  const [p, q] = [decoded(one, "v"), decoded(three, "v")], size = 135 * 240;
  assert.equal(q.length, p.length, "same number of frames");
  let far = 0; for (let f = 0; f < p.length / size; f++) { let d = 0; for (let i = f * size; i < (f + 1) * size; i++) d += Math.abs(p[i] - q[i]); far = Math.max(far, d / size); }
  console.log(`zoom ${zoom}: sound differs by at most ${worst}, the most different frame by ${far.toFixed(2)}`);
  assert.ok(far < 2.5, `the most different frame differs by ${far.toFixed(2)} of 255 on average: no jump at a join`);
  if (zoom === "slow") {
    const [first, second] = (await plan(id, cut)).clips;
    assert.equal(cameraAt(first.keyframes!, first.end).scale, cameraAt(second.keyframes!, second.start).scale, "the push carries on");
    // A point left outside a half does not stop that half's points from being edited.
    await go(id, cut, "person", { op: "zoom_keyframes", clip: second.id, keyframes: second.keyframes!.map(k => k.at === second.start ? { ...k, scale: 1.2 } : k) });
  }
});
