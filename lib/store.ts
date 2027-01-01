import { randomUUID } from "node:crypto";
import { postgresRepository } from "./db/postgres.ts";
import type { Repository } from "./db/repository.ts";
import { localRepository } from "./db/sqlite.ts";
import { config } from "./env.ts";
import { announce, look } from "./live/events.ts";
import type { Database } from "./types.ts";

export const dataDir = () => config().storagePath;
export const newId = () => randomUUID().slice(0, 8);
export const now = () => new Date().toISOString();

const g = globalThis as unknown as { reeloveyaRepo?: { key: string; repo: Repository } };
const current = (): Repository => {
  const url = config().databaseUrl;
  const key = url || "local";
  if (g.reeloveyaRepo?.key !== key) g.reeloveyaRepo = { key, repo: url ? postgresRepository(url) : localRepository(dataDir) };
  return g.reeloveyaRepo.repo;
};
/** PostgreSQL when DATABASE_URL is set, otherwise the SQLite file of this computer, or db.json where that is still in use. */
export const repo: Repository = {
  read: () => current().read(),
  // Every change passes here, so nobody who watches a project can be forgotten. They are told only once it is saved.
  update: async fn => {
    let seen: ReturnType<typeof look>[] = [];
    const result = await current().update(db => { const before = look(db), r = fn(db); seen = [before, look(db)]; return r; })
      .catch(e => { throw e?.busy ? new AppError(e.message, 409) : e; });
    announce(seen[0], seen[1]);
    return result;
  },
  close: async () => { await g.reeloveyaRepo?.repo.close(); delete g.reeloveyaRepo; },
};

/** With an owner, only that person sees the entry: names of projects and clients are theirs. */
export function log(db: Database, text: string, ownerId?: string) {
  db.activity.unshift({ id: newId(), at: now(), text, ...(ownerId ? { ownerId } : {}) });
  db.activity.length = Math.min(db.activity.length, 30);
}

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
