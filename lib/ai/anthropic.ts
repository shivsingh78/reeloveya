/** Claude through Anthropic's own API and their own library. An API key is billed to a Console account; a claude.ai
 *  subscription is not used here and cannot be. */
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { cancelled, LlmError, neverSent, retryAfter, retrying, type LlmProvider, type Sleep } from "./provider.ts";

function explain(e: unknown, signal?: AbortSignal): LlmError {
  if (e instanceof LlmError) return e;
  if (signal?.aborted || e instanceof Anthropic.APIUserAbortError) return cancelled(true);
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new LlmError("Anthropic did not respond in time", true, false, "timeout");
  if (e instanceof Anthropic.APIConnectionError) return neverSent(e) ? new LlmError("Anthropic cannot be reached. Check the internet connection.", false, false, "offline") : new LlmError("The connection to Anthropic broke off", true, false, "timeout");
  if (e instanceof Anthropic.APIError) {
    const type = (e as any).type as string | undefined, status = e.status ?? 0;
    // An account without credit can also answer with a plain 400, told apart only by its words.
    if (status === 402 || type === "billing_error" || (status === 400 && /credit balance is too low/i.test(e.message))) return new LlmError("The Anthropic account has no credits left. Add credits in the Claude Console under Billing.", false, false, "quota");
    if (status === 401) return new LlmError("Anthropic rejected the API key", false, false, "auth");
    if (status === 403) return new LlmError("Anthropic does not allow this key, country or model", false, false, "auth");
    if (status === 404) return new LlmError("Anthropic does not know this model, or the account may not use it", false, false, "request");
    if (status === 429) return new LlmError("Anthropic rate limit reached", false, true, "rate", retryAfter(e.headers?.get("retry-after")));
    if (status >= 500) return new LlmError(status === 529 ? "Anthropic is overloaded right now" : `Anthropic returned HTTP ${status}`, false, true, "server");
    return new LlmError(`Anthropic refused the request (HTTP ${status})`, false, false, "request");
  }
  return new LlmError("Anthropic's answer could not be read", true);
}

export function anthropicProvider(key: string, timeoutSec = 120, fetcher?: typeof fetch, sleep?: Sleep): LlmProvider {
  // Nothing is taken from the environment, and the library does not resend by itself: a request that ran out of time may
  // have been answered and charged, and each request is reserved in the budget once.
  const client = () => new Anthropic({ apiKey: key, authToken: null, baseURL: "https://api.anthropic.com", maxRetries: 0, timeout: timeoutSec * 1000, logLevel: "off", ...(fetcher ? { fetch: fetcher } : {}) });
  return {
    name: "anthropic",
    complete: req => retrying(async () => {
      try {
        const r = await client().messages.create({
          model: req.model, max_tokens: req.maxOutputTokens, system: req.system, messages: [{ role: "user", content: req.images ? [...req.images.map(p => ({ type: "image" as const, source: { type: "base64" as const, media_type: p.mime, data: p.data } })), { type: "text" as const, text: req.user }] : req.user }],
          output_config: { ...(/^claude-(opus|sonnet|haiku|fable)-5/.test(req.model) ? { effort: "medium" as const } : {}), format: jsonSchemaOutputFormat(req.schema as any) },
        }, { signal: req.signal });
        if (r.stop_reason === "refusal") throw new LlmError("The model declined this request", true, false, "refused");
        if (r.stop_reason !== "end_turn") throw new LlmError(r.stop_reason === "max_tokens" ? "The model ran out of room before finishing" : `The model stopped early (${r.stop_reason})`, true);
        const u = r.usage;
        return { text: r.content.flatMap(b => b.type === "text" ? [b.text] : []).join(""), inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens };
      } catch (e) { throw explain(e, req.signal); }
    }, req.signal, sleep),
    async models(signal) {
      try { return (await client().models.list({ limit: 100 }, { signal, timeout: 20_000 })).data.map(m => m.id); } catch (e) { throw explain(e, signal); }
    },
  };
}
