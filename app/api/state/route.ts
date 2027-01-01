import { guarded } from "@/lib/http";
import { demoProfiles } from "@/lib/demo";
import { repo } from "@/lib/store";
import { aiChoice, config, providerProblem, providerStatuses } from "@/lib/env";
import { engine } from "@/lib/ai/registry";
import { ollamaHealth } from "@/lib/ai/ollama";
import { apifyStatus, reconcileImports } from "@/lib/apify/imports";
import { monthSpend } from "@/lib/billing";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => guarded(req, "editor", async who => {
  await reconcileImports();
  // Accounts, the ledger and file cache keys stay on the server.
  const { users, spend, aiCalls, audit, snapshots, editProjects, editMedia, editAnalyses, editReferences, editPlans, editJobs, clients, clientStyles, editMemory, batches, ...db } = await repo.read();
  void [editProjects, editMedia, editAnalyses, editReferences, editPlans, editJobs, clients, clientStyles, editMemory, batches]; // per owner: served by /api/edit only
  const c = config();
  const month = new Date().toISOString().slice(0, 7);
  const byProvider = Object.fromEntries(["apify", "openai", "anthropic", "sarvam"].map(p => [p, spend.filter(s => s.provider === p && s.at.startsWith(month)).reduce((a, s) => a + s.usd, 0)]));
  const selected = aiChoice(c);
  const local = await ollamaHealth();
  const ai = selected === "ollama"
    ? { selected, model: c.ollama.model, ready: local.running && local.modelInstalled, detail: local.detail }
    : selected === "openai" || selected === "anthropic" ? { selected, model: engine(selected, "script").models[0], ready: !providerProblem(selected, c), detail: "" } : { selected, model: "", ready: false, detail: "" };
  const ollama = {
    id: "ollama", name: "Ollama (local AI)",
    state: selected !== "ollama" ? "disabled" as const : ai.ready ? "configured" as const : "unavailable" as const,
    detail: `${selected === "ollama" ? `Selected, model ${c.ollama.model}` : "Not selected"}. ${local.detail}. No external cost.`,
  };
  return {
    ...db, activity: db.activity.filter(a => a.ownerId ? a.ownerId === who.id : !/^(Editing|Rough cut v|Edit v)/.test(a.text) || editProjects.some(p => p.ownerId === who.id && a.text.endsWith(`: ${p.name}`))), ai, assets: db.assets.map(({ cacheKey, ...a }) => a), demoProfiles, apify: await apifyStatus(),
    me: who, mode: c.mode, providers: [ollama, ...providerStatuses(c)],
    costs: { month: monthSpend({ spend } as never), budget: c.monthlyBudget, maxVideo: c.maxVideoCost, byProvider, aiCalls: aiCalls.slice(-10).reverse() },
    audit: audit.slice(-30).reverse(),
    snapshotCounts: snapshots.reduce<Record<string, number>>((m, s) => ({ ...m, [s.postId]: (m[s.postId] ?? 0) + 1 }), {}),
  };
});
