/** The SQLite store and the move from db.json, on made-up data in folders of their own. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { serialize } from "node:v8";
import { tempData } from "./helpers";
const root = tempData("sqlite");
import { disown, jsonRepository, own } from "../../lib/db/json";
import { seed } from "../../lib/db/seed";
import { _test, connect, FILE, localRepository, sqliteRepository, toJson, toSqlite } from "../../lib/db/sqlite";
import type { Database } from "../../lib/types";

after(() => rmSync(root, { recursive: true, force: true }));
const folder = () => mkdtempSync(path.join(root, "d-")), sum = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex"), plain = (v: unknown) => JSON.parse(JSON.stringify(v));
const project = (id: string, ownerId = "a") => ({ id, ownerId, name: `Project ${id}`, aspect: "9:16" as const, createdAt: "2026", updatedAt: "2026" });
const plan = (projectId: string, version: number) => ({ id: `${projectId}v${version}`, projectId, version, createdAt: "", clips: [{ id: "c1", captions: [{ start: 0, end: 1, text: "हिंदी और English" }] }] }) as unknown as Database["editPlans"][number];
const START = seed(); // holds the time it was made
function sample(): Database {
  const db = structuredClone(START);
  db.users.push({ id: "u1", email: "a@test", role: "approver" } as Database["users"][number]);
  for (let i = 0; i < 5; i++) { db.editProjects.unshift(project(`p${i}`)); for (let v = 1; v < 4; v++) db.editPlans.push(plan(`p${i}`, v)); }
  db.activity = [{ id: "2", at: "", text: "newer" }, { id: "1", at: "", text: "older" }];
  db.settings.brief = "kept";
  return db;
}
const inJson = (db = sample()) => { const dir = folder(); writeFileSync(path.join(dir, "db.json"), JSON.stringify(db)); mkdirSync(path.join(dir, "edits")); writeFileSync(path.join(dir, "edits", "workflow.bin"), serialize({ storage: { "edit:p1:1": { "": { c: [1] } }, "edit:p2:1": { "": {} } }, writes: { [JSON.stringify(["edit:p1:1", "", "c"])]: { a: 1 } } })); return dir; };

test("order, changes and deletions are kept, and only what changed is written", async () => {
  const dir = folder(), r = sqliteRepository(() => dir);
  await r.update(db => { Object.assign(db, sample()); });
  assert.deepEqual(plain(await r.read()), plain(sample()));
  const raw = new DatabaseSync(path.join(dir, FILE)), changes = () => Number(raw.prepare("PRAGMA data_version").get()!.data_version), before = changes();
  await r.update(() => {});
  assert.equal(changes(), before, "nothing changed, so nothing is written");
  await r.update(db => { db.editProjects[1].name = "Renamed"; db.editPlans = db.editPlans.filter(p => p.projectId !== "p0"); db.editProjects.unshift(project("new")); });
  await r.close();
  const db = await r.read();
  assert.deepEqual(db.editProjects.map(p => p.name), ["Project new", "Project p4", "Renamed", "Project p2", "Project p1", "Project p0"]);
  assert.equal(db.editPlans.length, 12);
  assert.equal(statSync(path.join(dir, FILE)).mode & 0o777, 0o600);
  raw.close(); await r.close();
});

test("a failed change leaves nothing behind, and a reader cannot alter what is stored", async () => {
  const dir = folder(), r = sqliteRepository(() => dir);
  await r.update(db => { Object.assign(db, sample()); });
  const before = plain(await r.read());
  await assert.rejects(r.update(db => { db.editProjects[0].name = "half"; db.editPlans.push(plan("p1", 9)); throw new Error("stop"); }), /stop/);
  await assert.rejects(r.update(db => { db.editPlans.push(plan("p1", 1)); }), /have the id p1v1/, "an earlier version is never replaced");
  assert.deepEqual(plain(await r.read()), before);
  const db = await r.read();
  assert.throws(() => { db.editPlans[0].version = 5; }, TypeError);
  db.settings.brief = "x";
  assert.equal((await r.read()).settings.brief, "kept");
  await assert.rejects(r.update(d => { d.editPlans[0].version = 5; }), TypeError, "plans are not altered even in a change");
  const made = await r.update(d => { const p = plan("p1", 4); d.editPlans.push(p); return p; });
  made.version = 99; // what the caller does with its result later is not stored
  assert.equal((await r.read()).editPlans.at(-1)!.version, 4);
  await r.close();
});

test("db.json stays in use until it is moved; a trial changes nothing; the move is checked and can be undone", async () => {
  const dir = inJson(), r = localRepository(() => dir), file = path.join(dir, "db.json"), before = sum(file);
  await r.read();
  assert.ok(!existsSync(path.join(dir, FILE)), "opening the app does not move anything");
  await assert.rejects(sqliteRepository(() => dir).read(), /npm run db:sqlite/, "an empty store never hides db.json");
  const into = folder(), tried = await toSqlite(dir, { into });
  assert.deepEqual([tried.counts.editPlans, tried.threads, sum(file), existsSync(path.join(dir, FILE))], [15, 2, before, false]);
  await r.close();
  const done = await toSqlite(dir) as { kept: string };
  assert.equal(sum(done.kept), before, "the old file is kept byte for byte");
  assert.deepEqual(plain(await r.read()), plain(sample()));
  await r.update(db => { db.settings.brief = "after"; db.editPlans.push(plan("p1", 4)); });
  await r.close();
  await toJson(dir);
  const back = await r.read();
  assert.deepEqual([back.settings.brief, back.editPlans.length, existsSync(path.join(dir, FILE)), existsSync(path.join(dir, "edits", "workflow.bin"))], ["after", 16, false, true]);
  await r.close();
});

test("a move that cannot be right is refused and changes nothing", async () => {
  const twice = sample(); twice.editPlans.push(plan("p1", 1));
  const dir = inJson(twice), before = sum(path.join(dir, "db.json"));
  await assert.rejects(toSqlite(dir), /have the id p1v1/);
  disown(dir);
  const broken = folder(); writeFileSync(path.join(broken, "db.json"), '{"users": [');
  await assert.rejects(toSqlite(broken));
  disown(broken);
  assert.deepEqual([sum(path.join(dir, "db.json")), readdirSync(dir).filter(f => f.startsWith(FILE)), readdirSync(broken).filter(f => f.startsWith(FILE))], [before, [], []]);
});

test("the move is refused while the app runs, and the command says so", async () => {
  const dir = inJson(), command = (...a: string[]) => spawnSync("node_modules/.bin/tsx", ["scripts/sqlite.ts", ...a], { env: { ...process.env, REELOVEYA_DATA_DIR: dir }, encoding: "utf8" });
  own(dir);
  const refused = command();
  assert.ok(refused.status === 1 && /already running/.test(refused.stderr), refused.stderr);
  assert.match(command("--check").stdout, /15 editPlans.*Nothing was changed/, "a trial only reads");
  disown(dir);
  assert.match(command().stdout, /15 editPlans.*2 workflow runs.*is kept as/);
  assert.match(command("--backup").stdout, /manual-.*sqlite/);
});

test("a program killed while writing loses at most its last change, never the file", async () => {
  const dir = folder(), child = spawn("node_modules/.bin/tsx", ["--input-type=module", "-e", `const { repo } = await import("./lib/store.ts"); for (let i = 1; ; i++) { await repo.update(d => { d.settings.brief = String(i); d.activity = [{ id: "a", at: "", text: String(i) }]; }); console.log(i); }`], { env: { ...process.env, REELOVEYA_DATA_DIR: dir }, detached: true });
  let last = 0;
  await new Promise<void>(r => child.stdout.on("data", d => { last = Number(String(d).trim().split("\n").at(-1)) || last; if (last > 200) r(); }));
  process.kill(-child.pid!, "SIGKILL"); // the group this test started
  await new Promise(r => child.once("close", r));
  const r = sqliteRepository(() => dir), db = await r.read();
  assert.ok(Number(db.settings.brief) >= last, `${db.settings.brief} of ${last}`);
  assert.equal(db.activity[0].text, db.settings.brief, "both halves of a change or neither");
  await r.update(d => { d.settings.brief = "free"; });
  await r.close();
});

test("a newer layout is added after a backup, a failed one changes nothing, and data from a newer app is refused", () => {
  const dir = folder(), db = connect(path.join(dir, FILE)), at = () => Number(db.prepare("PRAGMA user_version").get()!.user_version);
  _test.prepare(db, dir);
  db.exec("INSERT INTO records VALUES ('users', 'u', 1, null, '{}')");
  assert.throws(() => _test.prepare(db, dir, [..._test.MIGRATIONS, "CREATE TABLE extra (x); DROP TABLE nothing_there"]));
  assert.ok(at() === 1 && !db.prepare("SELECT name FROM sqlite_master WHERE name = 'extra'").get());
  _test.prepare(db, dir, [..._test.MIGRATIONS, "CREATE TABLE extra (x)"]);
  assert.equal(at(), 2);
  const kept = readdirSync(path.join(dir, "backups")), old = new DatabaseSync(path.join(dir, "backups", kept[0]));
  assert.deepEqual([old.prepare("PRAGMA user_version").get()!.user_version, old.prepare("SELECT count(*) n FROM records").get()!.n], [1, 1]);
  old.close();
  assert.throws(() => _test.prepare(db, dir), /newer version of Reeloveya/);
  db.close();
});

test("the old store still works for those who keep it", async () => {
  const dir = inJson(), r = jsonRepository(() => dir);
  await r.update(db => { db.settings.brief = "json"; });
  assert.equal((await r.read()).settings.brief, "json");
  await r.close();
});
