/** The Phase 0 defects that only show in the running pipeline. Real FFmpeg and HyperFrames on generated footage.
 *  MOCKED: the language model, which is stopped and started on purpose, and the transcriber, which logs its arguments. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("pipeline");
import { startMockOllama } from "../mock-ollama.mjs";
import { startJob } from "../../lib/edit/jobs";
import { loudnessOf } from "../../lib/edit/render";
import { measurePanels } from "../../lib/edit/critic";
import { addMedia, createProject, projectDetail } from "../../lib/edit/service";
import { act, view } from "../../lib/edit/workflow";
import { planBody } from "../../lib/edit/plan";
import { projectDir } from "../../lib/edit/render";
import { repo } from "../../lib/store";
import { stopJobs } from "../../lib/jobs/queue";
import type { Principal } from "../../lib/auth";
import type { EditJob } from "../../lib/edit/types";

const alice: Principal = { id: "alice", email: "a@test", role: "editor" };
const talk = path.join(dir, "talk.mp4"), calls = path.join(dir, "calls.txt"), fake = path.join(dir, "fake-python");
// Quiet noise that swells like speech: loud peaks over a low average is what one levelling pass gets wrong.
execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=9", "-f", "lavfi", "-i", "anoisesrc=color=pink:d=9:a=0.12,volume='0.15+0.85*pow(abs(sin(2*PI*1.7*t)),6)':eval=frame",
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", talk]);
const say = (text: string, from: number) => { const words = text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.35 })); return { start: from, end: words.at(-1)!.end, text, words }; };
writeFileSync(fake, `#!/bin/sh\necho "$@" >> '${calls}'\necho '${JSON.stringify([say("पहले soil check करो फिर", 0.1), say("ग्रीन लीफ के pots में water दो", 3.1), say("अब sunlight में रख दो", 6.3)])}'\n`);
chmodSync(fake, 0o755);
let down = false;
const mock = await startMockOllama({ behave: (body: any) => {
  if (down) return { drop: true };
  if (!Object.keys(body.format.properties).includes("beats")) return {};
  const beats = [...body.messages[1].content.matchAll(/"n":(\d+)/g)].map((m, i) => ({ n: Number(m[1]), template: i % 2 ? "talk" : "checklist", title: "Soil care", items: ["Soil check", "Water", "Sunlight", "Pots"], highlight: "", picture: "", file: "", fullScreen: false }));
  return { text: JSON.stringify({ beats }) };
} } as any);
const set = (vars: Record<string, string> = {}) => { env({ TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url, ...vars }); process.env.REELOVEYA_DATA_DIR = dir; };
set();
after(async () => { await stopJobs(); await repo.close(); await mock.close(); rmSync(dir, { recursive: true, force: true }); });

const project = async (extra: object = {}) => {
  const p = await createProject(alice, { name: "Test", ...extra });
  await addMedia(alice, p.id, { name: "talk.mp4", role: "raw", rights: true }, new Response(readFileSync(talk)).body);
  return p.id;
};
const wait = async <T>(fn: () => Promise<T | undefined | false>): Promise<T> => { for (let i = 0; i < 900; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } throw new Error("timed out"); };
const analysed = async (id: string) => {
  const job = await startJob(alice, id, "analyze");
  const done: EditJob = await wait(async () => { const j = (await repo.read()).editJobs.find(x => x.id === job.id)!; return j.status !== "queued" && j.status !== "running" && j; });
  assert.equal(done.status, "completed", done.error);
  return (await repo.read()).editAnalyses.find(a => a.projectId === id)!;
};
const heard = () => existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(l => l.includes("transcribe.py")) : [];

test("Hindi footage with an English-only model is stopped before any work, with what to do", async () => {
  set({ TRANSCRIBE_MODEL: "small.en" });
  const id = await project({ language: "hi" });
  assert.match((await projectDetail(alice, id)).capabilities.transcription.detail, /only knows English/);
  await assert.rejects(startJob(alice, id, "analyze"), /only knows English.*TRANSCRIBE_MODEL.*Nothing was analysed/);
  assert.equal((await repo.read()).editJobs.length, 0);
  set();
});

test("a transcript is reused only for the same language and names, and names are spelled as typed", async () => {
  const auto = await analysed(await project());
  assert.equal(heard().length, 1);
  // The same recording in a Hindi project once took over the transcript made without a language.
  const hindi = await analysed(await project({ language: "hi" }));
  assert.equal(heard().length, 2);
  assert.deepEqual([auto.transcript.language, hindi.transcript.language], ["", "hi"]);
  await analysed(await project({ language: "hi" }));
  assert.equal(heard().length, 2, "the same language and names are not heard again");
  const named = await analysed(await project({ language: "hi", brand: "Green Leaf" }));
  assert.match(heard()[2], /stand-in \d+ hi$/, "names are not given to the speech model as a hint");
  assert.equal(named.transcript.vocabulary, "Green Leaf");
  assert.match(named.transcript.segments[1].text, /^Green Leaf के pots/);
  assert.equal(named.transcript.fixes![0].heard, "ग्रीन लीफ");
});

test("an old analysis of the same recording is measured again, without hearing the words again", async () => {
  // The app once copied the oldest analysis it had. That one was made before faces were looked for, so the speaker was shown small.
  await repo.update(db => { db.editAnalyses = db.editAnalyses.map(a => ({ ...a, pauses: undefined, subject: undefined, subjectNote: undefined, createdAt: "2020-01-01T00:00:00.000Z" })); });
  const before = heard().length, fresh = await analysed(await project({ language: "hi" }));
  assert.ok(fresh.pauses && fresh.subjectNote && fresh.createdAt > "2021");
  assert.equal(fresh.transcript.language, "hi");
  assert.equal(heard().length, before, "the transcript was still right, so it was kept");
});

test("a stopped model is shown on the plan, the review runs on each preview, and the model can be asked again", async () => {
  const id = await project({ language: "hi", brand: "Green Leaf", instructions: "Label the steps" });
  const ready = (stage: string, after = 0) => wait(async () => { const v = await view(alice, id); if (v.status === "paused") throw new Error(v.error); return v.status === "awaiting_approval" && v.stage === stage && v.version! > after && v; });
  const plan = async (version: number) => (await repo.read()).editPlans.find(p => p.projectId === id && p.version === version)!;
  const preview = async (version: number) => (await repo.read()).editJobs.find(j => j.projectId === id && j.kind === "preview" && j.planVersion === version)!;
  down = true;
  await act(alice, id, { action: "start" });
  const rough = await ready("rough");
  assert.equal((await plan(rough.version!)).ai!.failures.length, 1);
  assert.match((await plan(rough.version!)).limitations[0], /local model failed/);
  assert.ok(Array.isArray((await preview(rough.version!)).info!.findings));

  await act(alice, id, { action: "approve", version: rough.version });
  const first = await ready("edit"), made = await plan(first.version!);
  assert.equal(made.planner.source, "fallback");
  assert.equal(made.ai!.fallback.length, made.clips.length);
  assert.match(made.limitations[0], /Rules chose every scene, not a model/);
  const info = (await preview(first.version!)).info!;
  assert.equal(info.findings!.filter(f => f.code === "rule-made").length, made.clips.length);
  assert.ok(info.score! < 100);

  // A small change on top must not hide that rules made the rest. The changed scene is the person's now.
  const { carried } = await import("../../lib/edit/jobs");
  const changed = structuredClone(planBody(made));
  changed.clips[0].scene = { ...changed.clips[0].scene!, template: "callout", title: "Soil" };
  assert.deepEqual(carried(made, changed)!.fallback, made.ai!.fallback.slice(1));

  down = false;
  await act(alice, id, { action: "recompose", version: first.version });
  const second = await ready("edit", first.version), again = await plan(second.version!);
  assert.equal(again.planner.source, "ollama");
  assert.equal(again.parentVersion, rough.version);
  assert.ok(again.ai!.accepted > 0);
  assert.ok(mock.requests.some((r: any) => r.messages && JSON.stringify(r.messages).includes("Label the steps") && Object.keys(r.format.properties).includes("beats")));

  // What was drawn, not what was planned: panels hold something early on, and the sound is at the target.
  const file = path.join(projectDir(id), "previews", (await preview(second.version!)).file!);
  const panels = await measurePanels(file, planBody(again));
  assert.ok(panels.length > 0 && panels.every(p => p.detail > 4), JSON.stringify(panels));
  const loud = await loudnessOf(file);
  assert.ok(Math.abs(loud + 14) <= 0.5, `${loud} LUFS`);
});
