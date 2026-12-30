import { z } from "zod";
import { reserve, settle } from "../billing.ts";
import { config, providerProblem } from "../env.ts";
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
  const problem = providerProblem("openai");
  if (problem) throw new AppError(`AI provider unavailable. ${problem}. Choose the demo template instead.`, 503);
}

const MAX_OUTPUT = 4000;
/** Budget, call, validate, record. Tries the chosen model, then the fallback. */
export async function runTask<T extends Task>(
  task: T, user: string, options: { strong?: boolean; provider?: LlmProvider; check?: (value: any) => string } = {},
): Promise<{ value: z.infer<(typeof PROMPTS)[T]["schema"]>; model: string; promptVersion: string }> {
  assertAi();
  const c = config().openai;
  const prompt = PROMPTS[task];
  const primary = options.strong ? c.strongModel : task === "analyze" ? c.analysisModel : c.scriptModel;
  const models = [...new Set([primary, c.strongModel])];
  const provider = options.provider ?? openaiProvider(c.key, c.timeoutSec);
  const schema = z.toJSONSchema(prompt.schema) as Record<string, unknown>;
  delete schema.$schema;
  let lastError = "The AI request failed";

  for (const model of models) {
    const [inPrice, outPrice] = priceOf(model);
    const cost = (i: number, o: number) => (i * inPrice + o * outPrice) / 1e6;
    // Upper bound: at most one token per character of input.
    const worst = cost(prompt.system.length + user.length + 2000, MAX_OUTPUT);
    let feedback = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const job = await reserve("openai", worst);
      let usage = { inputTokens: 0, outputTokens: 0 }, usd = 0, error = "";
      try {
        const result = await provider.complete({ model, system: prompt.system, user: user + feedback, schemaName: task, schema, maxOutputTokens: MAX_OUTPUT });
        usage = result;
        usd = result.inputTokens || result.outputTokens ? cost(result.inputTokens, result.outputTokens) : worst;
        let json: unknown;
        try { json = JSON.parse(result.text); } catch { throw new LlmError("The model returned invalid JSON", true); }
        const parsed = prompt.schema.safeParse(json);
        if (!parsed.success) throw new LlmError(`The model response did not match the schema: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`, true);
        const problem = options.check?.(parsed.data);
        if (problem) throw new LlmError(problem, true);
        return { value: parsed.data as any, model, promptVersion: prompt.version };
      } catch (e) {
        error = e instanceof LlmError ? e.message : "Unexpected provider error";
        if (e instanceof LlmError && e.billable && !usd) usd = worst;
        lastError = error;
        feedback = `\n\nYour previous answer was rejected: ${error}. Return a corrected answer.`;
        if (!(e instanceof LlmError) || !e.billable) break; // request-level failure: try the next model
      } finally {
        await settle(job, usd, `${usage.inputTokens} in / ${usage.outputTokens} out`);
        await repo.update(db => {
          db.aiCalls.push({ id: newId(), at: now(), task, model, promptVersion: prompt.version, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, usd, ok: !error, error: error || undefined });
          db.aiCalls.splice(0, db.aiCalls.length - 500);
        });
      }
    }
  }
  throw new AppError(`${lastError}. Nothing was saved.`, 502);
}
