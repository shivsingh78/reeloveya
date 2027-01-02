/** Correcting a transcript: words, lines, search and replace, timing, versions, captions and one stretch heard again.
 *  Real project rules and jobs. STAND-IN: the speech model. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("transcript-editor");
const say = (words: string, from: number) => { const list = words.split(" "); return { start: from, end: from + list.length * 0.5, text: words, words: list.map((word, i) => ({ word, start: from + i * 0.5, end: from + i * 0.5 + 0.4, p: i === 1 ? 0.3 : 0.9 })) }; };
const whole = [say("मेसेज क्रियेट किया है।", 0.5), say("आप कस्टमर को भेजो", 3)];
const fake = path.join(dir, "fake-python"), slow = path.join(dir, "slow"), log = path.join(dir, "heard.log");
// A section is a shorter sound file: the stand-in answers with the words of a section, in its own time.
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) [ -f ${slow} ] && sleep 30; bytes=$(wc -c < "$2"); if [ $bytes -lt 150000 ]; then echo '${JSON.stringify([say("तुम ग्राहक को", 1)])}'; else echo '${JSON.stringify(whole)}'; fi; echo x >> ${log};; esac\n`); chmodSync(fake, 0o755);
env({ TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", AI_PROVIDER: "template", EDIT_MIN_FREE_MB: "0" }); process.env.REELOVEYA_DATA_DIR = dir;
const { repo } = await import("../../lib/store");
const { addMedia, createProject } = await import("../../lib/edit/service");
const { startJob, cancelJob } = await import("../../lib/edit/jobs");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { changeTranscript } = await import("../../lib/edit/transcript-service");
const { editTranscript } = await import("../../lib/edit/transcript-edit");
const { operations } = await import("../../lib/mcp/editor-schema");
const { planAt, latestVersion } = await import("../../lib/edit/versions");
const { romanise } = await import("../../lib/edit/sound");
const { stopJobs } = await import("../../lib/jobs/queue");
after(async () => { await stopJobs(); await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const me: any = { id: "u1", email: "a@test", role: "approver" };
const film = path.join(dir, "a.mp4");
execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=360x640:r=30:d=8", "-f", "lavfi", "-i", "sine=f=220:d=8", "-shortest", "-pix_fmt", "yuv420p", film]);
const job = async (id: string) => { for (let i = 0; i < 600; i++) { const j = (await repo.read()).editJobs.find(x => x.id === id)!; if (["completed", "failed", "cancelled"].includes(j.status)) return j; await new Promise(r => setTimeout(r, 100)); } throw new Error("timed out"); };
const state = async (id: string) => { const db = await repo.read(); return { db, analysis: db.editAnalyses.find(a => a.projectId === id)!, plan: planAt(db, id, latestVersion(db, id)) }; };
const said = (t: { segments: { text: string }[] }) => t.segments.map(s => s.text).join(" / ");
const shown = (p: { clips: { captions: { text: string }[] }[] }) => p.clips.flatMap(c => c.captions.map(q => q.text)).join(" ");
const cuts = (p: { clips: { id: string; start: number; end: number }[] }) => p.clips.map(c => [c.id, c.start, c.end]);
async function project() {
  const p = await createProject(me, { name: "t", language: "hi" });
  await addMedia(me, p.id, { name: "a.mp4", role: "raw", rights: true }, new Response(readFileSync(film)).body);
  assert.equal((await job((await startJob(me, p.id, "analyze", { timeline: true })).id)).status, "completed");
  await applyTimeline(me, p.id, 1, operations.parse([{ op: "captions", enabled: true }]), { source: "person" });
  const media = (await state(p.id)).analysis.mediaId;
  const change = async (body: object) => changeTranscript(me, p.id, { media, base: (await state(p.id)).analysis.revision ?? 0, ...body });
  return { id: p.id, media, change };
}

test("English business words read as English in Roman letters", () => {
  assert.equal("मेसेज क्रियेट कस्टमर एलिजिबल डायरेकली ब्रैंड जुवेलरी".split(" ").map(romanise).join(" "), "message create customer eligible directly brand jewellery");
});

test("word, line, added words and replace change what they name and keep other times", () => {
  const t: any = { status: "done", detail: "", segments: whole, warnings: [{ kind: "missing", start: 5.5, end: 7, note: "x" }] };
  const word = editTranscript(t, [{ op: "word", segment: 0, word: 1, text: "बनाया" }], 8);
  assert.equal(word.segments[0].words[1].word, "बनाया"); assert.deepEqual([word.segments[0].words[1].start, word.segments[0].words[1].p], [1, 1]);
  assert.equal(t.segments[0].words[1].word, "क्रियेट", "the input is not changed");
  const line = editTranscript(t, [{ op: "segment", segment: 0, text: "मेसेज अभी अभी क्रियेट किया है।" }], 8).segments[0];
  assert.deepEqual(line.words.filter(w => ["किया", "है।"].includes(w.word)).map(w => w.start), [1.5, 2], "the end of the line is not retimed");
  assert.ok(line.words.every((w, i) => !i || w.start >= line.words[i - 1].end - 0.001));
  const added = editTranscript(t, [{ op: "add", start: 5.6, end: 6.8, text: "धन्यवाद दोस्तों" }], 8);
  assert.equal(added.segments.length, 3); assert.equal(added.warnings!.length, 0, "the missing passage is no longer missing");
  assert.equal(said(editTranscript(t, [{ op: "replace", find: "है", with: "था" }], 8)), "मेसेज क्रियेट किया था। / आप कस्टमर को भेजो", "punctuation stays");
  assert.equal(editTranscript(t, [{ op: "replace", find: "कस्टमर को", with: "ग्राहक" }], 8).segments[1].words.length, 3);
  const timed = editTranscript(t, [{ op: "word", segment: 0, word: 0, start: 0.2, end: 0.95 }], 8);
  assert.deepEqual([timed.segments[0].start, timed.segments[0].words[0].end], [0.2, 0.95]);
  // Real times carry many decimals, and some words are very short: correcting the text must move neither.
  const odd: any = { status: "done", detail: "", segments: [{ start: 1.0000000000000002, end: 1.03, text: "a", words: [{ word: "a", start: 1.0000000000000002, end: 1.03 }] }] };
  const fixed = editTranscript(odd, [{ op: "word", segment: 0, word: 0, text: "b", start: 1, end: 1.03 }], 8).segments[0].words[0];
  assert.deepEqual([fixed.word, fixed.start, fixed.end], ["b", 1.0000000000000002, 1.03]);
  assert.throws(() => editTranscript(t, [{ op: "word", segment: 0, word: 0, end: 1.3 }], 8), /between its neighbours/);
  assert.throws(() => editTranscript(t, [{ op: "add", start: 1, end: 2, text: "a" }], 8), /already words/);
});

test("a correction reaches the captions without moving a clip, with undo, redo, history and stale edits refused", async () => {
  const p = await project();
  await applyTimeline(me, p.id, (await state(p.id)).plan.version, operations.parse([{ op: "split", at: 2.7, exact: true }]), { source: "person" });
  const first = await state(p.id);
  const r = await p.change({ ops: [{ op: "word", segment: 1, word: 1, text: "ग्राहक" }], captions: true });
  const now = await state(p.id);
  assert.ok(r.version && /ग्राहक/.test(shown(now.plan)) && !/customer/.test(shown(now.plan)), shown(now.plan));
  assert.deepEqual(cuts(now.plan), cuts(first.plan));
  assert.deepEqual(now.plan.clips[0].captions, first.plan.clips[0].captions, "lines outside the correction are untouched");
  assert.equal(now.analysis.unapplied, undefined);
  await assert.rejects(changeTranscript(me, p.id, { media: p.media, base: 0, action: "undo" }), /changed elsewhere/);
  await assert.rejects(changeTranscript({ ...me, id: "other" }, p.id, { media: p.media, base: 1, action: "undo" }), /not found/);
  await p.change({ action: "undo", captions: true });
  assert.match(shown((await state(p.id)).plan), /customer/);
  await p.change({ action: "redo", captions: true });
  assert.match(shown((await state(p.id)).plan), /ग्राहक/);
  await p.change({ ops: [{ op: "replace", find: "मेसेज", with: "पैगाम" }] });
  const kept = await state(p.id);
  assert.deepEqual(kept.analysis.unapplied && kept.analysis.unapplied[0], 0.5);
  assert.match(shown(kept.plan), /मेसेज/, "not asked to change captions");
  await p.change({ action: "apply", captions: true });
  assert.match(shown((await state(p.id)).plan), /पैगाम/);
  await p.change({ restore: 1 });
  assert.match(said((await state(p.id)).analysis.transcript), /मेसेज/);
  assert.equal((await state(p.id)).analysis.earlier!.length, 3);
});

test("one stretch is transcribed again; cancelling it changes nothing", async () => {
  const p = await project();
  await p.change({ ops: [{ op: "word", segment: 0, word: 0, text: "संदेश" }] });
  const before = await state(p.id);
  writeFileSync(slow, "");
  const section = { media: p.media, from: 3, to: 5 };
  const j = await startJob(me, p.id, "analyze", { section });
  await assert.rejects(changeTranscript(me, p.id, { media: p.media, base: 1, action: "undo" }), /being transcribed/);
  await new Promise(r => setTimeout(r, 1200));
  await cancelJob(me, j.id);
  assert.equal((await job(j.id)).status, "cancelled");
  await new Promise(r => setTimeout(r, 800));
  assert.deepEqual((await state(p.id)).analysis.transcript, before.analysis.transcript);
  assert.equal((await state(p.id)).analysis.revision, 1);
  rmSync(slow);
  assert.equal((await job((await startJob(me, p.id, "analyze", { section })).id)).status, "completed");
  const after_ = await state(p.id);
  assert.match(said(after_.analysis.transcript), /^संदेश क्रियेट किया है। \/ .*ग्राहक/, "the correction outside the stretch stays");
  const heard = after_.analysis.transcript.segments.flatMap(s => s.words).filter(w => w.word === "ग्राहक")[0];
  assert.ok(heard.start > 3 && heard.start < 5, `times are those of the whole recording: ${heard.start}`);
  assert.deepEqual(cuts(after_.plan), cuts(before.plan));
  assert.equal(after_.plan.version, before.plan.version);
  await assert.rejects(startJob(me, p.id, "analyze", { section: { media: p.media, from: 5, to: 4 } }), /half a second/);
  // A full analysis leaves corrected words alone.
  assert.equal((await job((await startJob(me, p.id, "analyze")).id)).status, "completed");
  assert.match(said((await state(p.id)).analysis.transcript), /^संदेश/);
  assert.ok(existsSync(log));
});
