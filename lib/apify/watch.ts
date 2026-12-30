/** Profile monitoring: periodic re-imports that add metric snapshots. All import limits still apply. */
import { parseInstagramUrl } from "../instagram.ts";
import { AppError, newId, now, repo } from "../store.ts";
import { startImport } from "./imports.ts";

export async function addWatch(url: unknown, hours: unknown, by: string) {
  const target = typeof url === "string" ? parseInstagramUrl(url) : null;
  if (target?.kind !== "profile") throw new AppError("Monitoring needs a profile URL");
  const intervalHours = Number(hours);
  if (![6, 12, 24, 168].includes(intervalHours)) throw new AppError("Interval must be 6, 12, 24 or 168 hours");
  return repo.update(db => {
    if (db.watches.some(w => w.url === target.url)) throw new AppError("That profile is already monitored", 409);
    if (db.watches.length >= 20) throw new AppError("Monitoring is limited to 20 profiles");
    const w = { id: newId(), url: target.url, intervalHours, createdAt: now(), createdBy: by };
    db.watches.push(w);
    return w;
  });
}
export const removeWatch = (id: string) => repo.update(db => { db.watches = db.watches.filter(w => w.id !== id); return { ok: true }; });

/** Runs at most one due watch per call. */
export async function runDueWatch(at = Date.now()) {
  const due = (await repo.read()).watches.find(w => !w.lastRunAt || at - Date.parse(w.lastRunAt) >= w.intervalHours * 3_600_000);
  if (!due) return null;
  let message = "Import started";
  let done: Promise<void> | undefined;
  try { done = (await startImport(due.url)).done; }
  catch (e) { message = e instanceof AppError ? e.message : "Could not start"; }
  await repo.update(db => {
    const w = db.watches.find(x => x.id === due.id);
    if (w) Object.assign(w, { lastRunAt: new Date(at).toISOString(), lastMessage: message });
  });
  await done;
  return { id: due.id, message };
}
