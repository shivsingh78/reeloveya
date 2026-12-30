import { randomUUID } from "node:crypto";
import { jsonRepository } from "./db/json.ts";
import { postgresRepository } from "./db/postgres.ts";
import type { Repository } from "./db/repository.ts";
import { config } from "./env.ts";
import type { Database } from "./types.ts";

export const dataDir = () => config().storagePath;
export const newId = () => randomUUID().slice(0, 8);
export const now = () => new Date().toISOString();

const g = globalThis as unknown as { reeloveyaRepo?: { key: string; repo: Repository } };
const current = (): Repository => {
  const url = config().databaseUrl;
  const key = url || "json";
  if (g.reeloveyaRepo?.key !== key) g.reeloveyaRepo = { key, repo: url ? postgresRepository(url) : jsonRepository(dataDir) };
  return g.reeloveyaRepo.repo;
};
/** PostgreSQL when DATABASE_URL is set, otherwise the local JSON file. */
export const repo: Repository = {
  read: () => current().read(),
  update: fn => current().update(fn),
  close: async () => { await g.reeloveyaRepo?.repo.close(); delete g.reeloveyaRepo; },
};

export function log(db: Database, text: string) {
  db.activity.unshift({ id: newId(), at: now(), text });
  db.activity.length = Math.min(db.activity.length, 30);
}

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
