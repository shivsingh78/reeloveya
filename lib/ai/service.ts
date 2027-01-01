import { z } from "zod";
import { reserve, settle } from "../billing.ts";
import { aiChoice, config, providerProblem } from "../env.ts";
import { jobHere, signalHere } from "../live/work.ts";
import { AppError, newId, now, repo } from "../store.ts";
import { loopbackUrl } from "./ollama.ts";
import type { AiId } from "./prefs.ts";
import { PROMPTS, type Task } from "./prompts.ts";
import { LlmError, type LlmProvider, type Picture } from "./provider.ts";
import { editingProblem, engine, isEditing, paid, priceOf } from "./registry.ts";
export { priceOf } from "./registry.ts";

export function assertAi(): AiId {
  const c = config(), choice = aiChoice(c);
  const no = (why: string) => new AppError(`AI provider unavailable. ${why}. Choose the demo template instead.`, 503);
  if (choice === "invalid") throw no("AI_PROVIDER must be ollama, openai, anthropic or template");
  if (choice === "template") throw no("The template writer is selected");
  if (choice === "ollama") { loopbackUrl(c.ollama.baseUrl); return choice; }
  const problem = providerProblem(choice, c);
  if (problem) throw no(problem);
  return choice;
}

/** Budget, call, validate, record. There is no fallback from one provider to another. */
export async function runTask<T extends Task>(
  task: T, user: string, options: { strong?: boolean; provider?: LlmProvider; check?: (value: any) => string; /** whose words are sent, for editing */ project?: { id?: string; cloud?: { provider: string } }; signal?: AbortSignal; use?: AiId; images?: Picture[] } = {},
): Promise<{ value: z.infer<(typeof PROMPTS)[T]["schema"]>; model: string; promptVersion: string; source: AiId; ms: number; usd: number }> {
  const id = options.use ?? assertAi(), ai = engine(id, task, options.strong);
  // Asked here too, right before anything is sent, so that no caller can forget it.
  const denied = isEditing(task) && paid(id) ? editingProblem(options.project) : "";
  if (denied) throw new AppError(denied, 403);
  const signal = options.signal ?? signalHere(), jobId = jobHere(), provider = options.provider ?? await ai.provider();
  const prompt = PROMPTS[task];
  const schema = z.toJSONSchema(prompt.schema) as Record<string, unknown>;
  delete schema.$schema;
  let lastError = "The AI request failed", total = 0;
  const started = Date.now();

  for (const model of ai.models) {
    const [inPrice, outPrice] = ai.paid ? priceOf(model) : [0, 0];
    const cost = (i: number, o: number) => (i * inPrice + o * outPrice) / 1e6;
    // Upper bound: at most one token per character of input.
    const worst = cost(prompt.system.length + user.length + 2000 + 6000 * (options.images?.length ?? 0), ai.maxOutput);
    let feedback = "", kind = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const job = ai.paid ? await reserve(id as "openai" | "anthropic", worst) : "";
      if (signal?.aborted) { if (job) await settle(job, 0, "cancelled before it was sent"); throw new AppError("Cancelled", 499); }
      let usage = { inputTokens: 0, outputTokens: 0 }, usd = 0, error = "";
      const began = Date.now();
      try {
        const result = await provider.complete({ model, system: prompt.system, user: user + feedback, schemaName: task, schema, maxOutputTokens: ai.maxOutput, signal, ...(options.images ? { images: options.images } : {}) });
        usage = result;
        usd = result.inputTokens || result.outputTokens ? cost(result.inputTokens, result.outputTokens) : worst;
        let json: unknown;
        try { json = JSON.parse(result.text); } catch { throw new LlmError("The model returned invalid JSON", true); }
        const parsed = prompt.schema.safeParse(json);
        if (!parsed.success) throw new LlmError(`The model response did not match the schema: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`, true);
        const problem = options.check?.(parsed.data);
        if (problem) throw new LlmError(problem, true);
        return { value: parsed.data as any, model, promptVersion: prompt.version, source: ai.id, ms: Date.now() - started, usd: total + usd };
      } catch (e) {
        if (e instanceof AppError) throw e;
        error = e instanceof LlmError ? e.message : "Unexpected provider error";
        if (e instanceof LlmError && e.billable && !usd) usd = worst;
        kind = e instanceof LlmError ? e.kind : "server";
        lastError = error;
        if (kind === "cancelled") throw new AppError("Cancelled", 499);
        feedback = `\n\nYour previous answer was rejected: ${error}. Return a corrected answer.`;
        if (!(e instanceof LlmError) || !e.billable) break; // request-level failure: try the next model
      } finally {
        total += usd;
        if (job) await settle(job, usd, `${usage.inputTokens} in / ${usage.outputTokens} out`);
        await repo.update(db => {
          db.aiCalls.push({ id: newId(), at: now(), task, provider: ai.id, ms: Date.now() - began, model, promptVersion: prompt.version, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, usd, ok: !error, error: error || undefined, kind: error ? kind : undefined, projectId: options.project?.id, jobId });
          db.aiCalls.splice(0, db.aiCalls.length - 500);
        });
      }
    }
  }
  // The editor carries on with rules when the model fails, so there something is saved.
  const carriesOn = task === "editplan" || task === "storyboard" || task === "agent";
  throw new AppError(`${lastError.replace(/\.$/, "")}.${carriesOn ? "" : " Nothing was saved."}`, 502);
}
