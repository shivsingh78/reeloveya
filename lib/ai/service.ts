import { z } from "zod";
import { reserve, settle } from "../billing.ts";
import { aiChoice, config, providerProblem } from "../env.ts";
import { loopbackUrl, ollamaProvider } from "./ollama.ts";
import { AppError, newId, now, repo } from "../store.ts";
import { openaiProvider } from "./openai.ts";
import { PROMPTS, type Task } from "./prompts.ts";
import { LlmError, type LlmProvider } from "./provider.ts";

/** USD per million tokens [input, output]; standard tier, checked 2026-12-30. Override with OPENAI_PRICES="model:in:out,…". */
const PRICES: Record<string, [number, number]> = {
  "gpt-6-luna": [0.1, 0.5], "gpt-5.4-nano": [0.2, 1.25], "gpt-5.4-mini": [0.75, 4.5], "gpt-6.1-terra": [1, 5],
};
export function priceOf(model: string): [number, number] {
  for (const entry of config().openai.prices.split(",")) {
    const [name, input, output] = entry.trim().split(":");
    if (name === model && Number(input) >= 0 && Number(output) >= 0) return [Number(input), Number(output)];
  }
  if (PRICES[model]) return PRICES[model];
  throw new AppError(`No price known for model ${model}. Add it to OPENAI_PRICES so spending can be capped.`, 402);
}

export function assertAi() {
  const c = config(), choice = aiChoice(c);
  const no = (why: string) => new AppError(`AI provider unavailable. ${why}. Choose the demo template instead.`, 503);
  if (choice === "invalid") throw no("AI_PROVIDER must be ollama, openai or template");
  if (choice === "template") throw no("The template writer is selected");
  if (choice === "ollama") { loopbackUrl(c.ollama.baseUrl); return choice; }
  const problem = providerProblem("openai", c);
  if (problem) throw no(problem);
  return choice;
}

/** What differs between providers. Local inference is free, so it never touches the ledger. */
function engine(task: Task, strong: boolean | undefined, injected?: LlmProvider) {
  const id = assertAi();
  const c = config();
  if (id === "ollama") {
    // Edit planning is followed by a render, so the model is released at once.
    const edit = task === "editplan";
    // A storyboard is several calls in a row, so the model stays loaded between them.
    return { id, paid: false, models: [c.ollama.model], maxOutput: edit ? 600 : task === "storyboard" ? 1200 : task === "agent" ? 700 : 1500, price: (): [number, number] => [0, 0], provider: injected ?? ollamaProvider(edit ? { ...c.ollama, keepAlive: 0 } : c.ollama) };
  }
  const o = c.openai;
  const primary = strong ? o.strongModel : task === "analyze" ? o.analysisModel : o.scriptModel;
  return { id, paid: true, models: [...new Set([primary, o.strongModel])], maxOutput: MAX_OUTPUT, price: priceOf, provider: injected ?? openaiProvider(o.key, o.timeoutSec) };
}

const MAX_OUTPUT = 8000; // includes reasoning tokens
/** Budget, call, validate, record. There is no fallback from one provider to another. */
export async function runTask<T extends Task>(
  task: T, user: string, options: { strong?: boolean; provider?: LlmProvider; check?: (value: any) => string } = {},
): Promise<{ value: z.infer<(typeof PROMPTS)[T]["schema"]>; model: string; promptVersion: string; source: "ollama" | "openai"; ms: number; usd: number }> {
  const ai = engine(task, options.strong, options.provider);
  const prompt = PROMPTS[task];
  const schema = z.toJSONSchema(prompt.schema) as Record<string, unknown>;
  delete schema.$schema;
  let lastError = "The AI request failed", total = 0;
  const started = Date.now();

  for (const model of ai.models) {
    const [inPrice, outPrice] = ai.price(model);
    const cost = (i: number, o: number) => (i * inPrice + o * outPrice) / 1e6;
    // Upper bound: at most one token per character of input.
    const worst = cost(prompt.system.length + user.length + 2000, ai.maxOutput);
    let feedback = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const job = ai.paid ? await reserve("openai", worst) : "";
      let usage = { inputTokens: 0, outputTokens: 0 }, usd = 0, error = "";
      const began = Date.now();
      try {
        const result = await ai.provider.complete({ model, system: prompt.system, user: user + feedback, schemaName: task, schema, maxOutputTokens: ai.maxOutput });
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
        lastError = error;
        feedback = `\n\nYour previous answer was rejected: ${error}. Return a corrected answer.`;
        if (!(e instanceof LlmError) || !e.billable) break; // request-level failure: try the next model
      } finally {
        total += usd;
        if (job) await settle(job, usd, `${usage.inputTokens} in / ${usage.outputTokens} out`);
        await repo.update(db => {
          db.aiCalls.push({ id: newId(), at: now(), task, provider: ai.id, ms: Date.now() - began, model, promptVersion: prompt.version, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, usd, ok: !error, error: error || undefined });
          db.aiCalls.splice(0, db.aiCalls.length - 500);
        });
      }
    }
  }
  // The editor carries on with rules when the model fails, so there something is saved.
  const carriesOn = task === "editplan" || task === "storyboard" || task === "agent";
  throw new AppError(`${lastError.replace(/\.$/, "")}.${carriesOn ? "" : " Nothing was saved."}`, 502);
}
