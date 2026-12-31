import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Database } from "../types.ts";
import type { Repository } from "./repository.ts";
import { seed, withDefaults } from "./seed.ts";

const g = globalThis as unknown as { rvOwner?: Map<string, DatabaseSync> };
/** Only one process may change the data. The first to write holds a lock until it ends; the operating system lets go of
 *  it even after a crash, so there is no stale lock to clean up. SQLite is used for its lock alone: nothing is stored. */
export function own(dir: string) {
  const held = (g.rvOwner ??= new Map()), key = path.resolve(dir);
  if (held.has(key)) return;
  mkdirSync(key, { recursive: true });
  // Not an import, because the bundler does not know this built-in module.
  const { DatabaseSync } = (process as any).getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(path.join(key, "owner.lock"));
  try { db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS owner(pid INTEGER); COMMIT; BEGIN EXCLUSIVE"); }
  catch (e: any) {
    db.close();
    if (e?.errcode !== 5) throw e;
    throw Object.assign(new Error("Reeloveya is already running with this data folder, and only one program may change it. Stop the app first (Ctrl+C where it runs), then try again."), { status: 409, busy: true });
  }
  held.set(key, db);
}
export function disown(dir: string) { const key = path.resolve(dir), db = g.rvOwner?.get(key); if (db) { db.close(); g.rvOwner!.delete(key); } }

// Synchronous read-modify-write with atomic rename, by the one process that holds the lock.
export function jsonRepository(dir: () => string): Repository {
  const save = (db: Database) => {
    const file = path.join(dir(), "db.json"), fd = openSync(`${file}.tmp`, "w", 0o600);
    // On the disk before it takes the place of the earlier copy: a power cut must not leave an empty file.
    try { writeFileSync(fd, JSON.stringify(db, null, 1)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(`${file}.tmp`, file);
  };
  const load = (): Database => {
    const file = path.join(dir(), "db.json");
    if (!existsSync(file)) {
      own(dir());
      if (!existsSync(file)) { save(seed()); chmodSync(dir(), 0o700); }
    }
    return withDefaults(JSON.parse(readFileSync(file, "utf8")));
  };
  return {
    async read() { return load(); },
    async update(fn) {
      own(dir());
      const db = load();
      const result = fn(db);
      save(db);
      return result;
    },
    async close() { disown(dir()); },
  };
}
