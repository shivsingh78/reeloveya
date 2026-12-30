import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { tempData, until } from "./helpers";
const dir = tempData("core");
import { parseInstagramUrl } from "../../lib/instagram";
import { createScript, editScript, transition, assertRenderable, setNarration } from "../../lib/scripts";
import { repo } from "../../lib/store";
import { enqueueRender, reconcile } from "../../lib/render/queue";
import { compositionHtml } from "../../lib/render/composition";
import { validateOutput } from "../../lib/render/pipeline";
import { beats, totalDuration } from "../../lib/timing";

after(() => rmSync(dir, { recursive: true, force: true }));
const get = async (id: string) => (await repo.read()).renders.find(r => r.id === id)!;

test("Instagram URL validation", () => {
  assert.equal(parseInstagramUrl("https://www.instagram.com/reel/AbC123xyz/")?.kind, "reel");
  assert.equal(parseInstagramUrl("https://instagram.com/mad.quick")?.kind, "profile");
  for (const bad of ["", "hello", "https://evil.com/reel/AbC123xyz", "https://instagram.com.evil.com/x", "https://www.instagram.com/explore/", "javascript:alert(1)", "https://www.instagram.com/reel/"])
    assert.equal(parseInstagramUrl(bad), null, bad);
});

test("approval gate, invalidation and audit trail", async () => {
  const s = await createScript({ topic: "Testing", language: "english", duration: 15 });
  await assert.rejects(enqueueRender(s.id), /approval/);
  await assert.rejects(transition(s.id, "approve", 1), /Cannot approve/);
  await transition(s.id, "submit", 1, "editor@test");
  await assert.rejects(transition(s.id, "approve", 99), /changed/);
  const ok = await transition(s.id, "approve", 1, "boss@test");
  assert.doesNotThrow(() => assertRenderable(ok));
  await assert.rejects(editScript(s.id, ok.content, 7), /changed since/);
  const edited = await editScript(s.id, { ...ok.content, hook: "A new hook" }, 1);
  assert.equal(edited.status, "DRAFT");
  assert.equal(edited.version, 2);
  assert.equal(edited.approval, undefined);
  assert.equal(edited.history.length, 1);
  await assert.rejects(enqueueRender(s.id), /approval/);
  await assert.rejects(editScript(s.id, { ...edited.content, scenes: [{ ...edited.content.scenes[0], assetId: "nope" }] }), /asset/);
  await transition(s.id, "submit", 2);
  assert.equal((await transition(s.id, "reject", 2)).status, "REJECTED");
  await assert.rejects(enqueueRender(s.id), /approval/);
  const trail = (await repo.read()).audit.filter(a => a.scriptId === s.id);
  assert.deepEqual(trail.map(a => a.action), ["submit", "approve", "submit", "reject"]);
  assert.equal(trail[1].actor, "boss@test");
});

test("composition escapes user text; beats fill the duration and never cut measured audio", async () => {
  const s = await createScript({ topic: "<script>x</script>", language: "hinglish", duration: 30 });
  const list = beats(s.content);
  assert.ok(Math.abs(totalDuration(list) - 30) < 0.02);
  const html = compositionHtml(s.content, { brandName: "<b>", handle: "@a", accent: "red;}", font: "noto", captions: "reveal", brief: "" }, list, { total: 30 });
  assert.ok(!html.includes("<script>x"));
  const audio = list.map(() => 7);
  const timed = beats(s.content, audio);
  assert.ok(timed.every((b, i) => b.duration >= audio[i]));
  assert.ok(totalDuration(timed) > 30);
  timed.slice(1).forEach((b, i) => assert.ok(Math.abs(b.start - (timed[i].start + timed[i].duration)) < 0.02));
});

test("output validation rejects wrong size, duration and missing audio", () => {
  const good = { width: 1080, height: 1920, videoCodec: "h264", audioCodec: "aac", hasVideo: true, hasAudio: true, duration: 15, sizeBytes: 1 };
  const want = { width: 1080, height: 1920, duration: 15, audio: true };
  validateOutput(good, want);
  assert.throws(() => validateOutput({ ...good, hasAudio: false }, want), /audio is missing/);
  assert.throws(() => validateOutput({ ...good, duration: 9 }, want), /duration/);
  assert.throws(() => validateOutput({ ...good, width: 720 }, want), /size/);
});

test("a failed render records an error; duplicates reuse the job; an interrupted one is retried then abandoned", async () => {
  const s = await createScript({ topic: "Failure", language: "english", duration: 10 });
  await setNarration(s.id, "missing.wav", "missing.wav");
  await transition(s.id, "submit", 2); await transition(s.id, "approve", 2);
  const [job, again] = await Promise.all([enqueueRender(s.id), enqueueRender(s.id)]);
  assert.equal(job.id, again.id);
  assert.ok(await until(async () => (await get(job.id)).status === "failed"));
  assert.match((await get(job.id)).error!, /missing\.wav/);

  const base = await get(job.id);
  await repo.update(db => { db.renders.push({ ...base, id: "retry", status: "rendering", attempts: 1 }, { ...base, id: "gaveup", status: "rendering", attempts: 2 }); });
  await reconcile();
  assert.ok(await until(async () => (await get("retry")).status === "failed"));
  assert.equal((await get("retry")).attempts, 2);
  assert.match((await get("gaveup")).error!, /restart/);
});
