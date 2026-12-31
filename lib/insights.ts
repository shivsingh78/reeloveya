import { analyzeHook, opportunitiesFor, trendScore } from "./analysis.ts";
import { parseInstagramUrl } from "./instagram.ts";
import { runTask } from "./ai/service.ts";
import { data as block } from "./ai/prompts.ts";
import { copiesSource } from "./ai/originality.ts";
import type { LlmProvider } from "./ai/provider.ts";
import { AppError, log, newId, now, repo } from "./store.ts";
import type { Insight, Metrics } from "./types.ts";

function metrics(input: any): Metrics | undefined {
  if (!input || Object.values(input).every(v => v === "" || v == null)) return;
  const m = Object.fromEntries(["views", "likes", "comments", "followers"].map(k => {
    const n = Number(input[k]);
    if (input[k] === "" || input[k] == null || !Number.isFinite(n) || n < 0) throw new AppError("Enter all four metrics as positive numbers, or leave them all empty");
    return [k, n];
  }));
  return m as unknown as Metrics;
}

/** Manual ingestion. */
export function addInsight(input: any, upload?: { file: string; info: string }): Promise<Insight> {
  const url = String(input.url ?? "").trim();
  const parsed = url ? parseInstagramUrl(url) : null;
  if (url && !parsed) throw new AppError("Enter a valid Instagram Reel or profile URL, such as https://www.instagram.com/reel/AbC123xyz/");
  const observation = String(input.observation ?? "").trim().slice(0, 500);
  const topic = String(input.topic ?? "").trim().slice(0, 100);
  if (!topic) throw new AppError("Topic is required for manual entries. Describe what you saw.");
  const m = metrics(input.metrics);
  const insight: Insight = {
    id: newId(), createdAt: now(), origin: upload ? "upload" : "manual", topic, observation,
    sourceUrl: parsed?.url, sourceKind: parsed?.kind, uploadFile: upload?.file, uploadInfo: upload?.info,
    metrics: m, score: m ? trendScore(m) : null,
    hookAnalysis: analyzeHook(observation), opportunities: opportunitiesFor(topic),
  };
  return repo.update(db => { db.insights.unshift(insight); log(db, `Insight added: ${topic}`); return insight; });
}

/** AI classification, hook and pattern analysis, and original content opportunities. */
export async function analyzeInsight(id: string, llm?: LlmProvider) {
  const db = await repo.read();
  const i = db.insights.find(x => x.id === id);
  if (!i) throw new AppError("Post not found", 404);
  const source = i.imported?.caption || i.observation;
  const result = await runTask("analyze", `Analyse this post.\n${block({ topic: i.topic, text: source, metrics: i.metrics ?? "unavailable", brandBrief: db.settings.brief })}`, {
    provider: llm,
    check: v => copiesSource([v.pattern, ...v.opportunities], source.split("\n")) ? "The analysis copies the source wording" : "",
  });
  return repo.update(d => {
    const target = d.insights.find(x => x.id === id);
    if (!target) throw new AppError("Post not found", 404);
    target.analysis = { ...result.value, model: result.model, promptVersion: result.promptVersion, source: result.source, ms: result.ms };
    return target;
  });
}
