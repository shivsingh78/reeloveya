import { guarded } from "@/lib/http";
import { demoProfiles } from "@/lib/demo";
import { repo } from "@/lib/store";
import { config, providerStatuses } from "@/lib/env";
import { apifyStatus, reconcileImports } from "@/lib/apify/imports";
import { monthSpend } from "@/lib/billing";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => guarded(req, "editor", async who => {
  await reconcileImports();
  // Accounts, the ledger and file cache keys stay on the server.
  const { users, spend, aiCalls, audit, snapshots, ...db } = await repo.read();
  const c = config();
  const month = new Date().toISOString().slice(0, 7);
  const byProvider = Object.fromEntries(["apify", "openai", "sarvam"].map(p => [p, spend.filter(s => s.provider === p && s.at.startsWith(month)).reduce((a, s) => a + s.usd, 0)]));
  return {
    ...db, assets: db.assets.map(({ cacheKey, ...a }) => a), demoProfiles, apify: await apifyStatus(),
    me: who, mode: c.mode, providers: providerStatuses(c),
    costs: { month: monthSpend({ spend } as never), budget: c.monthlyBudget, maxVideo: c.maxVideoCost, byProvider, aiCalls: aiCalls.slice(-10).reverse() },
    audit: audit.slice(-30).reverse(),
    snapshotCounts: snapshots.reduce<Record<string, number>>((m, s) => ({ ...m, [s.postId]: (m[s.postId] ?? 0) + 1 }), {}),
  };
});
