/** The live editor's rules: one writer, versions, undo, consent, folders, events. No rendering, no model. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("live");
const videos = path.join(dir, "videos"), outside = path.join(dir, "outside");
for (const d of [videos, outside, `${videos}-private`]) mkdirSync(d);
const { repo, now } = await import("../../lib/store");
const { applyTimeline } = await import("../../lib/edit/live-timeline");
const { callEditorTool, setSharing } = await import("../../lib/mcp/editor-tools");
const { agentPrincipal, openAllowed, tokenFile, writeToken } = await import("../../lib/mcp/access");
const { operations } = await import("../../lib/mcp/editor-schema");
const { openTimeline } = await import("../../lib/edit/jobs");
const { planBody } = await import("../../lib/edit/plan");
const { zoomFilter } = await import("../../lib/edit/render");
const { subscribe } = await import("../../lib/live/events");
const { addPlan, planAt, approve } = await import("../../lib/edit/versions");
const set = (v: Record<string, string> = {}) => { env({ MCP_ENABLED: "true", MCP_MEDIA_DIRS: videos, ...v }); process.env.REELOVEYA_DATA_DIR = dir; };
set();
after(async () => { await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const me: any = { id: "u1", email: "a@test", role: "approver" }, agent = { source: "agent" as const, name: "Test agent" };
const probe = { duration: 20, width: 1920, height: 1080, fps: 30, videoCodec: "h264", hasAudio: true, container: "mp4" };
const said = "first we check the soil in every pot then we water 200 plants before noon and after that we rest a little in the shade".split(" ");
const words = said.map((word, i) => ({ word, start: 0.5 + i * 0.7, end: 1.0 + i * 0.7, p: 0.9 }));
let n = 0;
async function project(sharing = true) {
  const id = `p${++n}`, mediaId = `m${n}`, media: any = { id: mediaId, projectId: id, role: "raw", name: "secret-name.mp4", file: "x.mp4", sha256: `h${n}`, sizeBytes: 1, createdAt: now(), probe };
  const analysis: any = { id: mediaId, projectId: id, mediaId, sha256: `h${n}`, createdAt: now(), scenes: [], silences: [], pauses: [], fades: 0, frames: [], visual: "unavailable", subject: { cx: 0.5, cy: 0.4, size: 0.1 },
    transcript: { status: "done", detail: "", language: "", segments: [{ start: 0.5, end: 19, text: said.join(" "), words }] } };
  await repo.update(db => {
    db.editProjects.push({ id, ownerId: "u1", name: id, aspect: "9:16", createdAt: now(), updatedAt: now(), ...(sharing ? { sharing: { text: true, frames: false, by: "u1", at: now() } } : {}) });
    db.editMedia.push(media, { ...media, id: `${mediaId}b`, role: "broll", name: "pot.jpg", probe: { ...probe, duration: 0 } }); db.editAnalyses.push(analysis);
    const rough: any = { projectId: id, aspect: "9:16", sources: [mediaId], clips: [{ id: "c1", mediaId, start: 0.3, end: 19, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [] }],
      captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, removed: [], limitations: [], provenance: { references: [], analyses: [] } };
    addPlan(db, id, JSON.parse(JSON.stringify(openTimeline(rough, [{ media, analysis }]))), { planner: { source: "fallback", ms: 0, note: "" } });
  });
  return id;
}
const plan = async (id: string, v: number) => planAt(await repo.read(), id, v);
const body = async (id: string, v: number) => JSON.parse(JSON.stringify(planBody(await plan(id, v))));
const go = (id: string, base: number, ...ops: any[]) => applyTimeline(me, id, base, operations.parse(ops), agent);

test("a call makes one version of all its operations, and says who made it", async () => {
  const id = await project();
  const done = await go(id, 1, { op: "split", at: 7.4 }, { op: "cut", from: 10.2, to: 11.6 }, { op: "captions", enabled: true, size: "large" }, { op: "zoom", value: "punch", clips: ["@8"] },
    { op: "zoom_keyframes", clip: "c1", keyframes: [{ at: 5, scale: 1.4 }, { at: 1, scale: 1 }] }, { op: "graphic", clip: "@8", template: "counter" }, { op: "end_card", title: "Water today" });
  assert.equal(done.version, 2);
  const p = await plan(id, 2);
  assert.deepEqual(p.clips.map(c => [c.id, c.start, c.end, c.zoom]), [["c1", 0.3, 7.4, "none"], ["c2", 7.4, 10.2, "punch"], ["c3", 11.6, 19, "none"]]);
  assert.equal(p.clips[1].scene!.value, 200);
  assert.deepEqual(p.clips[0].keyframes, [{ at: 1, scale: 1, x: 0.5, y: 0.4 }, { at: 5, scale: 1.4, x: 0.5, y: 0.4 }], "in order, and aimed at the face");
  assert.equal(p.clips[2].tail, 2.4);
  assert.equal(p.planner.source, "agent"); assert.equal(p.planner.model, "Test agent");
  // Captions hold exactly the words that are still heard.
  const heard = words.filter(w => { const m = (w.start + w.end) / 2; return m < 10.2 || m >= 11.6; }).map(w => w.word).join(" ");
  assert.equal(p.clips.flatMap(c => c.captions.map(q => q.text)).join(" "), heard);
});

test("one refused operation refuses the call, names itself and changes nothing", async () => {
  const id = await project();
  await assert.rejects(go(id, 1, { op: "zoom", value: "slow" }, { op: "graphic", clip: "c1", template: "callout", title: "50% off today" }), /Operation 2 \(graphic\).*nothing was changed.*not said/);
  await assert.rejects(go(id, 1, { op: "graphic", clip: "c1", template: "steps", items: [{ text: "soil" }] }), /at least two/);
  await assert.rejects(go(id, 1, { op: "remove", clips: ["c9"] }), /The clips are c1/);
  await assert.rejects(go(id, 1, { op: "zoom_keyframes", clip: "c1", keyframes: [{ at: 25, scale: 2 }] }), /outside clip c1/);
  await assert.rejects(go(id, 1, { op: "captions", enabled: false }), /change nothing/);
  assert.equal((await repo.read()).editPlans.filter(p => p.projectId === id).length, 1);
  for (const bad of [{ op: "shell", cmd: "ls" }, { op: "cut", from: 1, to: 2, file: "/etc/passwd" }, { op: "brand", text: "x".repeat(41) }]) assert.ok(!operations.safeParse([bad]).success);
});

test("twenty changes at once on the same version: one wins, the others are told", async () => {
  const id = await project();
  const all = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => go(id, 1, { op: "split", at: 2 + i * 0.7 })));
  assert.equal(all.filter(r => r.status === "fulfilled").length, 1);
  for (const r of all) if (r.status === "rejected") assert.match(r.reason.message, /now at version 2, not 1/);
  assert.deepEqual((await repo.read()).editPlans.filter(p => p.projectId === id).map(p => p.version), [1, 2]);
});

test("the same call sent again is answered, not applied again", async () => {
  const id = await project(), first = await go(id, 1, { op: "split", at: 5 });
  await go(id, 2, { op: "zoom", value: "slow" });
  const again = await go(id, 1, { op: "split", at: 5 });
  assert.deepEqual([again.version, again.repeated], [first.version, true]);
  assert.equal((await repo.read()).editPlans.filter(p => p.projectId === id).length, 3);
});

test("undo and redo walk the whole history and end approval", async () => {
  const id = await project(), states = [await body(id, 1)];
  await go(id, 1, { op: "split", at: 5 }); states.push(await body(id, 2));
  await go(id, 2, { op: "zoom", value: "punch", clips: ["c2"] }); states.push(await body(id, 3));
  await repo.update(db => { db.editJobs.push({ id: `j${id}`, projectId: id, kind: "preview", status: "completed", createdAt: now(), attempts: 1, progress: "", planVersion: 3 }); });
  await approve(me, id, 3);
  let head = 3;
  const step = async (op: "undo" | "redo", expect: number) => { head = (await go(id, head, { op })).version; assert.deepEqual(await body(id, head), states[expect], `${op} to state ${expect}`); };
  await step("undo", 1);
  assert.equal((await repo.read()).editProjects.find(p => p.id === id)!.approval, undefined, "an approval never outlives a change");
  await step("undo", 0);
  await assert.rejects(go(id, head, { op: "undo" }), /nothing to undo/);
  await step("redo", 1); await step("redo", 2);
  await assert.rejects(go(id, head, { op: "redo" }), /nothing to redo/);
  await step("undo", 1);
  head = (await go(id, head, { op: "color", preset: "warm" })).version;
  await assert.rejects(go(id, head, { op: "redo" }), /nothing to redo/);
  await step("undo", 1);
  await assert.rejects(go(id, head, { op: "undo" }, { op: "zoom", value: "slow" }), /only operation/);
});

test("a change is refused while a job is remaking the timeline, but not while a preview renders", async () => {
  const id = await project();
  const job = (kind: any, status: any) => repo.update(db => { db.editJobs = db.editJobs.filter(j => j.projectId !== id); db.editJobs.push({ id: `b${id}`, projectId: id, kind, status, createdAt: now(), attempts: 1, progress: "" }); });
  await job("compose", "running");
  await assert.rejects(go(id, 1, { op: "split", at: 5 }), /busy \(compose\)/);
  await job("preview", "running");
  assert.equal((await go(id, 1, { op: "split", at: 5 })).version, 2);
});

test("nothing of a project is readable until its owner allows it, and pictures need their own yes", async () => {
  const id = await project(false), call = (tool: string, args: object = {}) => callEditorTool(tool, { project_id: id, ...args }, me, "x") as Promise<any>;
  for (const [tool, args] of [["get_video_analysis", {}], ["get_timeline", {}], ["apply_timeline_operations", { base_version: 1, operations: [{ op: "split", at: 5 }] }]] as const)
    await assert.rejects(call(tool, args), (e: any) => /not allowed AI apps/.test(e.message) && !/secret-name|soil/.test(e.message));
  await repo.update(db => { db.editJobs.push({ id: "jx", projectId: id, kind: "analyze", status: "failed", createdAt: now(), attempts: 1, progress: "Transcribing secret-name.mp4", error: "secret-name.mp4 broke" }); });
  assert.ok(!JSON.stringify(await callEditorTool("get_job_status", { job_id: "jx" }, me, "x")).includes("secret-name"));
  await setSharing(me, id, { text: true });
  const a = await call("get_video_analysis");
  assert.deepEqual(a.footage[0].words[0], [0.5, 1, "first"]);
  assert.deepEqual(a.pictures, ["pot.jpg"]);
  await assert.rejects(call("get_video_analysis", { frames: true }), /not pictures/);
  await setSharing(me, id, { text: false, frames: true });
  await assert.rejects(call("get_timeline"), /not allowed/);
  await assert.rejects(callEditorTool("get_timeline", { project_id: id }, { ...me, id: "other" }, "x"), /not found/);
});

test("there is no tool to approve, export, share or delete", async () => {
  for (const t of ["approve", "export", "set_sharing", "delete_project", "constructor", "__proto__"]) await assert.rejects(callEditorTool(t, {}, me, "x"), /Unknown tool/);
});

test("only files in approved folders can be imported, through no trick", async () => {
  const ok = path.join(videos, "a.mp4"), secret = path.join(outside, "b.mp4");
  for (const f of [ok, secret, path.join(`${videos}-private`, "c.mp4")]) writeFileSync(f, "x");
  symlinkSync(secret, path.join(videos, "link.mp4")); symlinkSync(outside, path.join(videos, "folder"));
  const { handle, name } = await openAllowed(ok); await handle.close();
  assert.equal(name, "a.mp4");
  for (const bad of [secret, path.join(videos, "link.mp4"), path.join(videos, "folder", "b.mp4"), `${videos}/../outside/b.mp4`, path.join(`${videos}-private`, "c.mp4"), videos, path.join(videos, "missing.mp4"), "/etc/passwd", "C:\\Windows\\x.mp4"])
    await assert.rejects(openAllowed(bad), /not in an approved folder/, bad);
  await assert.rejects(openAllowed("a.mp4"), /full path/);
  set({ MCP_MEDIA_DIRS: "" }); await assert.rejects(openAllowed(ok), /No folder is approved/); set();
});

test("the bridge's token works alone, is private, and is useless to a web page", async () => {
  await repo.update(db => { db.users.push({ id: "u1", email: "a@test", role: "approver", passwordHash: "x:y", createdAt: now() }); });
  const file = writeToken("u1"), { readFileSync } = await import("node:fs"), token = readFileSync(file, "utf8");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const ask = (headers: Record<string, string>) => agentPrincipal(new Request("http://127.0.0.1/api/agent/x", { method: "POST", headers }));
  assert.deepEqual(await ask({ authorization: `Bearer ${token}` }), { id: "u1", email: "a@test", role: "editor" }, "an approver's token still cannot approve");
  await assert.rejects(ask({}), /missing or wrong/);
  await assert.rejects(ask({ authorization: `Bearer ${token.slice(0, -1)}x` }), /missing or wrong/);
  for (const h of [{ origin: "http://evil.test" }, { "sec-fetch-site": "same-origin" }, { cookie: "a=b" }]) await assert.rejects(ask({ authorization: `Bearer ${token}`, ...h } as any), /not for browsers/);
  writeToken("u1"); await assert.rejects(ask({ authorization: `Bearer ${token}` }), /missing or wrong/);
  set({ MCP_ENABLED: "false" }); await assert.rejects(ask({ authorization: `Bearer ${readFileSync(tokenFile(), "utf8")}` }), /is off/); set();
});

test("watchers hear of a change after it is saved, whoever made it, and never see any words", async () => {
  const id = await project(), seen: any[] = [];
  const stop = subscribe(id, e => seen.push(e));
  await go(id, 1, { op: "split", at: 5 });
  await assert.rejects(go(id, 1, { op: "split", at: 6 }));
  const job = (p: object) => repo.update(db => { let j = db.editJobs.find(x => x.id === `e${id}`); if (!j) db.editJobs.push(j = { id: `e${id}`, projectId: id, kind: "preview", status: "queued", createdAt: now(), attempts: 0, progress: "", planVersion: 2 }); Object.assign(j, p); });
  await job({}); await job({ status: "running" }); await job({ progress: "Cutting clip 1 of 2" }); await job({ status: "completed" });
  await setSharing(me, id, { text: true });
  stop();
  await go(id, 2, { op: "zoom", value: "slow" });
  assert.deepEqual(seen.map(e => e.type), ["timeline.updated", "job.queued", "job.progress", "job.progress", "preview.ready", "project.updated"]);
  assert.deepEqual(seen[0].data, { version: 2, by: "agent" });
  assert.equal(new Set(seen.map(e => e.id)).size, seen.length);
  assert.ok(!JSON.stringify(seen).includes("soil"));
});

test("a second program cannot write to the same data, and a killed one leaves nothing locked", async () => {
  const own = path.join(dir, "other"), script = (tail: string) => ["-e", `const { repo } = await import("./lib/store.ts"); await repo.update(d => { d.activity = []; }); console.log("wrote"); ${tail}`];
  const run = (data: string, tail = "") => spawnSync("node_modules/.bin/tsx", ["--input-type=module", ...script(tail)], { env: { ...process.env, REELOVEYA_DATA_DIR: data }, encoding: "utf8" });
  const refused = run(dir);
  assert.match(refused.stderr, /already running with this data folder/);
  assert.match(run(own, 'process.kill(process.pid, "SIGKILL")').stdout, /wrote/);
  assert.match(run(own).stdout, /wrote/, "free again after a crash");
  assert.equal(statSync(path.join(own, "db.json")).mode & 0o777, 0o600);
  assert.equal(statSync(own).mode & 0o777, 0o700);
});

test("zoom keyframes keep their place in the footage when the clip is cut", async () => {
  const id = await project();
  await go(id, 1, { op: "zoom_keyframes", clip: "c1", keyframes: [{ at: 4, scale: 1 }, { at: 12, scale: 2 }] });
  await go(id, 2, { op: "split", at: 8 });
  const [a, b] = (await plan(id, 3)).clips;
  // Halfway through the move, the first part ends exactly as the second one starts.
  const at = (c: any, t: number) => { const z = /z='([^']+)'/.exec(zoomFilter(c, 540, 960, (c.end - c.start)))![1]; return new Function("on", "clip", "lt", "iff", `return ${z.replaceAll("if(", "iff(")}`)(t * 30, (v: number, l: number, h: number) => Math.min(h, Math.max(l, v)), (x: number, y: number) => x < y, (c: boolean, x: number, y: number) => (c ? x : y)); };
  assert.ok(Math.abs(at(a, a.end - a.start) - 1.5) < 0.001 && Math.abs(at(b, 0) - 1.5) < 0.001);
  assert.equal(at(b, 6), 2);
});

test("a last word too short to read joins the line before it, and no word is lost", async () => {
  const id = await project();
  await repo.update(db => { const c = db.editPlans.find(p => p.projectId === id)!.clips[0], q = c.captions.at(-1)!, w = q.words!.at(-1)!; q.end = w.start + 0.1; w.end = q.end; });
  await go(id, 1, { op: "captions", enabled: true });
  const cues = (await plan(id, 2)).clips[0].captions;
  assert.equal(cues.map(q => q.text).join(" "), said.join(" "));
  assert.equal(cues.at(-1)!.text, cues.at(-1)!.words!.map(w => w.word).join(" "));
  assert.ok(cues.at(-1)!.text.endsWith("in the shade"));
});
