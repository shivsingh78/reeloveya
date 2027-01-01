/** Regression tests for defects seen in real edits: lost corrections, Hindi letters coming back, flashing lines,
 *  changes buried by a job, a skipped approval and an unasked model call. No rendering. MOCKED: the model. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { env, tempData, until } from "./helpers";
import { startMockOllama } from "../mock-ollama.mjs";
const dir = tempData("captions"), mock = await startMockOllama();
const { repo, now } = await import("../../lib/store");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { operations } = await import("../../lib/mcp/editor-schema");
const { openTimeline, startJob, sourcesOf } = await import("../../lib/edit/jobs");
const { stopJobs } = await import("../../lib/jobs/queue");
const { addPlan, planAt, latestVersion, approve } = await import("../../lib/edit/versions");
const { applyOps } = await import("../../lib/edit/revise");
const { readable, SHORTEST, timedWords, writtenIn } = await import("../../lib/edit/written");
const { romanise } = await import("../../lib/edit/sound");
env({ AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url, OLLAMA_MODEL: "qwen3:4b-instruct" }); process.env.REELOVEYA_DATA_DIR = dir;
after(async () => { await stopJobs(); await repo.close(); await mock.close(); rmSync(dir, { recursive: true, force: true }); });

const me: any = { id: "u1", email: "a@test", role: "approver" }, person = { source: "person" as const };
const probe = { duration: 20, width: 1920, height: 1080, fps: 30, videoCodec: "h264", hasAudio: true, container: "mp4" };
const ENGLISH = "first we check the soil in every pot then we water 200 plants before noon and after that we rest a little in the shade";
const HINDI = "हम हर गमले की मिट्टी देखते हैं फिर हम 200 पौधों को पानी देते हैं और दोपहर से पहले काम पूरा करते हैं";
let n = 0;
async function project(text = ENGLISH, stage: "edit" | "rough" = "edit") {
  const id = `p${++n}`, mediaId = `m${n}`, words = text.split(" ").map((word, i) => ({ word, start: 0.5 + i * 0.7, end: 1 + i * 0.7, p: 0.9 }));
  const media: any = { id: mediaId, projectId: id, role: "raw", name: "a.mp4", file: "x.mp4", sha256: `h${n}`, sizeBytes: 1, createdAt: now(), probe };
  const analysis: any = { id: mediaId, projectId: id, mediaId, sha256: `h${n}`, createdAt: now(), scenes: [], silences: [], pauses: [], fades: 0, frames: [], visual: "unavailable", subject: { cx: 0.5, cy: 0.4, size: 0.1 }, transcript: { status: "done", detail: "", language: "", segments: [{ start: 0.5, end: 19, text, words }] } };
  const rough: any = { projectId: id, aspect: "9:16", sources: [mediaId], stage: "rough", clips: [{ id: "c1", mediaId, start: 0.3, end: 19, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [] }],
    captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, removed: [], limitations: [], provenance: { references: [], analyses: [] } };
  await repo.update(db => {
    db.editProjects.push({ id, ownerId: "u1", name: id, aspect: "9:16", createdAt: now(), updatedAt: now() });
    db.editMedia.push(media); db.editAnalyses.push(analysis);
    addPlan(db, id, JSON.parse(JSON.stringify(stage === "rough" ? rough : openTimeline(rough, [{ media, analysis }]))), { planner: { source: "fallback", ms: 0, note: "" } });
  });
  return id;
}
const plan = async (id: string, v?: number) => { const db = await repo.read(); return planAt(db, id, v ?? latestVersion(db, id)); };
const go = async (id: string, ...ops: any[]) => applyTimeline(me, id, (await plan(id)).version, operations.parse(ops), person);
const shown = async (id: string) => (await plan(id)).clips.flatMap(c => c.captions.map(q => q.text)).join(" ");

test("a corrected caption survives lengthening, shortening and bringing back its clip", async () => {
  const id = await project();
  await go(id, { op: "caption_text", from: "soil", to: "SOIL" });
  await go(id, { op: "trim", clip: "c1", start: 0.3, end: 12 });
  await go(id, { op: "trim", clip: "c1", start: 0.3, end: 12.1 });
  assert.match(await shown(id), /check the SOIL in every pot/);
  // Cut away completely, two versions ago, and brought back.
  await go(id, { op: "trim", clip: "c1", start: 8, end: 12.1 });
  assert.doesNotMatch(await shown(id), /SOIL/);
  await go(id, { op: "split", at: 10 });
  await go(id, { op: "trim", clip: "c1", start: 0.3, end: 10 });
  assert.equal(await shown(id), ENGLISH.replace("soil", "SOIL").split(" ").slice(0, 17).join(" "));
});

test("a correction that was undone does not come back", async () => {
  const id = await project();
  await go(id, { op: "caption_text", from: "soil", to: "WRONG" });
  await go(id, { op: "undo" });
  await go(id, { op: "trim", clip: "c1", start: 0.3, end: 8 }); await go(id, { op: "trim", clip: "c1", start: 0.3, end: 12 });
  assert.doesNotMatch(await shown(id), /WRONG/);
});

test("cutting through a corrected line divides its words instead of showing them twice", async () => {
  const id = await project();
  await go(id, { op: "caption_text", from: "first we check the", to: "first WE inspect the" });
  await go(id, { op: "split", at: 1.8 });
  const [a, b] = (await plan(id)).clips.map(c => c.captions.map(q => q.text).join(" "));
  assert.equal(`${a} ${b}`, ENGLISH.replace("first we check the", "first WE inspect the"));
});

test("an edit captioned in Roman letters never goes back to Devanagari", async () => {
  const id = await project(HINDI), heard = HINDI.split(" ");
  await go(id, { op: "trim", clip: "c1", start: 0.3, end: 6.1 });
  const first = (await plan(id)).clips[0].captions.map(q => q.text);
  await go(id, ...first.map(text => ({ op: "caption_text", from: text, to: text.split(" ").map(w => `${romanise(w)}X`).join(" ") })));
  await go(id, { op: "trim", clip: "c1", start: 0.3, end: 15 });
  const text = await shown(id);
  assert.doesNotMatch(text, /\p{Script=Devanagari}/u);
  assert.equal(text, heard.slice(0, 21).map((w, i) => romanise(w) + (i < 8 ? "X" : "")).join(" "), "corrected words stay as written; the new ones are spelled in the same letters");
  // An edit that is in Hindi letters stays in them.
  const other = await project(HINDI);
  await go(other, { op: "trim", clip: "c1", start: 0.3, end: 6 }); await go(other, { op: "trim", clip: "c1", start: 0.3, end: 15 });
  assert.match(await shown(other), /^\P{Script=Latin}+$/u);
  assert.equal(["पानी", "दोपहर", "ज़रूर", "करते", "है", "200"].map(romanise).join(" "), "pani dophar zarur karte hai 200");
});

test("no caption only flashes, whatever the cuts, and every word is still shown", async () => {
  for (const at of [3.05, 4.3, 5.9, 7.45, 9.9, 11.2, 13.1]) {
    const id = await project();
    await go(id, { op: "split", at }); await go(id, { op: "speed", value: 1.5, clips: ["c1"] });
    assert.equal(await shown(id), ENGLISH, `split at ${at}`);
    for (const c of (await plan(id)).clips) for (const [i, q] of c.captions.entries()) {
      assert.ok((q.end - q.start) / (c.speed ?? 1) >= SHORTEST - 0.01, `${at}: "${q.text}" for ${q.end - q.start} s`);
      assert.ok(q.end <= c.end + 0.001 && q.start >= c.start - 0.001 && (!i || q.start >= c.captions[i - 1].end - 0.001), "inside the clip and not over another line");
    }
  }
  // A blink between two lines is closed; a real pause is not; lines set by hand are left alone.
  const q = (start: number, end: number, text: string, o = {}) => ({ start, end, text, ...o }), c = { start: 0, end: 9 };
  assert.deepEqual(readable([q(0, 1, "one long line that is full of words"), q(1.1, 2, "two"), q(3, 4, "three")], c).map(x => x.end), [1.1, 2, 4]);
  assert.deepEqual(readable([q(0, 0.3, "a", { fixed: true }), q(0.35, 1, "b")], c), [q(0, 0.3, "a", { fixed: true }), q(0.35, 1, "b")]);
});

test("a change to one clip leaves the lines of the others exactly as they were", async () => {
  const id = await project();
  await go(id, { op: "split", at: 7.45 });
  const before = (await plan(id)).clips[0].captions;
  await go(id, { op: "trim", clip: "c2", start: 7.45, end: 15 }); await go(id, { op: "zoom", value: "slow" });
  assert.deepEqual((await plan(id)).clips[0].captions, before);
});

test("corrected words keep times of their own", () => {
  const words = ["a", "b"].map((word, i) => ({ word, start: i, end: i + 1 }));
  assert.deepEqual(timedWords({ start: 0, end: 2, text: "x y", words }).map(w => [w.word, w.start]), [["x", 0], ["y", 1]]);
  assert.equal(timedWords({ start: 0, end: 2, text: "one two three", words }).at(-1)!.end, 2);
  const c = (captions: any[]): any => ({ clips: [{ mediaId: "m", captions }] });
  assert.deepEqual(writtenIn([c([{ start: 0, end: 1, text: "new" }]), c([{ start: 0, end: 1, text: "old" }])]).map(q => q.text), ["new"], "the later wording wins");
});

test("a person cannot skip the first approval by styling captions; cuts are still possible", async () => {
  const id = await project(ENGLISH, "rough");
  await assert.rejects(go(id, { op: "captions", enabled: true }), (e: any) => e.status === 409 && /Approve the rough cut first/.test(e.message));
  await assert.rejects(go(id, { op: "end_card", title: "Water" }), /Approve the rough cut first/);
  await go(id, { op: "split", at: 5 });
  assert.equal((await plan(id)).stage, "rough");
});

test("every manual change ends an approval, and none of them asks a model", async () => {
  const id = await project(), before = mock.requests.filter((r: any) => r.messages).length;
  for (const op of [{ op: "split", at: 5 }, { op: "move", clip: "c2", to: 1 }, { op: "caption_text", from: "soil", to: "Soil" }, { op: "captions", enabled: true, size: "large" }, { op: "zoom", value: "punch", clips: ["c1"] }, { op: "undo" }, { op: "redo" }, { op: "remove", clips: ["c2"] }]) {
    const v = (await plan(id)).version;
    await repo.update(db => { db.editJobs.push({ id: `j${id}${v}`, projectId: id, kind: "preview", status: "completed", createdAt: now(), attempts: 1, progress: "", planVersion: v }); });
    await approve(me, id, v);
    await go(id, op);
    assert.equal((await repo.read()).editProjects.find(p => p.id === id)!.approval, undefined, op.op);
  }
  assert.equal(mock.requests.filter((r: any) => r.messages).length, before);
});

test("a job never buries a change that was made after it was asked for", async () => {
  const id = await project(ENGLISH, "rough");
  const job = await startJob(me, id, "compose", 1);
  // Slipped in before the job could finish, as a second window might.
  await repo.update(db => { const p = planAt(db, id, 1); addPlan(db, id, { ...JSON.parse(JSON.stringify({ ...p, id: undefined, version: undefined, createdAt: undefined, planner: undefined })), color: "warm" }, { planner: { source: "feedback", ms: 0, note: "" }, parentVersion: 1 }); });
  const end = async () => (await repo.read()).editJobs.find(j => j.id === job.id)!;
  assert.ok(await until(async () => ["completed", "failed"].includes((await end()).status), 600));
  assert.equal((await end()).status, "failed"); assert.match((await end()).error!, /changed meanwhile.*version 2.*began on 1/);
  const last = await plan(id); assert.deepEqual([last.version, last.color], [2, "warm"]);
});

test("the earlier wording is found through the versions an edit was made from", async () => {
  const id = await project();
  await go(id, { op: "caption_text", from: "soil", to: "SOIL" });
  const db = await repo.read(), sources = sourcesOf(db, id, 2);
  assert.ok(sources[0].written!.some(q => q.text.includes("SOIL")) && !sources[0].written!.some(q => /soil/.test(q.text)));
  const { body } = applyOps(JSON.parse(JSON.stringify(planAt(db, id, 1))), [{ op: "trimClip", clip: "c1", start: 0.3, end: 19.5 }], sources);
  assert.ok(body.clips[0].end === 19.5);
});
