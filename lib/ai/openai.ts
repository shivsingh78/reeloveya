import { LlmError, type LlmProvider } from "./provider.ts";

export function openaiProvider(key: string, timeoutSec = 60, fetcher: typeof fetch = fetch, sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))): LlmProvider {
  return {
    name: "openai",
    async complete(req) {
      const body = JSON.stringify({
        model: req.model, max_output_tokens: req.maxOutputTokens,
        input: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
        text: { format: { type: "json_schema", name: req.schemaName, schema: req.schema, strict: true } },
      });
      let res: Response | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          res = await fetcher("https://api.openai.com/v1/responses", { method: "POST", body, signal: AbortSignal.timeout(timeoutSec * 1000), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" } });
        } catch {
          // The request may have reached the model, so do not send it again; count it as billable.
          throw new LlmError("OpenAI did not respond in time", true, false);
        }
        if (res.status === 429) {
          // Same status as a rate limit, but waiting will not help.
          const code = ((await res.clone().json().catch(() => null)) as any)?.error?.type;
          if (code === "insufficient_quota") throw new LlmError("The OpenAI account has no credits left. Add credits in OpenAI billing.");
        }
        if (res.status !== 429 && res.status < 500) break;
        if (attempt < 2) await sleep(800 * 2 ** attempt);
      }
      if (!res!.ok) {
        const reason = res!.status === 401 ? "OpenAI rejected the API key" : res!.status === 429 ? "OpenAI rate limit reached" : `OpenAI returned HTTP ${res!.status}`;
        throw new LlmError(reason, false, res!.status === 429 || res!.status >= 500);
      }
      const data: any = await res!.json().catch(() => null);
      if (data?.status !== "completed") throw new LlmError(`OpenAI response was ${data?.status ?? "unreadable"}`, true);
      const parts: any[] = (data.output ?? []).filter((o: any) => o.type === "message").flatMap((o: any) => o.content ?? []);
      if (parts.some(p => p.type === "refusal")) throw new LlmError("The model declined this request", true);
      return {
        text: parts.filter(p => p.type === "output_text").map(p => p.text).join(""),
        inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0,
      };
    },
  };
}
