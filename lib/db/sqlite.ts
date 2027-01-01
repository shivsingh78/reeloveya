/** The store of this computer: one SQLite file, one owner. Each record is a row, and only rows that changed are written,
 *  all of one change or none. Videos stay outside. Readers get shared records they cannot alter. */
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { deserialize } from "node:v8";
import { isDeepStrictEqual } from "node:util";
import type { Database } from "../types.ts";
import { disown, jsonRepository, own } from "./json.ts";
import type { Repository } from "./repository.ts";
import { seed, withDefaults } from "./seed.ts";

export const FILE = "reeloveya.sqlite";
/** Each entry takes the file one version further. Never edit one that has been released; add another. */
const MIGRATIONS = [`
  CREATE TABLE records (kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, parent TEXT, data TEXT NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID;
  CREATE INDEX records_order ON records (kind, seq);
  CREATE TABLE workflow (thread TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
  CREATE TABLE migrations (version INTEGER PRIMARY KEY, at TEXT NOT NULL);`];
/** Lists that the app keeps with the newest entry first. */
const NEWEST = new Set(["profiles", "insights", "scripts", "assets", "renders", "imports", "activity", "editProjects", "batches"]);
/** Large records that are added or replaced, never altered: even a change gets these without a copy. */
const FIXED = new Set(["editPlans", "editAnalyses", "editMemory", "clientStyles"]);
const KINDS = Object.entries(withDefaults({})).filter(([, v]) => Array.isArray(v)).map(([k]) => k);

const idOf = (kind: string, r: any): string => {
  const id = kind === "profiles" ? `${r.synthetic ? "syn:" : ""}${String(r.username).toLowerCase()}` : r.id ?? r.jobId ?? r.username;
  if (id === undefined) throw new Error(`A record of ${kind} has no id`);
  return String(id);
};
const freeze = <T>(v: T): T => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const x of Object.values(v)) freeze(x); } return v; };

