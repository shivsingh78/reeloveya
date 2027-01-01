/** Editing memory. Real planning and composing jobs on made-up analyses; nothing is rendered.
 *  MOCKED: the language model, whose requests are kept to see what it is told. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("memory");
import { startMockOllama } from "../mock-ollama.mjs";
import { startJob } from "../../lib/edit/jobs";
import { applyTimeline } from "../../lib/edit/live-timeline";
import { changeClient, clientDetail, createClient, listClients, projectMemory, recall, removeClient, respelled, rulesIn } from "../../lib/edit/memory";
import { mediaPath, projectDir } from "../../lib/edit/render";
import { createProject } from "../../lib/edit/service";
import { approve } from "../../lib/edit/versions";
import { callEditorTool, setSharing } from "../../lib/mcp/editor-tools";
import { repo } from "../../lib/store";
import { stopJobs } from "../../lib/jobs/queue";
import type { Principal } from "../../lib/auth";
import type { EditPlan, MediaAnalysis } from "../../lib/edit/types";

const alice: Principal = { id: "alice", email: "a@test", role: "approver" }, bob: Principal = { id: "bob", email: "b@test", role: "approver" };
const asked: string[] = [];
const mock = await startMockOllama({ behave: (body: any) => {
  asked.push(body.messages[1].content);
  const beats = [...body.messages[1].content.matchAll(/"n":(\d+)/g)];
  return Object.keys(body.format.properties).includes("beats") ? { text: JSON.stringify({ beats: beats.map(m => ({ n: Number(m[1]), template: "talk", title: "", items: [], highlight: "", picture: "", file: "", fullScreen: false })) }) } : {};
} } as any);
const model = (on: boolean) => { env(on ? { AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url } : { AI_PROVIDER: "template" }); process.env.REELOVEYA_DATA_DIR = dir; asked.length = 0; };
model(false);
after(async () => { await stopJobs(); await repo.close(); await mock.close(); rmSync(dir, { recursive: true, force: true }); });

const line = (text: string, from: number) => { const words = text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.35 })); return { start: from, end: words.at(-1)!.end, text, words }; };
async function video(who: Principal, extra: object, lines: string[]) {
  const p = await createProject(who, { name: "Video", ...extra }), segments = lines.map((t, i) => line(t, 0.2 + i * 4)), duration = lines.length * 4 + 1;
  await repo.update(db => {
    const id = `m${db.editMedia.length}${p.id}`, probe = { duration, width: 1080, height: 1920, fps: 30, videoCodec: "h264", hasAudio: true, container: "mp4" };
    db.editMedia.push({ id, projectId: p.id, role: "raw", name: "talk.mp4", file: "x.mp4", sha256: id, sizeBytes: 1, createdAt: "", probe });
    db.editAnalyses.push({ id, projectId: p.id, mediaId: id, sha256: id, createdAt: "", scenes: [], silences: [], pauses: [], quality: [], fades: 0, frames: [], visual: "unavailable", transcript: { status: "done", detail: "", segments } } as MediaAnalysis);
  });
  return p.id;
}
async function run(who: Principal, id: string, kind: "plan" | "compose", version?: number): Promise<EditPlan> {
  const j = await startJob(who, id, kind, { planVersion: version });
  for (let i = 0; i < 400; i++) {
    const db = await repo.read(), now = db.editJobs.find(x => x.id === j.id)!;
    if (now.status === "completed") return db.editPlans.find(p => p.projectId === id && p.version === now.planVersion)!;
    assert.notEqual(now.status, "failed", now.error);
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error("timed out");
}
const edit = async (who: Principal, id: string) => run(who, id, "compose", (await run(who, id, "plan")).version);
const approved = async (who: Principal, id: string, version: number) => {
  await repo.update(db => { db.editJobs.push({ id: `pv${id}${version}`, projectId: id, kind: "preview", status: "completed", createdAt: "", attempts: 1, progress: "", planVersion: version, info: { width: 1, height: 1, duration: 1, sizeBytes: 1, hasAudio: true, score: 91, findings: [] } }); });
  await approve(who, id, version);
};
const PLANTS = ["Water your indoor plants every single morning", "Then check soil in all the pots", "Sunlight matters more than fertiliser does"];

test("words about a style are kept; words about one clip are not", () => {
  assert.deepEqual(rulesIn("captions at the top, no zoom"), { captions: { position: "top" }, zoom: "none" });
  assert.deepEqual(rulesIn("remove clip 2"), {});
  assert.deepEqual(rulesIn("never show prices on screen").rules, ["never show prices on screen"]);
  assert.deepEqual(respelled("check soyl daily", "check soil daily"), [{ heard: "soyl", written: "soil" }]);
  assert.deepEqual(respelled("check soyl daily", "water the plants"), [], "rewording is not a spelling");
});

test("a client's style reaches the next video through normal operations, and what was typed for that video wins", async () => {
  const c = await createClient(alice, { name: "Green Leaf" });
  await assert.rejects(createClient(alice, { name: "green leaf" }), /already a client/);
  await changeClient(alice, c.id, { action: "save", base: 0, rules: { captions: { position: "top", color: "#ffee00", animation: "none" }, color: "warm", brand: "Green Leaf", zoom: "none", spellings: [{ heard: "fertiliser", written: "FertiMax" }] } });
  const plan = await edit(alice, await video(alice, { clientId: c.id }, PLANTS));
  assert.deepEqual([plan.captions.position, plan.captions.color, plan.captions.animation, plan.color, plan.brand], ["top", "#ffee00", "none", "warm", "Green Leaf"]);
  assert.ok(plan.clips.every(k => k.zoom === "none") && plan.clips.some(k => k.captions.some(q => q.text.includes("FertiMax"))) && !JSON.stringify(plan.clips.map(k => k.captions.map(q => q.text))).includes("fertiliser"));
  assert.equal(plan.memory?.style, 1);
  assert.match(plan.changes!.join(), /From the client's style/);
  const typed = await edit(alice, await video(alice, { clientId: c.id, instructions: "captions at the bottom", brand: "Leaf Two" }, PLANTS));
  assert.deepEqual([typed.captions.position, typed.brand, typed.captions.color], ["bottom", "Leaf Two", "#ffee00"]);
  const plain = await edit(alice, await video(alice, {}, PLANTS));
  assert.ok(plain.captions.position === "bottom" && !plain.captions.color && !plain.brand && !plain.memory, "a project without a client gets nothing");
});

test("style versions are kept, can be taken back, and a stale save is refused", async () => {
  const c = await createClient(alice, { name: "Versions" });
  await changeClient(alice, c.id, { action: "save", base: 0, rules: { color: "warm" } });
  await changeClient(alice, c.id, { action: "save", base: 1, rules: { color: "cool" } });
  await assert.rejects(changeClient(alice, c.id, { action: "save", base: 1, rules: { color: "punchy" } }), /now at version 2, not 1/);
  const both = await Promise.allSettled(["punchy", "none"].map(color => changeClient(alice, c.id, { action: "save", base: 2, rules: { color } })));
  assert.deepEqual(both.map(r => r.status).sort(), ["fulfilled", "rejected"], "two saves at once: one is told");
  const back = await changeClient(alice, c.id, { action: "restore", base: 3, version: 1 });
  assert.deepEqual(back.styles.map(s => [s.version, s.rules.color, s.restores]).filter(s => s[0] !== 3), [[4, "warm", 1], [2, "cool", undefined], [1, "warm", undefined]]);
  for (const rules of [{ color: "red" }, { captions: { color: "url(x)" } }, { shell: "rm" }, { zoom: "none", captions: { enabled: true } }]) await assert.rejects(changeClient(alice, c.id, { action: "save", base: 4, rules }), /not valid/);
  const s = (await changeClient(alice, c.id, { action: "save", base: 4, rules: { rules: ["<b>Keep it calm</b>"] } })).styles[0];
  assert.deepEqual(s.rules.rules, ["bKeep it calm/b"], "no markup is stored");
});

test("feedback goes exactly as far as the person says", async () => {
  const c = await createClient(alice, { name: "Scopes" }), a = await video(alice, { clientId: c.id }, PLANTS), b = await video(alice, { clientId: c.id }, PLANTS);
  const style = async () => (await clientDetail(alice, c.id)).styles.length;
  await projectMemory(alice, a, { action: "note", text: "captions at the top", scope: "video" });
  assert.deepEqual([await style(), (await projectMemory(alice, a)).project], [0, null], "one rejection changes no style");
  await projectMemory(alice, a, { action: "note", text: "captions at the top", scope: "project" });
  assert.equal((await edit(alice, a)).captions.position, "top");
  assert.equal((await edit(alice, b)).captions.position, "bottom", "the other video is untouched");
  assert.equal(await style(), 0);
  await assert.rejects(projectMemory(alice, a, { action: "note", text: "remove clip 2", scope: "style" }), /this video only/);
  await projectMemory(alice, a, { action: "note", text: "captions bigger", scope: "style" });
  assert.equal(await style(), 1);
  assert.equal((await edit(alice, b)).captions.size, "large");
  await assert.rejects(projectMemory(alice, await video(alice, {}, PLANTS), { action: "note", text: "captions bigger", scope: "style" }), /Choose the client/);
});

test("what comes back in two videos is suggested, and only a person accepts it", async () => {
  const c = await createClient(alice, { name: "Habits" });
  const ids = [await video(alice, { clientId: c.id }, PLANTS), await video(alice, { clientId: c.id }, PLANTS)];
  for (const [i, id] of ids.entries()) {
    const p = await edit(alice, id), clip = p.clips.find(k => k.captions.some(q => /soil/.test(q.text)))!, n = clip.captions.findIndex(q => /soil/.test(q.text));
    await applyTimeline(alice, id, p.version, [{ op: "caption_edit", clip: clip.id, line: n + 1, text: clip.captions[n].text.replace("soil", "Mitti") }], { source: "person" });
    const d = await clientDetail(alice, c.id);
    assert.equal(d.suggestions.length, i, `after ${i + 1} videos`);
    assert.equal(d.styles.length, 0);
  }
  const [s] = (await clientDetail(alice, c.id)).suggestions;
  const d = await changeClient(alice, c.id, { action: "add", base: 0, rules: s.rules, why: s.why });
  assert.deepEqual([d.styles[0].rules.spellings, d.suggestions.length], [[{ heard: "soil", written: "Mitti" }], 0]);
});

test("approved videos guide the next one of that client, nearest first, and never another client's or person's", async () => {
  const [c, other] = [await createClient(alice, { name: "Plants" }), await createClient(alice, { name: "Cars" })];
  const done = async (who: Principal, clientId: string, lines: string[]) => { const id = await video(who, { clientId }, lines); await approved(who, id, (await edit(who, id)).version); return id; };
  const near = await done(alice, c.id, PLANTS), far = await done(alice, c.id, ["Our shop opens early on Sundays", "Visit the counter near the station"]);
  const secret = await done(alice, other.id, ["Water cooled engines secretword are powerful", "Check soil on the tyres"]);
  const next = await video(alice, { clientId: c.id, context: "indoor plants" }, ["Morning water keeps plants healthy", "Check the soil before you water"]);
  const db = await repo.read(), seen = recall(db, db.editProjects.find(p => p.id === next)!, "local").examples.map(e => e.project);
  assert.deepEqual(seen, [near, far]);
  assert.ok(!seen.includes(secret));
  model(true);
  await changeClient(alice, c.id, { action: "save", base: 0, rules: { rules: ["never show prices"], avoid: ["counter"] } });
  const p = await edit(alice, next), told = asked.join("\n");
  assert.ok(told.includes("never show prices") && told.includes("approvedBefore") && !told.includes("secretword"), "the model is told this client's memory and nothing else");
  assert.deepEqual(p.memory?.examples, [near, far]);
  model(false);
  // Other accounts find nothing at all.
  for (const f of [clientDetail(bob, c.id), changeClient(bob, c.id, { action: "save", base: 1, rules: {} }), removeClient(bob, c.id), createProject(bob, { name: "x", clientId: c.id }), projectMemory(bob, next)]) await assert.rejects(f, /not found/);
  assert.deepEqual(await listClients(bob), []);
  // A project that changes client takes its history with it.
  await projectMemory(alice, far, { action: "client", clientId: other.id });
  const later = await repo.read();
  assert.deepEqual(recall(later, later.editProjects.find(x => x.id === next)!, "local").examples.map(e => e.project), [near]);
});

test("words of an earlier video go to a company or an AI app only if that video allows it", async () => {
  const c = await createClient(alice, { name: "Consent" }), old = await video(alice, { clientId: c.id }, PLANTS);
  await approved(alice, old, (await edit(alice, old)).version);
  const id = await video(alice, { clientId: c.id }, PLANTS);
  const examples = async (to: "openai" | "anthropic" | "app" | "local") => { const db = await repo.read(); return recall(db, db.editProjects.find(p => p.id === id)!, to).examples.length; };
  assert.deepEqual([await examples("local"), await examples("openai"), await examples("app")], [1, 0, 0]);
  await setSharing(alice, old, { cloud: "anthropic" });
  assert.deepEqual([await examples("openai"), await examples("anthropic"), await examples("app")], [0, 1, 0]);
  await setSharing(alice, id, { text: true });
  const read = async () => (await callEditorTool("get_video_analysis", { project_id: id }, alice, "app")) as any;
  await changeClient(alice, c.id, { action: "save", base: 0, rules: { rules: ["calm tone"] } });
  assert.deepEqual([(await read()).client_style.rules.rules, (await read()).client_style.approved_before.length], [["calm tone"], 0]);
  await setSharing(alice, old, { text: true });
  assert.equal((await read()).client_style.approved_before.length, 1, "the same memory for an outside app, once allowed");
});

test("a client's pictures come along, entries can be forgotten, and deleting a client deletes its memory", async () => {
  const c = await createClient(alice, { name: "Pictures" }), first = await video(alice, { clientId: c.id }, PLANTS), file = { id: "pic1", projectId: first, role: "broll" as const, name: "logo.png", file: "pic1.png", sha256: "logo", sizeBytes: 3, createdAt: "", probe: { duration: 0, width: 10, height: 10, fps: 0, videoCodec: "png", hasAudio: false, container: "png" } };
  mkdirSync(path.join(projectDir(first), "broll"), { recursive: true }); writeFileSync(mediaPath(file), "png");
  await repo.update(db => { db.editMedia.push(file); });
  const foreign = await createClient(alice, { name: "Foreign" });
  await assert.rejects(changeClient(alice, foreign.id, { action: "save", base: 0, rules: { pictures: ["pic1"] } }), /not from a project of this client/);
  await changeClient(alice, c.id, { action: "save", base: 0, rules: { pictures: ["pic1"] } });
  const next = await video(alice, { clientId: c.id }, PLANTS), copy = (await repo.read()).editMedia.find(m => m.projectId === next && m.role === "broll")!;
  assert.ok(copy.id !== "pic1" && readFileSync(mediaPath(copy), "utf8") === "png");
  await projectMemory(alice, next, { action: "note", text: "too loud", scope: "video" });
  const e = (await clientDetail(alice, c.id)).events.find(x => x.reason === "too loud")!;
  assert.ok(!(await changeClient(alice, c.id, { action: "forget", event: e.id })).events.some(x => x.id === e.id));
  await removeClient(alice, c.id);
  const db = await repo.read();
  assert.ok(!db.editMemory.some(x => x.projectId === next || x.clientId === c.id) && !db.clientStyles.some(s => s.clientId === c.id) && !db.editProjects.some(p => p.clientId === c.id));
  assert.ok(db.editProjects.some(p => p.id === next) && existsSync(mediaPath(copy)), "its videos stay");
});
