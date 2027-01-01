/** Needs PostgreSQL: TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:port/postgres npm run test:db */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { tempData, until } from "./unit/helpers";

const admin = process.env.TEST_DATABASE_URL;
if (!admin) throw new Error("Set TEST_DATABASE_URL to run the database tests");
const dir = tempData("db");
const name = `rv_test_${Date.now()}`;
const url = Object.assign(new URL(admin), { pathname: `/${name}` }).href;

const sql = async (statement: string) => { const c = new pg.Client(admin); await c.connect(); await c.query(statement); await c.end(); };
await sql(`CREATE DATABASE ${name}`);

const { postgresRepository } = await import("../lib/db/postgres");
const { seed } = await import("../lib/db/seed");
const { createScript, editScript, transition } = await import("../lib/scripts");
const { repo } = await import("../lib/store");
const { stopJobs } = await import("../lib/jobs/queue");
const { enqueueRender, reconcile } = await import("../lib/render/queue");

after(async () => {
  await stopJobs(); await repo.close();
  await sql(`DROP DATABASE ${name} WITH (FORCE)`);
  rmSync(dir, { recursive: true, force: true });
});

test("migrations apply twice and existing JSON data imports without loss", async () => {
  const source = seed();
  writeFileSync(path.join(dir, "db.json"), JSON.stringify(source));
  const pgRepo = postgresRepository(url);
  await pgRepo.migrate(); await pgRepo.migrate();
  await pgRepo.close();
  const env = { ...process.env, DATABASE_URL: url };
  const run = () => new Promise<string>(resolve => {
    let out = "";
    const child = spawn("node_modules/.bin/tsx", ["scripts/db.ts", "--import"], { env });
    child.stdout.on("data", d => (out += d)); child.stderr.on("data", d => (out += d));
    child.on("close", () => resolve(out));
  });
  assert.match(await run(), /Imported 0 scripts, \d+ posts/);
  assert.match(await run(), /already has data/);
  process.env.DATABASE_URL = url;
  const db = await repo.read();
  assert.deepEqual(db.insights.map(i => i.id), source.insights.map(i => i.id));
});

test("scripts, versions and approvals persist; concurrent writes do not lose data", async () => {
  const s = await createScript({ topic: "Database", language: "hindi", duration: 15 });
  await editScript(s.id, { ...s.content, hook: "दूसरा हुक" }, 1);
  await transition(s.id, "submit", 2, "e@test");
  await transition(s.id, "approve", 2, "a@test");
  await Promise.all(Array.from({ length: 12 }, (_, i) => createScript({ topic: `Parallel ${i}`, language: "english", duration: 10 })));
  await repo.close();
  const db = await repo.read(); // fresh connection pool
  const saved = db.scripts.find(x => x.id === s.id)!;
  assert.equal(saved.status, "APPROVED");
  assert.equal(saved.history.length, 1);
  assert.equal(saved.content.hook, "दूसरा हुक");
  assert.equal(db.scripts.length, 13);
  assert.deepEqual(db.audit.map(a => a.actor), ["e@test", "a@test"]);
  const c = new pg.Client(url); await c.connect();
  const rows = (await c.query("select (select count(*) from script_versions) v, (select count(*) from approvals) a")).rows[0];
  await c.end();
  assert.deepEqual([Number(rows.v), Number(rows.a)], [1, 2]);
});

test("a render survives its process being killed, and is not duplicated", { timeout: 300_000 }, async () => {
  const s = await createScript({ topic: "Crash recovery", language: "english", duration: 10 });
  await transition(s.id, "submit", 1); await transition(s.id, "approve", 1);
  const child = spawn("node_modules/.bin/tsx", ["tests/db-worker.ts", s.id], { env: { ...process.env, DATABASE_URL: url }, detached: true, stdio: "inherit" });
  const job = async () => (await repo.read()).renders.find(r => r.scriptId === s.id);
  assert.ok(await until(async () => (await job())?.status === "rendering", 400), "child never started rendering");
  process.kill(-child.pid!, "SIGKILL"); // only the process group this test started
  const id = (await job())!.id;
  assert.equal((await enqueueRender(s.id)).id, id);
  await reconcile();
  assert.ok(await until(async () => ["completed", "failed"].includes((await job())!.status), 4800), "job was not recovered");
  const done = (await job())!;
  assert.equal(done.status, "completed", done.error);
  assert.equal(done.attempts, 2);
  assert.equal((await repo.read()).renders.length, 1);
});

