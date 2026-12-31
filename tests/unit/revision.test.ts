/** Selection, feedback revisions and the LangGraph workflow on generated footage, with real rendering.
 *  MOCKED: the transcriber. No model is used (AI_PROVIDER unset), no reference and no paid provider. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("revision");
import { addMedia, createProject } from "../../lib/edit/service";
import { startJob } from "../../lib/edit/jobs";
import { act, view } from "../../lib/edit/workflow";
import { closeCheckpoints } from "../../lib/edit/checkpoints";
import { applyOps, parseFeedback } from "../../lib/edit/revise";
import { captionStates } from "../../lib/edit/render";
import { cutawaysFor, keyPhrase } from "../../lib/edit/context";
import { fitTarget, refine } from "../../lib/edit/select";
import { approve, planHash } from "../../lib/edit/versions";
import { reliability } from "../../lib/edit/transcribe";
import { validatePlan } from "../../lib/edit/plan";
import { planDuration } from "../../lib/edit/timeline";
import { mediaPath, projectDir } from "../../lib/edit/render";
import { sha256 } from "../../lib/edit/media";
import { repo } from "../../lib/store";
import { stopJobs } from "../../lib/jobs/queue";
import type { Principal } from "../../lib/auth";

const FFMPEG = "node_modules/ffmpeg-static/ffmpeg", FFPROBE = "node_modules/ffprobe-static/bin/linux/x64/ffprobe";
const clip = path.join(dir, "talk.mp4");
// Three spoken stretches (tone) separated by silence.
execFileSync(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=12", "-f", "lavfi", "-i",
  "sine=frequency=330:duration=12,volume=enable='between(t,3,4.5)+between(t,8,9.5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
const say = (from: number, text: string) => ({ start: from, end: from + text.split(" ").length * 0.4, text, words: text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 })) });
const fake = path.join(dir, "fake-python");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo '${JSON.stringify([say(0.2, "Number every invoice you send."), say(5, "It stops most payment disputes."), say(10, "Check them each week.")])}';; esac\n`);
chmodSync(fake, 0o755);
const set = () => { env({ TRANSCRIBE_PYTHON: fake }); process.env.REELOVEYA_DATA_DIR = dir; };
set();
after(async () => { await stopJobs(); await closeCheckpoints(); await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const who: Principal = { id: "alice", email: "a@test", role: "editor" }, other: Principal = { id: "bob", email: "b@test", role: "approver" };
let projectId = "";
const plans = async () => (await repo.read()).editPlans.filter(p => p.projectId === projectId).sort((a, b) => a.version - b.version);
const jobs = async () => (await repo.read()).editJobs.filter(j => j.projectId === projectId);
async function settle(status: string) {
  let v = await view(who, projectId);
  for (let i = 0; i < 1500 && v.status !== status; i++) { await new Promise(r => setTimeout(r, 100)); v = await view(who, projectId); }
  assert.equal(v.status, status, v.error);
  return v;
}
const probe = (file: string) => JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_entries", "stream=codec_name,width,height:format=duration", "-of", "json", file]).toString());

// ---- pure logic ----
const media: any = { id: "m", projectId: "p", role: "raw", name: "m", probe: { duration: 60, width: 1920, height: 1080, hasAudio: true } };
const analysisOf = (segments: any[]): any => ({ id: "a", transcript: { status: "done", segments }, silences: [], scenes: [] });

test("false starts, repeated takes, stutters and fillers are dropped; meaning is kept", () => {
  const segments = [say(0, "So today we will talk about"), say(3, "sorry let me start again."), say(6, "Number every invoice you send."), say(9, "Number every invoice you send to clients."), say(14, "It um stops the the disputes.")];
  segments[4].words[4].start += 0.2; // a hesitation before the doubled word
  const source = { media, analysis: analysisOf(segments) };
  const { units, dropped } = refine([{ id: "s1", mediaId: "m", start: 0, end: 17, text: "" }], [source]);
  assert.deepEqual(dropped.map(d => d.reason).sort(), ["false start", "false start", "filler", "repeated", "repeated"]);
  const text = units.map(u => u.text).join(" ");
  assert.match(text, /invoice you send to clients/);
  assert.doesNotMatch(text, /sorry|\bum\b|the the|talk about/);
});

test("a target length keeps an opening and the relevant parts, in their original order", () => {
  const segments = ["Hello there friends.", "How do you stop invoice disputes?", "The weather was nice.", "Number every invoice.", "My chair is blue."].map((t, i) => say(i * 4, t));
  const units = segments.map((s, i) => ({ id: `s${i}`, mediaId: "m", start: s.start, end: s.start + 3, text: s.text }));
  const kept = fitTarget(units, [{ media, analysis: analysisOf(segments) }], "invoice advice for small businesses", 6);
  assert.deepEqual(kept.map(u => u.id), ["s1", "s3"]);
});

test("an English-only model on other speech is recognised and its words discarded", () => {
  const t: any = { status: "done", model: "small.en", detail: "", segments: [say(30, "made up words here")] };
  assert.equal(reliability(t, [], 50).status, "unreliable");
  assert.equal(reliability(t, [[0, 29], [32, 50]], 50).status, "done");
});

test("feedback is read into typed changes, and what is not understood is reported", () => {
  const { ops, unread } = parseFeedback('Remove clip 2 and 3, make captions bigger. No zoom; move clip 4 to the start and add brand "Acme". Cut the first 2 seconds, 1.1x, make it warmer, paint it purple', 40);
  assert.deepEqual(ops.map(o => o.op), ["removeClips", "captions", "zoom", "move", "brand", "cutRange", "speed", "color"]);
  assert.deepEqual((ops[0] as any).clips, ["c2", "c3"]);
  assert.deepEqual(unread, ["paint it purple"]);
});

test("a revision changes only what was asked", () => {
  const clipAt = (id: string, start: number) => ({ id, mediaId: "m", start, end: start + 4, framing: "fit" as const, cropX: 0.5, zoom: "none" as const, transition: { type: "cut" as const, duration: 0 }, captions: [{ start: start + 1, end: start + 2, text: `line ${id}` }] });
  const body: any = { projectId: "p", aspect: "9:16", sources: ["m"], clips: [clipAt("c1", 0), clipAt("c2", 10), clipAt("c3", 20)], captions: { enabled: true, position: "bottom", size: "medium" }, audio: { keepOriginal: true }, removed: [], limitations: [], provenance: { references: [], analyses: [] } };
  const source = [{ media, analysis: analysisOf([]) }];
  const { body: after } = applyOps(body, [{ op: "cutRange", from: 5, to: 6 }], source);
  assert.deepEqual(after.clips[0], body.clips[0]);
  assert.deepEqual(after.clips.at(-1), body.clips[2]);
  assert.deepEqual(after.clips.map(c => [c.id, c.start, c.end]), [["c1", 0, 4], ["c2", 10, 11], ["c4", 12, 14], ["c3", 20, 24]]);
  validatePlan(after, "p", [media]);
  assert.equal(body.clips.length, 3, "the input is not modified");
  assert.throws(() => applyOps(body, [{ op: "removeClips", clips: ["c9"] }], source), /no clip 9/);
  assert.throws(() => applyOps(body, [{ op: "removeClips", clips: ["c1", "c2", "c3"] }], source), /every clip/);
});

// ---- workflow with real rendering ----
test("raw footage to preview through the graph, with no reference and no model", async () => {
  set();
  projectId = (await createProject(who, { name: "Flow", aspect: "9:16", context: "invoicing tips", brand: "Acme" })).id;
  await addMedia(who, projectId, { name: "talk.mp4", role: "raw", rights: true }, new Blob([readFileSync(clip)]).stream());
  await assert.rejects(act(other, projectId, { action: "start" }), /not found/);
  await assert.rejects(view(other, projectId), /not found/);
  await Promise.all([act(who, projectId, { action: "start" }), act(who, projectId, { action: "start" })]);
  const v = await settle("awaiting_approval");
  assert.equal(v.version, 1);
  assert.deepEqual((await jobs()).map(j => j.kind), ["analyze", "plan", "preview"], "no step ran twice");
  const [plan] = await plans();
  assert.equal(plan.clips.length, 3);
  assert.equal(plan.brand, "Acme");
});

test("consecutive revisions build on each other, keep earlier versions and survive a restart", async () => {
  const first = structuredClone((await plans())[0]);
  await act(who, projectId, { action: "changes", feedback: "remove clip 2 and make captions bigger", version: 1 });
  await settle("awaiting_approval");
  // A restart: the in-memory saver is gone and the graph is reloaded from disk.
  await closeCheckpoints();
  assert.equal((await view(who, projectId)).status, "awaiting_approval");
  await assert.rejects(act(who, projectId, { action: "changes", feedback: "no zoom", version: 1 }), /not the latest/);
  await act(who, projectId, { action: "changes", feedback: "speed up 1.25x, warmer", version: 2 });
  await settle("awaiting_approval");
  const all = await plans();
  assert.equal(all.length, 3);
  assert.deepEqual(all[0], first, "version 1 is untouched");
  assert.deepEqual(all[1].clips, [{ ...first.clips[0] }, { ...first.clips[2] }]);
  assert.deepEqual([all[1].parentVersion, all[2].parentVersion], [1, 2]);
  assert.equal(all[2].captions.size, "large", "the earlier change is kept");
  assert.equal(all[2].color, "warm");
  assert.ok(planDuration(all[2].clips) < planDuration(all[1].clips) * 0.85);
  assert.equal((await jobs()).filter(j => j.kind === "analyze").length, 1, "analysis is reused");

  await act(who, projectId, { action: "changes", feedback: "make it purple", version: 3 });
  const v = await settle("awaiting_approval");
  assert.match(v.error!, /Nothing was changed/);
  assert.equal((await plans()).length, 3);

  await act(who, projectId, { action: "changes", feedback: "go back to version 1", version: 3 });
  await settle("awaiting_approval");
  const undone = (await plans())[3];
  assert.equal(planHash(undone), planHash((await plans())[0]));
});

test("approving the rough cut composes the edit; only the exact approved edit is exported, in full HD", async () => {
  await assert.rejects(startJob(who, projectId, "export", 4), /approved/);
  await assert.rejects(approve(other, projectId, 4), /not found/);
  await act(who, projectId, { action: "approve", version: 4 });
  let v = await settle("awaiting_approval");
  assert.deepEqual([v.version, v.stage], [5, "edit"]);
  // Approving the rough cut never allows an export.
  await assert.rejects(startJob(who, projectId, "export", 4), /approved/);
  await assert.rejects(startJob(who, projectId, "export", 5), /approved/);
  const composed = (await plans())[4];
  assert.equal(composed.parentVersion, 4);
  assert.ok(composed.captions.enabled && composed.clips.every(c => c.scene) && composed.clips.at(-1)!.tail! > 0);
  await act(who, projectId, { action: "approve", version: 5 });
  await settle("exported");
  const job = (await jobs()).find(j => j.kind === "export")!;
  const out = probe(path.join(projectDir(projectId), "exports", job.file!));
  assert.deepEqual([out.streams[0].codec_name, out.streams[0].width, out.streams[0].height, out.streams[1].codec_name], ["h264", 1080, 1920, "aac"]);
  assert.ok(Math.abs(Number(out.format.duration) - planDuration(composed.clips)) < 0.1);
  assert.ok(Math.abs(job.info!.loudness! + 14) < 3, `loudness ${job.info!.loudness}`);
  await assert.rejects(startJob(who, projectId, "export", 1), /approved/);

  // A change to one scene re-renders only what it touches, and the approval no longer counts.
  await act(who, projectId, { action: "changes", feedback: "add a visual to scene 2", version: 5 });
  v = await settle("awaiting_approval");
  assert.equal(v.error, undefined);
  const preview = (await jobs()).find(j => j.kind === "preview" && j.planVersion === 6)!;
  assert.equal(preview.info!.reusedClips, composed.clips.length - 1);
  assert.equal((await repo.read()).editProjects.find(p => p.id === projectId)!.approval, undefined);
  await assert.rejects(startJob(who, projectId, "export", 6), /approved/);
  const source = (await repo.read()).editMedia[0];
  assert.equal(await sha256(mediaPath(source)), source.sha256);
});

test("a failing render is tried twice, pauses with its reason, and can be retried or cancelled", async () => {
  const media = (await repo.read()).editMedia[0], file = mediaPath(media), bytes = readFileSync(file);
  chmodSync(file, 0o644); writeFileSync(file, Buffer.concat([bytes, Buffer.from("x")]));
  await act(who, projectId, { action: "changes", feedback: "cooler", version: 6 });
  const paused = await settle("paused");
  assert.match(paused.error!, /changed/);
  assert.equal((await jobs()).filter(j => j.kind === "preview" && j.planVersion === 7 && j.status === "failed").length, 2);
  writeFileSync(file, bytes);
  await act(who, projectId, { action: "retry" });
  await settle("awaiting_approval");
  await act(who, projectId, { action: "cancel" });
  await settle("cancelled");
  assert.equal((await plans()).length, 7, "cancelling keeps every revision");
});

test("word captions follow the measured words, and edited text is spread evenly", () => {
  const c: any = { start: 10, end: 14, captions: [{ start: 10.2, end: 12, text: "हर महीने 5 लाख", words: [10.2, 10.5, 11.1, 11.4].map((s, i) => ({ start: s, end: s + 0.2, word: ["हर", "महीने", "5", "लाख"][i] })) }] };
  const { states } = captionStates(c, "word");
  assert.deepEqual(states.map(s => [s.art.active, Math.round(s.start * 10) / 10]), [[0, 0.2], [1, 0.5], [2, 1.1], [3, 1.4]]);
  c.captions[0].text = "हर साल";
  assert.deepEqual(captionStates(c, "word").states.map(s => Math.round(s.start * 10) / 10), [0.2, 1.1]);
});

test("callouts are only words that were said, and B-roll only an upload whose name was spoken", () => {
  const words = (t: string, from: number) => t.split(" ").map((word, i) => ({ word, start: from + i * 0.5, end: from + i * 0.5 + 0.3 }));
  assert.equal(keyPhrase(words("हमने 5 लाख कमाए Instagram से", 0))?.text, "5 लाख");
  assert.equal(keyPhrase(words("nothing special here at all", 0)), undefined);
  const clipOf = (start: number, text: string): any => ({ start, end: start + 8, captions: [{ start, end: start + 8, text, words: words(text, start + 3) }] });
  const asset: any = { id: "b", name: "packaging-box.jpg", probe: { duration: 0 } };
  const { cuts, unused } = cutawaysFor([clipOf(0, "our packaging is new"), clipOf(8, "packaging again")], [asset]);
  assert.deepEqual([cuts[0]?.mediaId, cuts[0]?.start, cuts[1]], ["b", 3.5, undefined]);
  assert.deepEqual(unused, []);
});

test("B-roll renders over the picture, unchanged clips are reused, and analysis is not repeated", async () => {
  set();
  const id = (await createProject(who, { name: "Broll", aspect: "9:16" })).id;
  const red = path.join(dir, "packaging.png");
  execFileSync(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=400x400", "-frames:v", "1", red]);
  const stream = (f: string) => new Blob([readFileSync(f)]).stream();
  await addMedia(who, id, { name: "talk.mp4", role: "raw", rights: true }, stream(clip));
  await addMedia(who, id, { name: "packaging.png", role: "broll", rights: true }, stream(red));
  await assert.rejects(addMedia(who, id, { name: "x.png", role: "raw", rights: true }, stream(red)), /Allowed file types/);
  const done = async () => {
    for (let i = 0; i < 1500; i++) { const v = await view(who, id); if (v.status === "awaiting_approval") return v; if (v.status === "paused") assert.fail(v.error); await new Promise(r => setTimeout(r, 100)); }
    assert.fail("did not finish");
  };
  const previewOf = async (version: number) => (await repo.read()).editJobs.find(j => j.projectId === id && j.kind === "preview" && j.planVersion === version)!;
  await act(who, id, { action: "start" });
  await done();
  await act(who, id, { action: "changes", feedback: 'add b-roll "packaging" to clip 2', version: 1 });
  await done();
  const second = await previewOf(2);
  assert.equal(second.info!.reusedClips, 2, "only the changed clip was rendered again");
  const file = path.join(projectDir(id), "previews", second.file!);
  const plan = (await repo.read()).editPlans.find(p => p.projectId === id && p.version === 2)!;
  const at = planDuration([plan.clips[0]]) + 0.8;
  const rgb = execFileSync(FFMPEG, ["-v", "error", "-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "crop=2:2:270:300,format=rgb24", "-f", "rawvideo", "-"]);
  assert.ok(rgb[0] > 180 && rgb[1] < 70 && rgb[2] < 70, `B-roll fills the frame (${rgb[0]},${rgb[1]},${rgb[2]})`);
  await act(who, id, { action: "changes", feedback: "remove b-roll", version: 2 });
  await done();
  assert.equal((await previewOf(3)).info!.reusedClips, 3);
  assert.equal((await repo.read()).editJobs.filter(j => j.projectId === id && j.kind === "analyze").length, 1);
});
