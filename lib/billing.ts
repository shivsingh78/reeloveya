/** Reserve-then-settle ledger shared by all paid providers. Fails closed. */
import { config } from "./env.ts";
import { AppError, newId, now, repo } from "./store.ts";
import type { Database, Spend } from "./types.ts";

export const monthSpend = (db: Database) => db.spend.filter(s => s.at.slice(0, 7) === now().slice(0, 7)).reduce((a, s) => a + s.usd, 0);

/** Call inside repo.update so the check and the reservation are atomic. */
export function reserveIn(db: Database, provider: NonNullable<Spend["provider"]>, usd: number, videoId?: string, jobId = newId()) {
  const c = config();
  if (!(c.monthlyBudget > 0)) throw new AppError("MONTHLY_API_BUDGET_USD is not set, so paid calls are blocked", 402);
  if (monthSpend(db) + usd > c.monthlyBudget + 1e-9) throw new AppError(`Monthly API budget of $${c.monthlyBudget} would be exceeded`, 402);
  if (videoId) {
    if (!(c.maxVideoCost > 0)) throw new AppError("MAX_VIDEO_COST_USD is not set, so paid video steps are blocked", 402);
    const used = db.spend.filter(s => s.videoId === videoId).reduce((a, s) => a + s.usd, 0);
    if (used + usd > c.maxVideoCost + 1e-9) throw new AppError(`Per-video limit of $${c.maxVideoCost} would be exceeded`, 402);
  }
  db.spend.push({ jobId, at: now(), usd, provider, videoId });
  return jobId;
}
export const reserve = (provider: NonNullable<Spend["provider"]>, usd: number, videoId?: string) => repo.update(db => reserveIn(db, provider, usd, videoId));
export const settle = (jobId: string, usd: number, units?: string) => repo.update(db => {
  const s = db.spend.find(x => x.jobId === jobId);
  if (s) { s.usd = usd; s.units = units; }
});
