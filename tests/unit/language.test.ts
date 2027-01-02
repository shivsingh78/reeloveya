/** Changing the language of a project that already exists. Real project rules and jobs. STAND-IN: the speech model, which
 *  answers in Devanagari for Hindi and in English for English, as the real one did on the same recording. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("language");
const hindi = "आप एक message से customers तक पहुँच सकते हैं".split(" "), english = "You can reach customers with one single message".split(" ");
const said = (list: string[]) => JSON.stringify([{ start: 0.2, end: 0.2 + list.length * 0.4, text: list.join(" "), words: list.map((word, i) => ({ word, start: 0.2 + i * 0.4, end: 0.55 + i * 0.4, p: 0.9 })) }]);
const fake = path.join(dir, "fake-python"), log = path.join(dir, "heard.log");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo "$5" >> ${log}; if [ "$5" = hi ]; then echo '${said(hindi)}'; else echo '${said(english)}'; fi;; esac\n`); chmodSync(fake, 0o755);
env({ TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", AI_PROVIDER: "template", EDIT_MIN_FREE_MB: "0", MCP_ENABLED: "true" }); process.env.REELOVEYA_DATA_DIR = dir;
const { repo } = await import("../../lib/store");
const { addMedia, createProject, updateBrief, owned } = await import("../../lib/edit/service");
const { startJob } = await import("../../lib/edit/jobs");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { operations } = await import("../../lib/mcp/editor-schema");
const { planAt, latestVersion } = await import("../../lib/edit/versions");
const { mediaPath } = await import("../../lib/edit/render");
const { stopJobs } = await import("../../lib/jobs/queue");
after(async () => { await stopJobs(); await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const me: any = { id: "u1", email: "a@test", role: "approver" };
const film = path.join(dir, "a.mp4");
execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=360x640:r=30:d=5", "-f", "lavfi", "-i", "sine=f=220:d=5", "-shortest", "-pix_fmt", "yuv420p", film]);
const finished = async (id: string) => { for (let i = 0; i < 600; i++) { const j = (await repo.read()).editJobs.find(x => x.id === id)!; if (["completed", "failed", "cancelled"].includes(j.status)) return j; await new Promise(r => setTimeout(r, 100)); } throw new Error("timed out"); };
const analyse = async (id: string) => { const j = await finished((await startJob(me, id, "analyze", { timeline: true })).id); assert.equal(j.status, "completed", j.error); };
const state = async (id: string) => { const db = await repo.read(); return { db, project: owned(db, me, id), plan: planAt(db, id, latestVersion(db, id)), analysis: db.editAnalyses.find(a => a.projectId === id)! }; };
const text = (p: { clips: { captions: { text: string }[] }[] }) => p.clips.flatMap(c => c.captions.map(q => q.text)).join(" ");
const times = (p: { clips: { start: number; end: number; captions: { start: number; end: number }[] }[] }) => p.clips.map(c => [c.start, c.end, c.captions.map(q => [q.start, q.end])]);
const go = async (id: string, ...ops: any[]) => applyTimeline(me, id, (await state(id)).plan.version, operations.parse(ops), { source: "person" } as any);
const heard = () => readFileSync(log, "utf8").trim().split("\n");

test("an existing project changes language, is transcribed again without a new upload, and keeps its edits and history", async () => {
  const p = await createProject(me, { name: "a", language: "en", brand: "MyVenus", context: "Jewellery", instructions: "Fast" });
  await addMedia(me, p.id, { name: "a.mp4", role: "raw", rights: true }, new Response(readFileSync(film)).body);
  await analyse(p.id);
  assert.equal(text((await state(p.id)).plan), english.join(" "));
  await go(p.id, { op: "captions", enabled: true }, { op: "split", at: 2.6 }, { op: "zoom", value: "slow" });
  const before = await state(p.id), media = before.db.editMedia.find(m => m.projectId === p.id)!, bytes = readFileSync(mediaPath(media));

  await updateBrief(me, p.id, { language: "hi" });
  const after = await state(p.id);
  assert.deepEqual([after.project.language, after.project.brand, after.project.context, after.project.instructions], ["hi", "MyVenus", "Jewellery", "Fast"], "only the language changed");
  assert.equal(after.plan.version, before.plan.version, "changing the setting touches no version");
  await assert.rejects(updateBrief(me, p.id, { language: "xx" }), /Unknown language/);
  await assert.rejects(updateBrief({ ...me, id: "other" }, p.id, { language: "en" }), /not found/);

  await analyse(p.id);
  const again = await state(p.id);
  assert.deepEqual(heard(), ["en", "hi"]);
  assert.equal(again.analysis.transcript.segments[0].words[0].word, "आप");
  assert.equal(again.analysis.earlier![0].segments[0].words[0].word, "You", "the replaced words are kept");
  assert.equal(again.plan.version, before.plan.version, "transcribing again changes no timeline");
  assert.ok(bytes.equals(readFileSync(mediaPath(media))));

  const r = await go(p.id, { op: "captions_from_transcript" });
  const taken = (await state(p.id)).plan;
  assert.match(text(taken), /आप .*message/);
  assert.match(r.changes[0], /latest transcript/);
  assert.deepEqual(taken.clips.map(c => [c.id, c.start, c.end, c.zoom, c.keyframes?.length]), before.plan.clips.map(c => [c.id, c.start, c.end, c.zoom, c.keyframes?.length]), "no clip moved or lost");
  assert.equal(text(planAt((await state(p.id)).db, p.id, before.plan.version)), text(before.plan), "the earlier version is as it was");

  await go(p.id, { op: "caption_script", script: "roman" });
  const roman = (await state(p.id)).plan;
  assert.ok(!/[ऀ-ॿ]/.test(text(roman)) && /aap ek message se/i.test(text(roman)), text(roman));
  assert.deepEqual(times(roman), times(taken), "no time changed");
  assert.equal((await state(p.id)).project.captionScript, "roman");
  await go(p.id, { op: "caption_script", script: "devanagari" });
  assert.equal(text((await state(p.id)).plan), text(taken), "and back again");
  assert.deepEqual(heard(), ["en", "hi"], "changing the letters transcribed nothing");
  await go(p.id, { op: "undo" });
  assert.equal(text((await state(p.id)).plan), text(roman));
});

test("a line corrected by hand stays through both", async () => {
  const p = await createProject(me, { name: "b", language: "hi-en" });
  await addMedia(me, p.id, { name: "a.mp4", role: "raw", rights: true }, new Response(readFileSync(film)).body);
  await analyse(p.id);
  const first = await state(p.id);
  assert.ok(!/[ऀ-ॿ]/.test(text(first.plan)), "Hinglish starts in Roman letters: " + text(first.plan));
  assert.equal(heard().at(-1), "hi", "the model is told Hindi");
  await go(p.id, { op: "captions", enabled: true }, { op: "caption_edit", clip: first.plan.clips[0].id, line: 1, text: "Hello dosto" });
  await go(p.id, { op: "captions_from_transcript" }).catch(e => assert.match(e.message, /change nothing/));
  await go(p.id, { op: "caption_script", script: "devanagari" });
  const now = (await state(p.id)).plan.clips[0].captions;
  assert.equal(now[0].text, "Hello dosto", "a typed line is not turned into something else");
});
