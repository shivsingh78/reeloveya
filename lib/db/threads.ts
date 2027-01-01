/** Where the workflow stands, one row for each run, so that one project's step does not rewrite all the others. */
import type { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";

export interface Places { storage: Record<string, unknown>; writes: Record<string, unknown> }
/** LangGraph names a write by [thread, namespace, checkpoint] as JSON. */
const threadOf = (key: string) => String((JSON.parse(key) as unknown[])[0]);
export const savedThread = (p: Places, thread: string) => serialize({ storage: p.storage[thread], writes: Object.fromEntries(Object.entries(p.writes).filter(([k]) => threadOf(k) === thread)) });
export function loadThread(db: DatabaseSync, p: Places, thread: string) {
  const row = db.prepare("SELECT data FROM workflow WHERE thread = ?").get(thread) as { data: Uint8Array } | undefined;
  if (!row) return;
  const saved = deserialize(row.data) as Places;
  p.storage[thread] = saved.storage;
  Object.assign(p.writes, saved.writes);
}
export function loadedThreads(db: DatabaseSync): Places {
  const p: Places = { storage: {}, writes: {} };
  for (const { thread } of db.prepare("SELECT thread FROM workflow").all() as { thread: string }[]) loadThread(db, p, thread);
  return p;
}
export const saveThread = (db: DatabaseSync, p: Places, thread: string) =>
  void db.prepare("INSERT INTO workflow VALUES (?, ?) ON CONFLICT (thread) DO UPDATE SET data = excluded.data").run(thread, savedThread(p, thread));
