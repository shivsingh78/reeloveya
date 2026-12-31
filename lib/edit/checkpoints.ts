/** Where LangGraph keeps its place: PostgreSQL when configured, otherwise a file beside the JSON store. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deserialize, serialize } from "node:v8";
import { MemorySaver, type BaseCheckpointSaver } from "@langchain/langgraph";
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

const g = globalThis as unknown as { rvSavers?: Map<string, Promise<BaseCheckpointSaver>> };
export function checkpointer(): Promise<BaseCheckpointSaver> {
  const url = config().databaseUrl, key = url || path.join(dataDir(), "edits", "workflow.bin");
  const cache = (g.rvSavers ??= new Map());
  let saver = cache.get(key);
  if (!saver) {
    saver = (async () => {
      if (!url) return new FileSaver(key);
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
