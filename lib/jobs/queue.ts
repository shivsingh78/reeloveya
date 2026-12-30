/** Render jobs: pg-boss when DATABASE_URL is set (durable), else an in-process queue backed by the stored render status. */
import { config } from "../env.ts";

type Handler = (id: string) => Promise<void>;
const g = globalThis as unknown as { rvQueue?: { live: Set<string>; waiting: [string, Handler][]; active: number; boss?: Promise<any> } };
const q = (g.rvQueue ??= { live: new Set(), waiting: [], active: 0 });
export const isLive = (id: string) => q.live.has(id);

async function bossFor(handler: Handler) {
  return (q.boss ??= (async () => {
    const { PgBoss } = await import("pg-boss");
    const c = config();
    const boss = new PgBoss({ connectionString: c.databaseUrl, monitorIntervalSeconds: 10 });
    boss.on("error", (e: Error) => console.error("job queue error:", e.message));
    await boss.start();
    await boss.createQueue("render", { policy: "exclusive", retryLimit: 1, retryDelay: 5, heartbeatSeconds: 30, expireInSeconds: c.render.timeoutSec + 300 });
    await boss.work("render", { batchSize: 1, localConcurrency: c.render.concurrency, pollingIntervalSeconds: 1 }, async ([job]: any[]) => {
      q.live.add(job.data.id);
      try { await handler(job.data.id); } finally { q.live.delete(job.data.id); }
    });
    return boss;
  })().catch(e => { q.boss = undefined; throw e; }));
}

function pump() {
  while (q.active < config().render.concurrency && q.waiting.length) {
    const [id, handler] = q.waiting.shift()!;
    q.active++;
    handler(id).catch(e => console.error("job failed", id, e?.message)).finally(() => { q.active--; q.live.delete(id); pump(); });
  }
}

export async function enqueueJob(id: string, handler: Handler) {
  if (q.live.has(id)) return;
  if (config().databaseUrl) {
    const boss = await bossFor(handler);
    await boss.send("render", { id }, { singletonKey: id });
    return;
  }
  q.live.add(id);
  q.waiting.push([id, handler]);
  pump();
}
export async function stopJobs() {
  const boss = q.boss && (await q.boss.catch(() => null));
  q.boss = undefined;
  await boss?.stop({ graceful: false });
}