test("a database without the video editor tables still serves everything else", async () => {
  const other = `${name}_old`;
  await sql(`CREATE DATABASE ${other}`);
  const address = Object.assign(new URL(admin), { pathname: `/${other}` }).href;
  const r = postgresRepository(address);
  try {
    await r.migrate();
    const c = new pg.Client(address); await c.connect();
    await c.query("DROP TABLE edit_media, edit_analyses, edit_references, edit_plans, edit_jobs, edit_projects");
    await c.end();
    await r.update(db => { db.activity.unshift({ id: "a1", at: new Date().toISOString(), text: "still works" }); });
    const db = await r.read();
    assert.equal(db.activity[0].text, "still works");
    assert.deepEqual(db.editProjects, []);
    await assert.rejects(r.update(d => { d.editProjects.push({ id: "p", ownerId: "o", name: "n", aspect: "9:16", createdAt: "", updatedAt: "" }); }), /db:migrate/);
  } finally { await r.close(); await sql(`DROP DATABASE ${other} WITH (FORCE)`); }
});

test("clients, styles and the notebook persist; a database without their tables still serves the rest and says what to run", async () => {
  const { changeClient, clientDetail, createClient } = await import("../lib/edit/memory");
  const who = { id: "owner", email: "o@test", role: "approver" as const };
  const c = await createClient(who, { name: "Stored" });
  await changeClient(who, c.id, { action: "save", base: 0, rules: { color: "warm", rules: ["calm"] } });
  const both = await Promise.allSettled(["cool", "punchy"].map(color => changeClient(who, c.id, { action: "save", base: 1, rules: { color } })));
  assert.deepEqual(both.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  await repo.close();
  const d = await clientDetail(who, c.id);
  assert.deepEqual([d.styles.length, d.styles[1].rules, d.events.length], [2, { color: "warm", rules: ["calm"] }, 2]);
  const old = new pg.Client(url);
  await old.connect();
  for (const t of ["clients", "client_styles", "edit_memory"]) await old.query(`ALTER TABLE ${t} RENAME TO ${t}_away`);
  await repo.close();
  const fresh = postgresRepository(url);
  const db = await fresh.read();
  assert.ok(db.scripts.length && !db.clients.length);
  await fresh.update(x => { x.settings.brief = "still works"; });
  await assert.rejects(fresh.update(x => { x.clients.push({ id: "x", ownerId: "o", name: "x", createdAt: "" }); }), /db:migrate/);
  await fresh.close();
  for (const t of ["clients", "client_styles", "edit_memory"]) await old.query(`ALTER TABLE ${t}_away RENAME TO ${t}`);
  await old.end();
});

test("batches persist, and a database without their table still serves the rest", async () => {
  const { actBatch, createBatch, listBatches, viewBatch } = await import("../lib/edit/batch");
  const who = { id: "owner", email: "o@test", role: "approver" as const };
  const b = await createBatch(who, { name: "Stored" });
  await actBatch(who, b.id, { action: "pause" });
  const two = await Promise.all([1, 2].map(() => actBatch(who, b.id, { action: "add", name: "one.mp4", key: "same" }))) as { id: string }[];
  assert.equal(two[0].id, two[1].id, "the same file added twice at once is one video");
  await repo.close();
  const v = await viewBatch(who, b.id);
  assert.deepEqual([v.status, v.items.length, v.items[0].status], ["paused", 1, "uploading"]);
  const old = new pg.Client(url); await old.connect();
  await old.query("ALTER TABLE batches RENAME TO batches_away"); await repo.close();
  const fresh = postgresRepository(url), db = await fresh.read();
  assert.ok(db.editProjects.length && !db.batches.length);
  await fresh.close();
  await old.query("ALTER TABLE batches_away RENAME TO batches"); await old.end();
  assert.equal((await listBatches(who)).length, 1);
});

test("work that another copy of the app is doing is left alone until that copy falls silent", async () => {
  const { reconcileEdits } = await import("../lib/edit/jobs");
  const beat = (ago: number) => repo.update(db => {
    db.editProjects = [{ id: "hb", ownerId: "o", name: "n", aspect: "9:16", createdAt: "", updatedAt: "" }];
    db.editJobs = [{ id: "hbjob", projectId: "hb", kind: "analyze", status: "running", createdAt: "", attempts: 1, progress: "", worker: "other", beatAt: new Date(Date.now() - ago).toISOString(), lease: "theirs" }];
  });
  const job = async () => (await repo.read()).editJobs[0];
  await beat(10_000); await reconcileEdits(); await new Promise(r => setTimeout(r, 2500));
  assert.equal((await job()).lease, "theirs");
  await beat(90_000); await reconcileEdits();
  assert.ok(await until(async () => (await job()).lease !== "theirs", 200), "taken over");
  assert.equal((await job()).attempts, 2);
});
