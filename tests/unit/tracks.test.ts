/** Videos and sounds on tracks of their own. The last test renders for real and reads the picture and sound back. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("tracks");
const { repo, now } = await import("../../lib/store");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { operations } = await import("../../lib/mcp/editor-schema");
const { addPlan, planAt, latestVersion } = await import("../../lib/edit/versions");
const { clipKey, renderPlan, mediaPath } = await import("../../lib/edit/render");
const { moveAt, overlaysFor, place, planDuration, shows } = await import("../../lib/edit/timeline");
const { needsMix } = await import("../../lib/edit/soundtrack");
const { ffmpegPath } = await import("../../lib/render/probe");
env({}); process.env.REELOVEYA_DATA_DIR = dir;
after(async () => { await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const ff = (...a: string[]) => execFileSync(ffmpegPath(), ["-v", "error", "-y", ...a], { maxBuffer: 1 << 28 }), made = path.join(dir, "made");
mkdirSync(made, { recursive: true });
// The second video tells its own frame number by its brightness.
ff("-f", "lavfi", "-i", "color=0x203040:s=320x180:r=30:d=8", "-f", "lavfi", "-i", "sine=frequency=330:duration=8", "-shortest", "-pix_fmt", "yuv420p", `${made}/talk.mp4`);
ff("-f", "lavfi", "-i", "color=black:s=160x90:r=30:d=3", "-vf", "geq=lum='30+2*N':cb=128:cr=128", "-pix_fmt", "yuv420p", "-crf", "8", `${made}/count.mp4`);
ff("-f", "lavfi", "-i", "sine=frequency=1500:duration=4", "-ac", "2", `${made}/ping.wav`);
const files = [["m1", "raw", "talk.mp4", { duration: 8, width: 320, height: 180, hasAudio: true }], ["v1", "broll", "count.mp4", { duration: 3, width: 160, height: 90, hasAudio: false }], ["s1", "music", "ping.wav", { duration: 4, width: 0, height: 0, hasAudio: true }]] as const;
const me: any = { id: "u1", email: "a@test", role: "approver" }, person = { source: "person" as const };
let n = 0;
async function project() {
  const id = `t${++n}`, raw = `m1${id}`;
  const media = files.map(([m, role, name, probe]): any => ({ id: m + id, projectId: id, role, name, file: name, sizeBytes: 1, createdAt: now(), sha256: createHash("sha256").update(readFileSync(`${made}/${name}`)).digest("hex"), probe: { fps: 30, videoCodec: "h264", container: "mp4", ...probe } }));
  for (const m of media) { mkdirSync(path.dirname(mediaPath(m)), { recursive: true }); copyFileSync(`${made}/${m.name}`, mediaPath(m)); }
  const clip = (i: number, start: number): any => ({ id: `c${i}`, mediaId: raw, start, end: start + 2, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [], scene: { template: "talk", layout: "full", reason: "" } });
  const plan: any = { projectId: id, aspect: "16:9", sources: [raw], stage: "edit", captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true }, removed: [], limitations: [], provenance: { references: [], analyses: [] }, clips: [clip(1, 0), clip(2, 3), clip(3, 6)] };
  await repo.update(db => {
    db.editProjects.push({ id, ownerId: "u1", name: id, aspect: "16:9", createdAt: now(), updatedAt: now() }); db.editMedia.push(...media.map(m => ({ ...m, id: m.id })));
    db.editAnalyses.push({ id: `a${id}`, projectId: id, mediaId: raw, sha256: "x", createdAt: now(), scenes: [], silences: [], pauses: [], fades: 0, frames: [], visual: "unavailable", transcript: { status: "done", detail: "", segments: [] } } as any);
    addPlan(db, id, plan, { planner: { source: "fallback", ms: 0, note: "" } });
  });
  return { id, media };
}
const head = async (id: string) => { const db = await repo.read(); return planAt(db, id, latestVersion(db, id)); };
const go = async (id: string, ...ops: any[]) => { await applyTimeline(me, id, (await head(id)).version, operations.parse(ops), person); return head(id); };
const refused = (p: Promise<unknown>, why: RegExp) => assert.rejects(p, (e: any) => why.test(e.message) || assert.fail(e.message));

test("a video or sound layer stays inside its file, and says what is wrong when it does not", async () => {
  const { id } = await project();
  const p = await go(id, { op: "layer_add", kind: "video", clip: "c1", at: 1, picture: "count.mp4", from: 1 }, { op: "layer_add", kind: "sound", clip: "c2", at: 3.5, picture: "ping.wav" });
  assert.deepEqual(p.elements!.map(e => [e.kind, e.seconds, e.from, e.volume, e.duck, e.under]), [["video", 2, 1, undefined, undefined, true], ["sound", 4, undefined, 0.6, 12, undefined]], "as long as the file lasts; a video is silent");
  await refused(go(id, { op: "layer_edit", layer: "e1", seconds: 2.5 }), /past the end of "count.mp4", which is 3.0 s long/);
  await refused(go(id, { op: "layer_add", kind: "video", clip: "c1", at: 1, picture: "ping.wav" }), /no uploaded video called "ping.wav"/);
  await refused(go(id, { op: "layer_add", kind: "image", clip: "c1", at: 1, picture: "count.mp4" }), /no uploaded picture/);
  await refused(go(id, { op: "layer_add", kind: "text", clip: "c1", at: 1, text: "Hi", volume: 1 }), /makes no sound/);
  assert.equal(needsMix(p), true); assert.equal(needsMix(await go(id, { op: "layer_edit", layer: "e2", hidden: true })), false);
});

test("dividing a layer changes nothing that is seen or heard", async () => {
  const { id } = await project();
  const a = await go(id, { op: "layer_add", kind: "video", clip: "c1", at: 1, picture: "count.mp4", fade_in: 0.5, fade_out: 0.5, volume: 1, moves: [{ at: 0, x: 0.2, y: 0.5, scale: 1 }, { at: 2, x: 0.8, y: 0.5, scale: 2 }] }), whole = a.elements![0];
  const b = await go(id, { op: "layer_split", layer: "e1", at: 1.5 }), [l, r] = b.elements!, when = shows(place(b.clips), r)!;
  assert.deepEqual([l.seconds, r.seconds, r.from, r.clip, when.from, l.fadeOut, r.fadeIn], [1.5, 1.5, 1.5, "c2", 2.5, undefined, undefined]);
  for (const t of [0, 0.7, 1.4]) assert.deepEqual(Object.values(moveAt(l, t)).map(v => v.toFixed(4)), Object.values(moveAt(whole, t)).map(v => v.toFixed(4)));
  for (const t of [1.5, 1.8, 2.6]) assert.deepEqual(Object.values(moveAt(r, t - 1.5)).map(v => v.toFixed(3)), Object.values(moveAt(whole, t)).map(v => v.toFixed(3)));
  await refused(go(id, { op: "layer_split", layer: "e1", at: 1.45 }), /between 0.2 and 1.3/);
});

test("removing a clip closes the gap; layers on other clips keep their words", async () => {
  const { id } = await project();
  await go(id, { op: "layer_add", kind: "sound", clip: "c3", at: 6.5, picture: "ping.wav", seconds: 1 });
  const p = await go(id, { op: "remove", clips: ["c2"] });
  assert.equal(planDuration(p.clips), 4); assert.deepEqual([p.elements![0].clip, p.elements![0].at, shows(place(p.clips), p.elements![0])!.from], ["c3", 6.5, 2.5]);
});

test("only the clips under a layer are drawn again, and its sound draws nothing", async () => {
  const { id, media } = await project(), keys = (p: any) => { const o = overlaysFor(place(p.clips), p.elements); return p.clips.map((c: any, i: number) => clipKey(c, media[0], { width: 960, height: 540 }, 0, p, undefined, [], o[i])); };
  const a = await head(id), b = await go(id, { op: "layer_add", kind: "sound", clip: "c1", at: 0.5, picture: "ping.wav" });
  assert.deepEqual(keys(a), keys(b));
  const c = await go(id, { op: "layer_add", kind: "video", clip: "c2", at: 3.5, picture: "count.mp4", seconds: 1 }), d = await go(id, { op: "layer_edit", layer: "e2", volume: 0.5, fade_in: 1 });
  assert.deepEqual(keys(c).map((k: string, i: number) => k === keys(b)[i]), [true, false, true]); assert.deepEqual(keys(c), keys(d));
});

test("rendered: the right frame of the layer at every moment, over a cut, and its sound in time", { timeout: 120_000 }, async () => {
  const { id, media } = await project();
  const p = await go(id, { op: "layer_add", kind: "video", clip: "c1", at: 1, picture: "count.mp4", from: 0.5, seconds: 2, width: 0.5, x: 0.5, y: 0.5 }, { op: "layer_add", kind: "sound", clip: "c2", at: 4, picture: "ping.wav", seconds: 1, volume: 1, duck: null });
  const out = await renderPlan(p, media, "job", "preview"), file = path.join(dir, "edits", id, "previews", out.file);
  assert.deepEqual([out.info.width, out.info.height], [960, 540]); assert.ok(Math.abs(out.info.duration - 6) < 0.05);
  const pix = ff("-i", file, "-vf", "crop=40:40:460:250,scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-"), corner = ff("-i", file, "-vf", "crop=40:40:10:10,scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-");
  assert.equal(pix.length, 180);
  // Frame k of the layer is frame 15 + k of its file, two steps brighter each time.
  const first = pix[30], slope = (pix[88] - first) / 58;
  assert.ok(slope > 1.8 && slope < 2.6, `brightness grows with the frames (${slope})`);
  for (let k = 0; k < 60; k++) assert.ok(Math.abs(pix[30 + k] - (first + slope * k)) < slope * 0.9, `frame ${30 + k} shows frame ${k} of the layer: ${pix[30 + k]} for ${(first + slope * k).toFixed(1)}`);
  assert.ok(Math.abs(pix[28] - corner[28]) < 3 && Math.abs(pix[91] - corner[91]) < 3, "before and after it only the footage is there"); assert.ok(Math.max(...corner) - Math.min(...corner) < 4, "around it nothing changes");
  const pcm = new Int16Array(new Uint8Array(ff("-i", file, "-ac", "1", "-ar", "48000", "-f", "s16le", "-")).buffer);
  const tone = (from: number, hz: number) => { let a = 0, b = 0; for (let i = 0; i < 4800; i++) { const s = pcm[Math.round(from * 48000) + i] / 32768, w = (2 * Math.PI * hz * i) / 48000; a += s * Math.cos(w); b += s * Math.sin(w); } return Math.hypot(a, b) / 2400; };
  const heard = [2.5, 2.85, 3.05, 3.5, 3.85, 4.1].map(t => tone(t, 1500)), voice = [0.5, 2.5, 3.5, 5].map(t => tone(t, 330));
  assert.ok(heard[0] < 0.002 && heard[1] < 0.002 && heard[5] < 0.002, `silent outside its second: ${heard}`);
  for (const h of heard.slice(2, 5)) assert.ok(Math.abs(20 * Math.log10(h / voice[0])) < 1.5, `as loud as the voice: ${h} and ${voice[0]}`);
  for (const v of voice) assert.ok(Math.abs(20 * Math.log10(v / voice[0])) < 0.5, "the voice keeps its level");
});
