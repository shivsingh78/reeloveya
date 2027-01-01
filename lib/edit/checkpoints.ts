/** Where LangGraph keeps its place: PostgreSQL when configured, otherwise beside the records, in SQLite or in a file. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deserialize, serialize } from "node:v8";
import { MemorySaver, type BaseCheckpointSaver } from "@langchain/langgraph";
import { own } from "../db/json.ts";
import { database, usesJson } from "../db/sqlite.ts";
import { loadThread, saveThread, type Places } from "../db/threads.ts";
import { config } from "../env.ts";
import { dataDir } from "../store.ts";

class FileSaver extends MemorySaver {
  private file: string;
  constructor(file: string) {
    super();
    this.file = file;
    if (existsSync(file)) Object.assign(this, deserialize(readFileSync(file)));
  }
  private save() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, serialize({ storage: this.storage, writes: this.writes }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
  override async put(...args: Parameters<MemorySaver["put"]>) { const r = await super.put(...args); this.save(); return r; }
  override async putWrites(...args: Parameters<MemorySaver["putWrites"]>) { await super.putWrites(...args); this.save(); }
}

/** Keeps in memory only the runs that were asked for. */
class SqliteSaver extends MemorySaver {
  private dir: string;
  private have = new Set<string>();
  constructor(dir: string) { super(); this.dir = dir; }
  private want(config: { configurable?: Record<string, any> }) {
    const thread = String(config.configurable?.thread_id ?? "");
    if (thread && !this.have.has(thread)) { loadThread(database(this.dir), this as unknown as Places, thread); this.have.add(thread); }
    return thread;
  }
  private save(thread: string) { own(this.dir); saveThread(database(this.dir), this as unknown as Places, thread); }
  override async getTuple(...args: Parameters<MemorySaver["getTuple"]>) { this.want(args[0]); return super.getTuple(...args); }
  override async *list(...args: Parameters<MemorySaver["list"]>) { this.want(args[0]); yield* super.list(...args); }
  override async put(...args: Parameters<MemorySaver["put"]>) { const t = this.want(args[0]), r = await super.put(...args); this.save(t); return r; }
  override async putWrites(...args: Parameters<MemorySaver["putWrites"]>) { const t = this.want(args[0]); await super.putWrites(...args); this.save(t); }
}

const g = globalThis as unknown as { rvSavers?: Map<string, Promise<BaseCheckpointSaver>> };
export function checkpointer(): Promise<BaseCheckpointSaver> {
  const url = config().databaseUrl, key = url || path.join(dataDir(), "edits", "workflow.bin");
  const cache = (g.rvSavers ??= new Map());
  let saver = cache.get(key);
  if (!saver) {
    saver = (async () => {
      if (!url) return usesJson(dataDir()) ? new FileSaver(key) : new SqliteSaver(dataDir());
      const { PostgresSaver } = await import("@langchain/langgraph-checkpoint-postgres");
      const pg = PostgresSaver.fromConnString(url, { schema: "langgraph" });
      await pg.setup(); // creates only its own tables, in its own schema
      return pg;
    })();
    saver.catch(() => cache.delete(key));
    cache.set(key, saver);
  }
  return saver;
}
export async function closeCheckpoints() {
  for (const saver of g.rvSavers?.values() ?? []) await (await saver.catch(() => null) as any)?.end?.();
  g.rvSavers?.clear();
}
