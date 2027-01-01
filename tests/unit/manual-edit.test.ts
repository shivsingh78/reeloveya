/** Editing by hand, through the same operations an AI app has: lines, looks, layers, locks and sound. No rendering. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { env, tempData } from "./helpers";
const dir = tempData("manual");
const { repo, now } = await import("../../lib/store");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { operations } = await import("../../lib/mcp/editor-schema");
const { addPlan, planAt, latestVersion } = await import("../../lib/edit/versions");
const { clipKey } = await import("../../lib/edit/render");
const { heldAt, overlaysFor, place, planDuration } = await import("../../lib/edit/timeline");
const { sceneHtml } = await import("../../lib/edit/scene-markup");
const { withDraft, about, merge } = await import("../../lib/edit/draft");
const { duck, needsMix, RATE } = await import("../../lib/edit/soundtrack");
const { projectDetail } = await import("../../lib/edit/service");
env({}); process.env.REELOVEYA_DATA_DIR = dir;
after(async () => { await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const me: any = { id: "u1", email: "a@test", role: "approver" }, person = { source: "person" as const }, agent = { source: "agent" as const, name: "App" };
const word = (text: string, from: number) => ({ key: text.split(" ")[2], start: from, end: from + text.split(" ").length * 0.5, text, words: text.split(" ").map((w, i) => ({ word: w, start: from + i * 0.5, end: from + i * 0.5 + 0.4 })) });
let n = 0;
async function project() {
  const id = `p${++n}`, m = `m${n}`, file = (x: object): any => ({ projectId: id, file: "x", sizeBytes: 1, createdAt: now(), ...x });
  const captions = [word("water the plants early", 0.5), word("most pots need shade", 5), word("check the soil today", 10)];
  const plan: any = { projectId: id, aspect: "9:16", sources: [m], stage: "edit", captions: { enabled: true, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, removed: [], limitations: [], provenance: { references: [], analyses: [] },
    clips: captions.map((c, i) => ({ id: `c${i + 1}`, mediaId: m, start: i * 5, end: i * 5 + 4, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [c], scene: i === 1 ? { template: "callout", layout: "full", title: "shade", reason: "" } : i === 2 ? { template: "steps", layout: "split", reason: "", items: [{ text: "soil", at: 11 }, { text: "today", at: 11.5 }] } : { template: "talk", layout: "full", reason: "" } })) };
  await repo.update(db => {
    db.editProjects.push({ id, ownerId: "u1", name: id, aspect: "9:16", createdAt: now(), updatedAt: now() });
    db.editMedia.push(file({ id: m, role: "raw", name: "a.mp4", sha256: m, probe: { duration: 20, width: 1920, height: 1080, fps: 30, videoCodec: "h264", hasAudio: true, container: "mp4" } }),
      file({ id: `i${n}`, role: "broll", name: "pot.png", sha256: `i${n}`, probe: { duration: 0, width: 800, height: 400 } }), file({ id: `s${n}`, role: "music", name: "calm.mp3", sha256: `s${n}`, probe: { duration: 30 } }));
    db.editAnalyses.push({ id: m, projectId: id, mediaId: m, sha256: m, createdAt: now(), scenes: [], silences: [], pauses: [], fades: 0, frames: [], visual: "unavailable", transcript: { status: "done", detail: "", language: "", segments: captions } } as any);
    addPlan(db, id, plan, { planner: { source: "fallback", ms: 0, note: "" } });
  });
  return id;
}
const head = async (id: string) => { const db = await repo.read(); return planAt(db, id, latestVersion(db, id)); };
const go = async (id: string, by: any, ...ops: any[]) => { await applyTimeline(me, id, (await head(id)).version, operations.parse(ops), by); return head(id); };
const refused = (p: Promise<unknown>, why: RegExp) => assert.rejects(p, (e: any) => why.test(e.message) || assert.fail(e.message));

test("one caption line is worded, timed, added and removed without touching the others", async () => {
  const id = await project(), before = await head(id);
  let p = await go(id, person, { op: "caption_edit", clip: "c1", line: 1, text: "Water your plants", start: 0.6, end: 2 });
  assert.deepEqual([p.clips[0].captions[0].text, p.clips[0].captions[0].start, p.clips[0].captions[0].end, p.clips[0].captions[0].fixed], ["Water your plants", 0.6, 2, true]);
  assert.deepEqual(p.clips.slice(1), before.clips.slice(1));
  p = await go(id, person, { op: "caption_add", clip: "c1", text: "Early", start: 2, end: 2.3 });
  assert.deepEqual(p.clips[0].captions.map(q => q.text), ["Water your plants", "Early"], "a short line set by hand is left alone");
  for (const [o, why] of [
    [{ op: "caption_edit", clip: "c1", line: 2, start: 1.5 }, /overlap/], [{ op: "caption_edit", clip: "c1", line: 2, end: 4.5 }, /must lie between/], [{ op: "caption_edit", clip: "c1", line: 9, text: "x" }, /no caption line 9/],
    [{ op: "caption_edit", clip: "c1", line: 2, start: 2.25 }, /shorter than 0.2/],
  ] as const) await refused(go(id, person, o), why);
  p = await go(id, person, { op: "split", at: 1.5 });
  assert.equal(p.clips.slice(0, 2).flatMap(c => c.captions.map(q => q.text)).join(" "), "Water your plants Early");
  await go(id, person, { op: "undo" });
  p = await go(id, person, { op: "caption_edit", clip: "c1", line: 1, text: "" });
  assert.deepEqual(p.clips[0].captions.map(q => q.text), ["Early"]);
});

test("caption looks reach the drawing, and unsafe values are refused", async () => {
  const id = await project();
  const p = await go(id, person, { op: "captions", font: "noto", color: "#00ff00", highlight: "#112233", background: "none", scale: 1.5, align: "left", x: 0.4, y: 0.2 });
  const { html } = sceneHtml([{ clip: p.clips[0], plan: p, assets: [] }], { width: 540, height: 960 });
  for (const s of ["font-family:'RN'", "color:#00ff00", "color:#112233", "font-size:87px", "text-align:left", "top:384px"]) assert.ok(html.includes(s), s);
  for (const bad of [{ color: "red;}body{" }, { font: "Arial" }, { y: 2 }, { scale: 9 }, { background: "url(x)" }]) assert.equal(operations.safeParse([{ op: "captions", ...bad }]).success, false);
  const back = await go(id, person, { op: "captions", position: "top", color: null });
  assert.deepEqual([back.captions.y, back.captions.color, back.captions.font], [undefined, undefined, "noto"]);
});

test("free titles and pictures: added, changed, ordered, and following the words they hang on", async () => {
  const id = await project();
  let p = await go(id, person, { op: "layer_add", kind: "text", clip: "c2", at: 6, text: "Only ₹499 <b>", seconds: 5 }, { op: "layer_add", kind: "image", clip: "c1", at: 1, picture: "pot.png", width: 0.4, crop: { x: 0, y: 0, w: 0.5, h: 1 } });
  assert.deepEqual(p.elements!.map(e => [e.id, e.kind, e.clip]), [["e1", "text", "c2"], ["e2", "image", "c1"]]);
  const at = () => overlaysFor(place(p.clips), p.elements);
  assert.deepEqual(at()[1].map(o => [o.from, o.to]), [[1, 6]]); assert.deepEqual(at()[2].map(o => [o.from, o.to]), [[-3, 2]], "it runs on into the next clip");
  const html = sceneHtml([{ clip: p.clips[1], plan: p, assets: [], overlays: at()[1] }], { width: 540, height: 960 }).html;
  assert.ok(html.includes("₹499 &#60;b&#62;") && !html.includes("<b>"), "words are text, never markup");
  p = await go(id, person, { op: "layer_order", layer: "e1", to: 2 }, { op: "layer_edit", layer: "e1", rotation: 10, moves: [{ at: 1, x: 0.2, y: 0.2, scale: 1 }, { at: 3, x: 0.8, y: 0.2, scale: 2 }] });
  assert.deepEqual(p.elements!.map(e => e.id), ["e2", "e1"]);
  p = await go(id, person, { op: "split", at: 5.5 });
  assert.equal(p.elements!.find(e => e.id === "e1")!.clip, p.clips[2].id, "the title stays on second 6 of the footage");
  p = await go(id, person, { op: "trim", clip: "c1", start: 2, end: 4 });
  assert.equal(p.elements!.find(e => e.id === "e2")!.at, 2);
  p = await go(id, person, { op: "remove", clips: ["c1"] });
  assert.deepEqual(p.elements!.map(e => e.id), ["e1"]); assert.match(p.changes!.join(), /went with the clip/);
  await refused(go(id, person, { op: "layer_add", kind: "image", clip: "c2", at: 5.2, picture: "nope.png" }), /no uploaded picture/);
  await refused(go(id, person, { op: "layer_edit", layer: "e1", text: "x", moves: [{ at: 3, x: 0, y: 0, scale: 1 }, { at: 1, x: 0, y: 0, scale: 1 }] }), /not in order/);
});

test("a locked layer refuses everyone, and only a person can unlock it", async () => {
  const id = await project();
  await go(id, person, { op: "lock", layer: "captions", locked: true }, { op: "lock", layer: "video", locked: true });
  for (const by of [person, agent]) { await refused(go(id, by, { op: "captions", size: "large" }), /"captions" is locked/); await refused(go(id, by, { op: "split", at: 2 }), /"video" is locked/); }
  await refused(go(id, agent, { op: "lock", layer: "captions", locked: false }), /Only a person/);
  await go(id, agent, { op: "graphic_style", clip: "c2", dy: 0.1 });
  const p = await go(id, person, { op: "lock", layer: "captions", locked: false }, { op: "captions", size: "large" });
  assert.deepEqual([p.locks, p.captions.size], [["video"], "large"]);
  await go(id, person, { op: "lock", layer: "graphics", locked: true });
  await refused(go(id, person, { op: "end_card", title: "Bye" }), /locked/);
});

test("graphics that float can be moved; panels can only be hidden", async () => {
  const id = await project();
  const p = await go(id, person, { op: "graphic_style", clip: "c2", dx: 0.1, scale: 1.2 }, { op: "graphic_style", clip: "c3", hidden: true });
  assert.deepEqual([p.clips[1].scene!.dx, p.clips[1].scene!.scale, p.clips[2].scene!.hidden], [0.1, 1.2, true]);
  assert.ok(!sceneHtml([{ clip: p.clips[2], plan: p, assets: [] }], { width: 540, height: 960 }).html.includes('data-layer="graphics"'));
  await refused(go(id, person, { op: "graphic_style", clip: "c3", dx: 0.1 }), /cannot be moved/);
});

test("a person answers for their own figures; an AI app may not invent any", async () => {
  const id = await project(), title = { op: "layer_add", kind: "text", clip: "c1", at: 1, text: "Save 30%" };
  for (const o of [title, { op: "caption_edit", clip: "c1", line: 1, text: "save 30% today" }, { op: "graphic", clip: "c1", template: "callout", title: "30% off" }]) await refused(go(id, agent, o), /not said/);
  await go(id, person, title);
});

test("changing one line renders only its own clip again; sound alone renders none", async () => {
  const id = await project(), a = await go(id, person, { op: "color", preset: "warm" }), media = (await repo.read()).editMedia.find(m => m.id === a.sources[0])!;
  const keys = (p: any) => { const o = overlaysFor(place(p.clips), p.elements); return p.clips.map((c: any, i: number) => clipKey(c, media, { width: 540, height: 960 }, 0, p, undefined, [], o[i])); };
  const same = (x: any, y: any) => keys(x).map((k: string, i: number) => k === keys(y)[i]);
  const b = await go(id, person, { op: "caption_edit", clip: "c1", line: 1, text: "Hello" });
  assert.deepEqual(same(a, b), [false, true, true]);
  const c = await go(id, person, { op: "volume", value: 0.5, clips: ["c2"] }, { op: "sound", fade_in: 1 }, { op: "music", file: "calm.mp3" });
  assert.deepEqual(same(b, c), [true, true, true]); assert.ok(needsMix(c) && !needsMix(b)); assert.equal(c.audio.music!.under, 18);
  const d = await go(id, person, { op: "layer_add", kind: "text", clip: "c3", at: 12, text: "Soil", seconds: 1 });
  assert.deepEqual(same(c, d), [true, true, false]); assert.equal(planDuration(d.clips), planDuration(a.clips));
});

test("background sound stays below the voice from before the first word", () => {
  const seconds = 6, voice = new Float32Array(seconds * RATE * 2), music = new Float32Array(voice.length), talks = (t: number) => (t > 2 && t < 2.8) || (t > 3.1 && t < 4);
  for (let i = 0; i < seconds * RATE; i++) { const t = i / RATE, v = talks(t) ? 0.3 * Math.sin(i * 0.09) : 0, m = (t % 1 < 0.5 ? 0.6 : 0.1) * Math.sin(i * 0.05); voice.fill(v, i * 2, i * 2 + 2); music.fill(m, i * 2, i * 2 + 2); }
  const { gain, level } = duck(voice, music, 0.8, 18);
  const loud = (from: number, to: number) => { let e = 0, k = 0; for (let i = from * RATE; i < to * RATE; i++) { const g = gain[Math.floor(i / (RATE / 100))]; e += (music[Math.floor(i) * 2] * g) ** 2; k++; } return Math.sqrt(e / k); };
  for (let t = 2; t < 4; t += 0.1) assert.ok(20 * Math.log10(loud(t, t + 0.1) / level) < -17.5, `${t.toFixed(1)} s, also in the short gap between words`);
  assert.ok(loud(0.1, 0.4) > level * 0.5, "before the speech it is as loud as asked");
  assert.ok(loud(5.1, 5.4) > loud(2.1, 2.4) * 3, "and it comes back afterwards");
});

test("the still under the overlay is the camera's own position at that moment", () => {
  const c: any = { id: "c1", mediaId: "m", start: 10, end: 14, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "fade", duration: 0.25 }, captions: [], speed: 2, track: [[0, 0.2], [2, 0.6]], keyframes: [{ at: 10, scale: 1, x: 0.5, y: 0.5 }, { at: 14, scale: 2, x: 0.5, y: 0.1 }] };
  const h = heldAt(c, 12);
  assert.ok(Math.abs(h.cropX - 0.4) < 1e-9); assert.deepEqual(h.keyframes, [{ at: 12, scale: 1.5, x: 0.5, y: 0.3 }]); assert.equal(h.speed, undefined);
  assert.equal(heldAt({ ...c, keyframes: undefined, zoom: "slow" }, 12).keyframes![0].scale, 1.03);
});

test("a change that is not saved yet is shown, merged, and knows what it is about", async () => {
  const id = await project(), p = await head(id), o: any[] = operations.parse([{ op: "caption_edit", clip: "c1", line: 1, text: "New" }]);
  const d = withDraft(p, o);
  assert.deepEqual([d.clips[0].captions[0].text, p.clips[0].captions[0].text], ["New", "water the plants early"]);
  assert.deepEqual(merge(o, { op: "caption_edit", clip: "c1", line: 1, end: 2 }), [{ op: "caption_edit", clip: "c1", line: 1, text: "New", end: 2 }]);
  const other = await go(id, agent, { op: "color", preset: "warm" }), clash = await go(id, agent, { op: "caption_text", from: "early", to: "late" });
  assert.equal(about(p, o[0]), about(other, o[0])); assert.notEqual(about(p, o[0]), about(clash, o[0]));
});

test("only the newest version travels whole", async () => {
  const id = await project();
  await go(id, person, { op: "color", preset: "warm" });
  const { plans } = await projectDetail(me, id) as any;
  assert.deepEqual(plans.map((p: any) => [p.version, !!p.clips]), [[2, true], [1, false]]);
});

test("another format frames every clip anew and keeps the cuts, words and places", async () => {
  const id = await project(), before = await head(id);
  const p = await go(id, person, { op: "aspect", value: "1:1" });
  assert.equal(p.aspect, "1:1"); assert.deepEqual(p.clips.map(c => [c.start, c.end, c.captions]), before.clips.map(c => [c.start, c.end, c.captions]));
  await go(id, person, { op: "lock", layer: "video", locked: true }); await refused(go(id, person, { op: "aspect", value: "16:9" }), /locked/);
  assert.equal((await go(id, person, { op: "undo" })).aspect, "1:1"); assert.equal((await go(id, person, { op: "undo" })).aspect, "9:16");
  assert.equal(operations.safeParse([{ op: "aspect", value: "4:3" }]).success, false);
});
