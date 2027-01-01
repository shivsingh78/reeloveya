/** Batches with real FFmpeg and HyperFrames on short generated footage. MOCKED: the transcriber. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("batch");
import { actBatch, createBatch, listBatches, nudge, shortOf, viewBatch } from "../../lib/edit/batch";
import { applyTimeline } from "../../lib/edit/live-timeline";
import { createClient, clientDetail, changeClient } from "../../lib/edit/memory";
import { mediaPath } from "../../lib/edit/render";
import { addMedia } from "../../lib/edit/service";
import { repo } from "../../lib/store";
import { stopJobs } from "../../lib/jobs/queue";
import type { Principal } from "../../lib/auth";

const alice: Principal = { id: "alice", email: "a@test", role: "editor" }, bob: Principal = { ...alice, id: "bob" };
const fake = path.join(dir, "fake-python"), film = (name: string, hz: number) => { const f = path.join(dir, name); execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=360x640:r=30:d=4", "-f", "lavfi", "-i", `sine=frequency=${hz}:duration=4`, "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", f]); return f; };
const words = "Water your plants every single morning please".split(" ").map((word, i) => ({ word, start: 0.2 + i * 0.5, end: 0.6 + i * 0.5 }));
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo '${JSON.stringify([{ start: 0.2, end: 3.6, text: words.map(w => w.word).join(" "), words }])}';; esac\n`); chmodSync(fake, 0o755);
env({ TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", AI_PROVIDER: "template", EDIT_MIN_FREE_MB: "0" }); process.env.REELOVEYA_DATA_DIR = dir;
after(async () => { await stopJobs(); await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const add = async (batch: string, file: string) => {
  const i = await actBatch(alice, batch, { action: "add", name: path.basename(file), key: file }) as { id: string; projectId: string };
  await addMedia(alice, i.projectId, { name: path.basename(file), role: "raw", rights: true }, new Response(readFileSync(file)).body);
  return i;
};
type View = Awaited<ReturnType<typeof viewBatch>>;
const until = async (id: string, ok: (v: View) => boolean, seconds = 100) => { for (const end = Date.now() + seconds * 1000; ;) { const v = await viewBatch(alice, id); if (ok(v)) return v; if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v.items.map(i => [i.name, i.status, i.step, i.error]))}`); await new Promise(r => setTimeout(r, 100)); } };
const still = (v: View) => !v.open, by = (v: View, name: string) => v.items.find(i => i.name === name)!;
const exports_ = async () => (await repo.read()).editJobs.filter(j => j.kind === "export").length;

test("one broken video does not stop the others, nothing is exported unasked, and only the version that was watched is approved", async () => {
  const c = await createClient(alice, { name: "Shop" });
  await changeClient(alice, c.id, { action: "save", base: 0, rules: { captions: { position: "top" } } });
  const b = await createBatch(alice, { name: "Week 1", clientId: c.id, language: "en" });
  await actBatch(alice, b.id, { action: "pause" });
  const good = await add(b.id, film("good.mp4", 300)), bad = await add(b.id, film("bad.mp4", 400)), late = await add(b.id, film("late.mp4", 500));
  assert.equal((await actBatch(alice, b.id, { action: "add", name: "good.mp4", key: path.join(dir, "good.mp4") }) as { id: string }).id, good.id, "the same file twice is one video");
  const m = (await repo.read()).editMedia.find(x => x.projectId === bad.projectId)!;
  chmodSync(mediaPath(m), 0o644); writeFileSync(mediaPath(m), "broken");
  await nudge();
  assert.equal((await repo.read()).editJobs.length, 0, "a paused batch starts nothing");
  await actBatch(alice, b.id, { action: "resume" });
  const v = await until(b.id, still);
  assert.deepEqual(v.items.map(i => [i.name, ["review", "check"].includes(i.status) ? "done" : i.status]), [["good", "done"], ["bad", "failed"], ["late", "done"]]);
  assert.ok(by(v, "bad").error && by(v, "good").preview?.current);
  const db = await repo.read();
  assert.equal(db.editJobs.filter(j => j.projectId === bad.projectId).length, 2, "a failure is tried once more, then left");
  assert.equal(db.editPlans.findLast(p => p.projectId === good.projectId)!.captions.position, "top", "the client's style is used");
  assert.ok(db.editJobs.filter(j => j.kind === "preview").length >= 2 && await exports_() === 0 && !db.editProjects.some(p => p.approval));

  // Changed in the editor after the batch was done: the gallery notices, and the old version cannot be approved.
  const shown = by(v, "late");
  await applyTimeline(alice, late.projectId, shown.version!, [{ op: "color", preset: "warm" } as never], { source: "person" });
  const moved = await viewBatch(alice, b.id);
  assert.equal(by(moved, "late").status, "changed");
  const tried = await actBatch(alice, b.id, { action: "approve", items: [{ id: late.id, version: shown.version }, { id: good.id, version: by(v, "good").version }] }) as View & { problems: string[] };
  assert.match(tried.problems.join(), /late: has changed since you looked/);
  const done = await until(b.id, still);
  assert.deepEqual([by(done, "good").status, await exports_()], ["exported", 1]);

  // One correction, kept for the client, is a new version with its own preview and no approval.
  await actBatch(alice, b.id, { action: "change", item: good.id, text: "captions bigger", keep: "style" });
  const again = await until(b.id, still);
  assert.ok(["review", "check"].includes(by(again, "good").status) && by(again, "good").version! > by(done, "good").version!);
  assert.equal((await clientDetail(alice, c.id)).styles[0].rules.captions?.size, "large");
  assert.equal(await exports_(), 1);

  for (const f of [viewBatch(bob, b.id), actBatch(bob, b.id, { action: "cancel" }), createBatch(bob, { name: "x", clientId: c.id })]) await assert.rejects(f, /not found/);
  assert.deepEqual(await listBatches(bob), []);
});

test("a batch goes on after its program is killed in the middle, and no step is done twice", async () => {
  const b = await createBatch(alice, { name: "Crash", language: "en" });
  await actBatch(alice, b.id, { action: "pause" });
  const one = await add(b.id, film("one.mp4", 600)), two = await add(b.id, film("two.mp4", 700));
  await repo.update(db => { db.batches.find(x => x.id === b.id)!.status = "open"; });
  await stopJobs(); await repo.close(); // the other program owns the data now
  const child = spawn("node_modules/.bin/tsx", ["tests/batch-worker.ts"], { env: process.env, detached: true, stdio: "ignore" });
  for (let i = 0; ; i++) { assert.ok(i < 400, "the other program never began to render"); if ((await repo.read()).editJobs.some(j => j.kind === "preview" && j.status === "running" && [one.projectId, two.projectId].includes(j.projectId))) break; await new Promise(r => setTimeout(r, 100)); }
  process.kill(-child.pid!, "SIGKILL"); // the group this test started
  for (;;) { try { process.kill(-child.pid!, 0); } catch { break; } await new Promise(r => setTimeout(r, 20)); } // gone, and the data is free
  await repo.close();
  await nudge();
  const v = await until(b.id, still);
  assert.ok(v.items.every(i => ["review", "check"].includes(i.status)), JSON.stringify(v.items.map(i => [i.status, i.error])));
  for (const i of [one, two]) {
    const jobs = (await repo.read()).editJobs.filter(j => j.projectId === i.projectId);
    assert.equal(new Set(jobs.map(j => j.key)).size, jobs.length);
    assert.equal(jobs.filter(j => j.kind === "analyze").length, 1);
  }
  assert.ok((await repo.read()).editJobs.some(j => j.projectId === one.projectId && j.attempts === 2) || (await repo.read()).editJobs.some(j => j.projectId === two.projectId && j.attempts === 2), "the interrupted step was taken up again");
});

test("stopping stops the work at once, and a stopped video can go on", async () => {
  const b = await createBatch(alice, { name: "Stop", language: "en" }), i = await add(b.id, film("stop.mp4", 800));
  await nudge();
  await until(b.id, v => v.items[0].status === "working");
  const v = await actBatch(alice, b.id, { action: "cancel" }) as View;
  assert.deepEqual([v.status, v.items[0].status], ["cancelled", "cancelled"]);
  assert.ok(!(await repo.read()).editJobs.some(j => j.projectId === i.projectId && ["queued", "running"].includes(j.status)));
  await assert.rejects(actBatch(alice, b.id, { action: "add", name: "x" }), /cancelled/);
  await actBatch(alice, b.id, { action: "retry", item: i.id });
  assert.ok(["review", "check"].includes((await until(b.id, still)).items[0].status));
});

test("with too little memory the next step waits and says why", async () => {
  process.env.EDIT_MIN_FREE_MB = "60000";
  assert.match(shortOf(), /Waiting for memory: \d+ MB free, 60000 MB needed/);
  const b = await createBatch(alice, { name: "Memory", language: "en" });
  await add(b.id, film("mem.mp4", 900)); await nudge();
  const v = await viewBatch(alice, b.id);
  assert.ok(v.items[0].status === "waiting" && /Waiting for memory/.test(v.waitingFor!) && v.secondsLeft! > 0);
  await actBatch(alice, b.id, { action: "cancel" });
  process.env.EDIT_MIN_FREE_MB = "0";
});
