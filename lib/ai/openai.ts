import { cancelled, LlmError, neverSent, retryAfter, retrying, type LlmProvider, type Sleep } from "./provider.ts";

const API = "https://api.openai.com/v1";
export function openaiProvider(key: string, timeoutSec = 60, fetcher: typeof fetch = fetch, sleep?: Sleep): LlmProvider {
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const limit = (signal: AbortSignal | undefined, sec: number) => signal ? AbortSignal.any([signal, AbortSignal.timeout(sec * 1000)]) : AbortSignal.timeout(sec * 1000);
  async function refuse(res: Response): Promise<never> {
    // Same status as a rate limit, but waiting will not help.
    const code = res.status === 429 ? ((await res.json().catch(() => null)) as any)?.error : undefined;
    if (code?.type === "insufficient_quota" || code?.code === "insufficient_quota") throw new LlmError("The OpenAI account has no credits left. Add credits in OpenAI billing.", false, false, "quota");
    if (res.status === 401) throw new LlmError("OpenAI rejected the API key", false, false, "auth");
    if (res.status === 403) throw new LlmError("OpenAI does not allow this key, country or model", false, false, "auth");
    if (res.status === 429) throw new LlmError("OpenAI rate limit reached", false, true, "rate", retryAfter(res.headers.get("retry-after")));
    throw new LlmError(`OpenAI returned HTTP ${res.status}`, false, res.status >= 500, res.status >= 500 ? "server" : "request");
  }
  return {
    name: "openai",
    complete: req => retrying(async () => {
      let res: Response;
      try {
        res = await fetcher(`${API}/responses`, { method: "POST", signal: limit(req.signal, timeoutSec), headers, redirect: "error", body: JSON.stringify({
          model: req.model, max_output_tokens: req.maxOutputTokens, store: false,
          input: [{ role: "system", content: req.system }, { role: "user", content: req.images ? [...req.images.map(p => ({ type: "input_image", image_url: `data:${p.mime};base64,${p.data}`, detail: "high" })), { type: "input_text", text: req.user }] : req.user }],
          text: { format: { type: "json_schema", name: req.schemaName, schema: req.schema, strict: true } },
        }) });
      } catch (e) {
        if (req.signal?.aborted) throw cancelled(true);
        if (neverSent(e)) throw new LlmError("OpenAI cannot be reached. Check the internet connection.", false, false, "offline");
        // The request may have reached the model, so do not send it again; count it as billable.
        throw new LlmError("OpenAI did not respond in time", true, false, "timeout");
      }
      if (!res.ok) await refuse(res);
      const data: any = await res.json().catch(() => null);
      if (!data && req.signal?.aborted) throw cancelled(true);
      if (data?.status !== "completed") throw new LlmError(`OpenAI response was ${data?.status ?? "unreadable"}`, true);
      const parts: any[] = (data.output ?? []).filter((o: any) => o.type === "message").flatMap((o: any) => o.content ?? []);
      if (parts.some(p => p.type === "refusal")) throw new LlmError("The model declined this request", true, false, "refused");
      return { text: parts.filter(p => p.type === "output_text").map(p => p.text).join(""), inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 };
    }, req.signal, sleep),
    async models(signal) {
      let res: Response;
      try { res = await fetcher(`${API}/models`, { headers, redirect: "error", signal: limit(signal, 20) }); }
      catch { throw new LlmError("OpenAI cannot be reached. Check the internet connection.", false, false, "offline"); }
      if (!res.ok) await refuse(res);
      const ids: string[] = (((await res.json().catch(() => null)) as any)?.data ?? []).map((m: any) => String(m?.id ?? ""));
      return ids.filter(id => /^(gpt-|o\d)/.test(id) && !/audio|realtime|image|transcribe|tts|search|instruct/.test(id)).sort().slice(0, 100);
    },
  };
}
