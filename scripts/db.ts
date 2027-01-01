import "./env.ts";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { postgresRepository } from "../lib/db/postgres.ts";
import { seed, withDefaults } from "../lib/db/seed.ts";
import { FILE, localRepository } from "../lib/db/sqlite.ts";
import { config } from "../lib/env.ts";

const c = config();
if (!c.databaseUrl) throw new Error("Set DATABASE_URL first");
const repo = postgresRepository(c.databaseUrl);
await repo.migrate();
console.log("Migrations applied.");
if (process.argv.includes("--import")) {
  const file = path.join(c.storagePath, "db.json"), local = existsSync(path.join(c.storagePath, FILE)) ? localRepository(() => c.storagePath) : undefined;
  const source = local ? structuredClone(await local.read()) : existsSync(file) ? withDefaults(JSON.parse(readFileSync(file, "utf8"))) : seed();
  await local?.close();
  const done = await repo.update(db => {
    if (db.scripts.length || db.insights.length || db.users.length) return false;
    Object.assign(db, source);
    return true;
  });
  console.log(done ? `Imported ${source.scripts.length} scripts, ${source.insights.length} posts, ${source.renders.length} renders, ${source.users.length} users. The local data is left in place.` : "Database already has data; nothing imported.");
}
await repo.close();
