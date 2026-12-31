/** Zoom measured in rendered pixels, and cancelling real renders. MOCKED: the transcriber. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData, until } from "./helpers";
const dir = tempData("liverender");
import { addMedia, createProject } from "../../lib/edit/service";
import { cancelJob, retryJob, startJob } from "../../lib/edit/jobs";
import { applyTimeline } from "../../lib/edit/live-timeline";
import { projectDir, zoomFilter } from "../../lib/edit/render";
import { latestVersion } from "../../lib/edit/versions";
import { operations } from "../../lib/mcp/editor-schema";
import { repo } from "../../lib/store";
import { stopJobs } from "../../lib/jobs/queue";

const FFMPEG = "node_modules/ffmpeg-static/ffmpeg", who: any = { id: "u", email: "u@test", role: "editor" };
const clip = path.join(dir, "talk.mp4");
execFileSync(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=8", "-f", "lavfi", "-i", "sine=frequency=330:duration=8,volume=enable='between(t,3.4,4.4)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
const say = (from: number, text: string) => ({ start: from, end: from + text.split(" ").length * 0.4, text, words: text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 })) });
const fake = path.join(dir, "fake-python"), slow = path.join(dir, "slow");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) if [ -e '${slow}' ]; then sleep 30; fi; echo '${JSON.stringify([say(0.2, "Number every invoice you send."), say(4.6, "It stops most payment disputes.")])}';; esac\n`);
chmodSync(fake, 0o755);
env({ TRANSCRIBE_PYTHON: fake }); process.env.REELOVEYA_DATA_DIR = dir;
after(async () => { await stopJobs(); await repo.close(); rmSync(dir, { recursive: true, force: true }); });

/** Centre and size of the white square on black, at one moment. */
function square(filter: string, at: number) {
  const W = 540, H = 960;
  const raw = execFileSync(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", `color=black:s=${W}x${H}:r=30:d=2,drawbox=x=${W * 0.25 - 20}:y=${H * 0.25 - 20}:w=40:h=40:c=white:t=fill`, "-vf", `${filter},trim=start=${at},format=gray`, "-frames:v", "1", "-f", "rawvideo", "-"], { maxBuffer: 1e7 });
  let n = 0, x = 0, y = 0;
  for (let i = 0; i < raw.length; i++) if (raw[i] > 127) { n++; x += i % W; y += Math.floor(i / W); }
  return { x: x / n, y: y / n, size: Math.sqrt(n) };
}
const c = (o: object): any => ({ id: "c1", start: 10, end: 12, zoom: "none", captions: [], ...o });
test("a zoom keeps its focus point still, and the slow zoom stays centred", () => {
  const f = zoomFilter(c({ keyframes: [{ at: 10, scale: 1, x: 0.25, y: 0.25 }, { at: 11.5, scale: 2, x: 0.25, y: 0.25 }] }), 540, 960, 2);
  const a = square(f, 0), b = square(f, 1.7);
  assert.ok(Math.abs(a.size - 40) < 1.5 && Math.abs(b.size - 80) < 2, `${a.size} then ${b.size}`);
  assert.ok(Math.abs(b.x - a.x) < 2 && Math.abs(b.y - a.y) < 2, "the focus point does not move");
  const s = square(zoomFilter(c({ zoom: "slow" }), 540, 960, 2), 1.95);
  // A quarter from the edge moves outwards by 6% of its distance to the centre. It used to slide to a corner.
  assert.ok(Math.abs(s.x - (270 - 135 * 1.06)) < 2.5 && Math.abs(s.y - (480 - 240 * 1.06)) < 2.5, `${s.x}, ${s.y}`);
  assert.equal(zoomFilter(c({}), 540, 960, 2), "");
});

const job = async (id: string) => (await repo.read()).editJobs.find(j => j.id === id)!;
const settled = (id: string, status: string) => until(async () => (await job(id)).status === status, 1200);
type P = { id: number; parent: number; started: string; name: string };
const all = (): P[] => readdirSync("/proc").filter(d => /^\d+$/.test(d)).flatMap(d => { try { const t = readFileSync(`/proc/${d}/stat`, "utf8"), f = t.replace(/^.*\) /s, "").split(" "); return f[0] === "Z" ? [] : [{ id: +d, parent: +f[1], started: f[19], name: /\((.*)\)/s.exec(t)![1] }]; } catch { return []; } });
const children = () => { const p = all(), ids = [process.pid]; for (let i = 0; i < ids.length; i++) for (const x of p) if (x.parent === ids[i]) ids.push(x.id); return p.filter(x => x.id !== process.pid && ids.includes(x.id)); };
const left = (was: P[]) => { const now = new Map(all().map(p => [p.id, p.started])); return was.filter(p => now.get(p.id) === p.started && !/esbuild|tsx/.test(p.name)); };
let projectId = "";

test("a cancelled analysis ends the speech model, saves nothing, and a retry at once still runs to the end", async () => {
  projectId = (await createProject(who, { name: "Live" })).id;
  await addMedia(who, projectId, { name: "talk.mp4", role: "raw", rights: true }, new Blob([readFileSync(clip)]).stream());
  writeFileSync(slow, "");
  const { id } = await startJob(who, projectId, "analyze", { timeline: true });
  assert.ok(await until(async () => children().some(p => p.name === "sleep"), 400), "the stand-in speech model is running");
  const was = children();
  await cancelJob(who, id);
  rmSync(slow);
  await retryJob(who, projectId, id);
  assert.ok(await settled(id, "completed"), (await job(id)).error);
  assert.deepEqual(left(was).map(p => p.name), []);
  const db = await repo.read();
  assert.equal(db.editAnalyses.length, 1);
  assert.equal(db.editAnalyses[0].transcript.status, "done", "the stopped model was not saved as a failure");
  assert.equal(latestVersion(db, projectId), 1);
  const p = db.editPlans[0];
  assert.deepEqual([p.stage, p.captions.enabled, p.clips.length > 0, p.clips.every(x => x.captions.length > 0 && x.scene?.template === "talk")], ["edit", false, true, true]);
});

test("cancelling a render ends every program it started, also the browser, and keeps the timeline", async () => {
  await applyTimeline(who, projectId, 1, operations.parse([{ op: "captions", enabled: true }, { op: "zoom", value: "slow" }]), { source: "agent", name: "t" });
  const { id } = await startJob(who, projectId, "preview", 2);
  assert.ok(await until(async () => children().some(p => /chrome/i.test(p.name)), 1200), "the graphics browser is running");
  const was = children(), t = Date.now();
  await cancelJob(who, id);
  assert.ok(await until(async () => left(was).length === 0, 160), `still running: ${left(was).map(p => p.name)}`);
  assert.ok(Date.now() - t < 6000);
  assert.equal((await job(id)).status, "cancelled");
  assert.equal((await job(id)).file, undefined);
  assert.ok(!existsSync(path.join(projectDir(projectId), "previews")) || !readdirSync(path.join(projectDir(projectId), "previews")).some(f => f.includes(id)), "no half-made video");
  assert.equal(latestVersion(await repo.read(), projectId), 2);
  // An edit while it renders: the preview is of the version it was asked for.
  await retryJob(who, projectId, id);
  await applyTimeline(who, projectId, 2, operations.parse([{ op: "zoom", value: "punch", clips: ["c1"] }]), { source: "person" });
  assert.ok(await settled(id, "completed"), (await job(id)).error);
  assert.equal((await job(id)).planVersion, 2);
  assert.equal(latestVersion(await repo.read(), projectId), 3);
});