interface Row { seq: number; text: string; value: any }
interface Open { db: DatabaseSync; seen: number; rows: Map<string, Map<string, Row>>; settings: string }
const g = globalThis as unknown as { rvSqlite?: Map<string, Open> };
const all = () => (g.rvSqlite ??= new Map());
const sqlite = () => ((process as any).getBuiltinModule("node:sqlite") as typeof import("node:sqlite")).DatabaseSync; // not an import: the bundler does not know it

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
/** A copy made by SQLite itself, so it is whole even while the app works. */
export function backup(db: DatabaseSync, dir: string, why: string) {
  const folder = path.join(dir, "backups"), file = path.join(folder, `${why}-${stamp()}.sqlite`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  db.prepare("VACUUM INTO ?").run(file);
  chmodSync(file, 0o600);
  return file;
}
function prepare(db: DatabaseSync, dir: string, list = MIGRATIONS) {
  const at = Number(db.prepare("PRAGMA user_version").get()!.user_version);
  if (at > list.length) throw Object.assign(new Error("This data was saved by a newer version of Reeloveya. Update the app to open it."), { busy: true });
  if (at === list.length) return;
  if (at) backup(db, dir, `before-version-${at + 1}`);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (let v = at; v < list.length; v++) { db.exec(list[v]); db.prepare("INSERT INTO migrations VALUES (?, ?)").run(v + 1, new Date().toISOString()); }
    db.exec(`PRAGMA user_version = ${list.length}; COMMIT`);
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}
export function connect(file: string) {
  if (!existsSync(file)) closeSync(openSync(file, "a", 0o600));
  const db = new (sqlite())(file);
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL");
  return db;
}
const version = (db: DatabaseSync) => Number(db.prepare("PRAGMA data_version").get()!.data_version);

function fill(o: Open) {
  o.rows = new Map(KINDS.map(k => [k, new Map()]));
  o.settings = "";
  for (const r of o.db.prepare("SELECT kind, id, seq, data FROM records ORDER BY kind, seq").iterate() as Iterable<any>) {
    if (r.kind === "settings") { o.settings = r.data; continue; }
    if (!o.rows.has(r.kind)) o.rows.set(r.kind, new Map()); // of a version that knew more: kept as it is
    o.rows.get(r.kind)!.set(r.id, { seq: r.seq, text: FIXED.has(r.kind) ? "" : r.data, value: freeze(JSON.parse(r.data)) });
  }
}
function opened(dir: string): Open {
  const key = path.resolve(dir), have = all().get(key);
  if (have) {
    const v = version(have.db); // moves when another program has written
    if (v !== have.seen) { fill(have); have.seen = v; }
    return have;
  }
  const file = path.join(key, FILE), fresh = !existsSync(file);
  // An empty new file would hide the data that is in db.json.
  if (fresh && existsSync(path.join(key, "db.json"))) throw new Error("This data is in db.json. Move it with: npm run db:sqlite");
  if (fresh) { own(key); chmodSync(key, 0o700); }
  const db = connect(file);
  try {
    if (fresh || Number(db.prepare("PRAGMA user_version").get()!.user_version) !== MIGRATIONS.length) { own(key); prepare(db, key); }
    const o: Open = { db, seen: version(db), rows: new Map(), settings: "" };
    fill(o);
    all().set(key, o);
    if (!o.settings) write(o, seed());
    return o;
  } catch (e) { all().delete(key); db.close(); throw e; }
}
export const database = (dir: string) => opened(dir).db;

const view = (o: Open, mutable: boolean): Database => {
  const out: any = {};
  for (const k of KINDS) {
    const list = [...o.rows.get(k)!.values()].map(r => mutable && !FIXED.has(k) ? JSON.parse(r.text) : r.value);
    out[k] = NEWEST.has(k) ? list.reverse() : list;
  }
  if (o.settings) out.settings = mutable ? JSON.parse(o.settings) : freeze(JSON.parse(o.settings));
  return withDefaults(out);
};

/** Finds what differs and saves exactly that in one short transaction. What is kept in memory moves only after the disk has it. */
function write(o: Open, after: Database) {
  const put: { kind: string; id: string; row: Row; data: string }[] = [], gone: [string, string][] = [];
  for (const k of KINDS) {
    const old = o.rows.get(k)!, left = new Set(old.keys()), list = (after as any)[k] as any[];
    let seq = Math.max(0, ...[...old.values()].slice(-1).map(r => r.seq));
    const added = new Set<string>();
    for (const r of NEWEST.has(k) ? [...list].reverse() : list) {
      const id = idOf(k, r), was = old.get(id);
      if (added.has(id) || (was && !left.has(id))) throw new Error(`Two records of ${k} have the id ${id}`);
      left.delete(id);
      if (was?.value === r) continue;
      const data = JSON.stringify(r);
      if (was && (FIXED.has(k) ? JSON.stringify(was.value) : was.text) === data) continue;
      if (!was) added.add(id);
      put.push({ kind: k, id, data, row: { seq: was?.seq ?? ++seq, text: FIXED.has(k) ? "" : data, value: freeze(JSON.parse(data)) } });
    }
    for (const id of left) gone.push([k, id]);
  }
  const settings = JSON.stringify(after.settings);
  if (!put.length && !gone.length && settings === o.settings) return;
  o.db.exec("BEGIN IMMEDIATE");
  try {
    const save = o.db.prepare("INSERT INTO records (kind, id, seq, parent, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET data = excluded.data, parent = excluded.parent");
    for (const p of put) save.run(p.kind, p.id, p.row.seq, p.row.value.projectId ?? p.row.value.ownerId ?? null, p.data);
    const drop = o.db.prepare("DELETE FROM records WHERE kind = ? AND id = ?");
    for (const x of gone) drop.run(...x);
    if (settings !== o.settings) save.run("settings", "main", 0, null, settings);
    o.db.exec("COMMIT");
  } catch (e) { try { o.db.exec("ROLLBACK"); } catch {} throw e; }
  for (const [k, id] of gone) o.rows.get(k)!.delete(id);
  for (const p of put) o.rows.get(p.kind)!.set(p.id, p.row);
  o.settings = settings;
}

export function sqliteRepository(dir: () => string): Repository {
  return {
    async read() { return view(opened(dir()), false); },
    async update(fn) {
      own(dir());
      const o = opened(dir()), db = view(o, true), result = fn(db);
      write(o, db);
      return result;
    },
    async close() { shut(dir()); },
  };
}
function shut(dir: string) { const key = path.resolve(dir), o = all().get(key); if (o) { all().delete(key); o.db.close(); } disown(key); }

/** New data starts in SQLite. Data kept in db.json stays there until its owner moves it with `npm run db:sqlite`. */
export const usesJson = (dir: string) => !existsSync(path.join(dir, FILE)) && existsSync(path.join(dir, "db.json"));
export function localRepository(dir: () => string): Repository {
  const json = jsonRepository(dir), lite = sqliteRepository(dir), now = () => usesJson(dir()) ? json : lite;
  return { read: () => now().read(), update: fn => now().update(fn), close: async () => { await json.close(); await lite.close(); } };
}

const same = (a: Database, b: Database) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const counts = (db: Database) => Object.fromEntries(KINDS.map(k => [k, ((db as any)[k] as unknown[]).length]).filter(([, n]) => n));
/** Moves db.json into SQLite. The new file takes its place only once it reads back the same; db.json is kept in backups.
 *  With `check`, everything is done in `into` and the data folder is only read. */
export async function toSqlite(dir: string, check?: { into: string }) {
  const from = path.join(dir, "db.json"), work = check?.into ?? dir;
  if (existsSync(path.join(dir, FILE))) throw new Error("This data is already in SQLite.");
  if (!existsSync(from)) throw new Error("There is no db.json in this data folder, so there is nothing to move.");
  if (!check) own(dir);
  const source = withDefaults(JSON.parse(readFileSync(from, "utf8"))), made = path.join(work, `${FILE}.new`);
  for (const end of ["", "-wal", "-shm"]) rmSync(made + end, { force: true });
  const db = connect(made);
  try {
    prepare(db, work);
    const o: Open = { db, seen: 0, rows: new Map(), settings: "" };
    fill(o); write(o, source); fill(o);
    if (!same(view(o, false), source)) throw new Error("The copy did not read back the same, so nothing was changed.");
    const places = path.join(dir, "edits", "workflow.bin");
    let threads = 0;
    if (existsSync(places)) {
      const old = deserialize(readFileSync(places)) as { storage: Record<string, unknown>; writes: Record<string, unknown> };
      const { savedThread } = await import("./threads.ts");
      for (const t of Object.keys(old.storage)) { db.prepare("INSERT INTO workflow VALUES (?, ?)").run(t, savedThread(old as any, t)); threads++; }
    }
    const ok = (db.prepare("PRAGMA integrity_check").get() as any).integrity_check;
    if (ok !== "ok") throw new Error(`SQLite reports: ${ok}`);
    db.close();
    if (check) return { counts: counts(source), threads, file: made };
    const kept = path.join(dir, "backups", `db-${stamp()}.json`);
    mkdirSync(path.dirname(kept), { recursive: true, mode: 0o700 });
    renameSync(made, path.join(dir, FILE)); // from here SQLite counts, whatever happens next
    renameSync(from, kept);
    return { counts: counts(source), threads, file: path.join(dir, FILE), kept };
  } catch (e) { try { db.close(); } catch {} for (const end of ["", "-wal", "-shm"]) rmSync(made + end, { force: true }); throw e; }
}
/** Back to db.json with everything as it is now. The SQLite file is kept in backups. */
export async function toJson(dir: string) {
  if (!existsSync(path.join(dir, FILE))) throw new Error("This data is not in SQLite.");
  own(dir);
  const o = opened(dir), now = JSON.parse(JSON.stringify(view(o, false))) as Database, kept = backup(o.db, dir, "sqlite");
  const { loadedThreads } = await import("./threads.ts");
  const { serialize } = await import("node:v8"), { writeFileSync } = await import("node:fs");
  const places = loadedThreads(o.db);
  shut(dir); own(dir);
  writeFileSync(path.join(dir, "db.json.tmp"), JSON.stringify(now, null, 1), { mode: 0o600 });
  if (!same(JSON.parse(readFileSync(path.join(dir, "db.json.tmp"), "utf8")), now)) throw new Error("db.json did not read back the same, so nothing was changed.");
  mkdirSync(path.join(dir, "edits"), { recursive: true });
  writeFileSync(path.join(dir, "edits", "workflow.bin"), serialize(places), { mode: 0o600 });
  renameSync(path.join(dir, "db.json.tmp"), path.join(dir, "db.json"));
  for (const end of ["", "-wal", "-shm"]) rmSync(path.join(dir, FILE + end), { force: true });
  return { counts: counts(now), kept };
}
export const _test = { prepare, MIGRATIONS };
