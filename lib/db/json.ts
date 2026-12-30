import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Database } from "../types.ts";
import type { Repository } from "./repository.ts";
import { seed, withDefaults } from "./seed.ts";

// Synchronous read-modify-write with atomic rename: safe for ONE server process only.
export function jsonRepository(dir: () => string): Repository {
  const load = (): Database => {
    const file = path.join(dir(), "db.json");
    if (!existsSync(file)) {
      mkdirSync(dir(), { recursive: true });
      writeFileSync(file, JSON.stringify(seed(), null, 1));
    }
    return withDefaults(JSON.parse(readFileSync(file, "utf8")));
  };
  return {
    async read() { return load(); },
    async update(fn) {
      const db = load();
      const result = fn(db);
      const file = path.join(dir(), "db.json");
      writeFileSync(file + ".tmp", JSON.stringify(db, null, 1));
      renameSync(file + ".tmp", file);
      return result;
    },
    async close() {},
  };
}
