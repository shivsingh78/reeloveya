/** npm run db:sqlite            moves data/db.json into SQLite (stop the app first); db.json is kept in data/backups
 *  npm run db:sqlite -- --check  tries it on a copy and changes nothing
 *  npm run db:sqlite -- --back   returns to db.json
 *  npm run db:sqlite -- --backup makes a copy of the SQLite file */
import "./env.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { backup, database, toJson, toSqlite } from "../lib/db/sqlite.ts";
import { config } from "../lib/env.ts";

const dir = config().storagePath, asked = process.argv.slice(2), tell = (c: Record<string, number>) => Object.entries(c).map(([k, n]) => `${n} ${k}`).join(", ");
try {
  if (asked.includes("--check")) {
    const into = mkdtempSync(path.join(tmpdir(), "reeloveya-check-"));
    try { const r = await toSqlite(dir, { into }); console.log(`Would move ${tell(r.counts)} and ${r.threads} workflow runs. The copy read back the same. Nothing was changed.`); }
    finally { rmSync(into, { recursive: true, force: true }); }
  } else if (asked.includes("--back")) { const r = await toJson(dir); console.log(`Back in db.json: ${tell(r.counts)}. The SQLite file is kept as ${r.kept}`); }
  else if (asked.includes("--backup")) console.log(`Saved ${backup(database(dir), dir, "manual")}`);
  else { const r = await toSqlite(dir); console.log(`Moved ${tell(r.counts)} and ${r.threads} workflow runs. db.json is kept as ${r.kept}`); }
} catch (e: any) { console.error(e.message); process.exitCode = 1; }
