/** Local inference through Ollama's native API. Loopback only, no key, no external cost. */
import { request } from "node:http";
import { config } from "../env.ts";
import { AppError } from "../store.ts";
import { cancelled, LlmError, type LlmProvider } from "./provider.ts";

export function loopbackUrl(value: string): URL {
  let u: URL | undefined;
  try { u = new URL(value); } catch {}
  const host = u?.hostname ?? "";
  if (!u || u.protocol !== "http:" || u.username || u.password || u.pathname !== "/" || u.search || !(host === "localhost" || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host)))
    throw new AppError("OLLAMA_BASE_URL must be a local address such as http://127.0.0.1:11434", 503);
  return u;
}

// One generation at a time: a laptop cannot hold two model contexts and a render.
const g = globalThis as unknown as { rvOllama?: { tail: Promise<unknown>; queued: number } };
async function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const q = (g.rvOllama ??= { tail: Promise.resolve(), queued: 0 });
  if (q.queued >= 3) throw new AppError("The local model is busy. Try again when the current generation finishes.", 429);
  q.queued++;
  const run = q.tail.then(fn);
  q.tail = run.catch(() => {});
  try { return await run; } finally { q.queued--; }
}

/** Joins the streamed pieces; the last one carries the counts. */
function collect(raw: string): any {
  let content = "", last: any = null;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try { last = JSON.parse(line); } catch { continue; }
    content += last?.message?.content ?? "";
  }
  return last && { ...last, message: { ...last.message, content } };
}

/** Like fetch, for one loopback POST. The built-in fetch gives up after 300 s without a first byte whatever limit is asked
 *  for, and Ollama sends nothing until it has loaded the model and read the prompt. Redirects are not followed. */
const post = ((url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
  // An aborted request reports only "aborted"; the signal knows whether that was the time limit.
  const fail = (e: Error) => reject(init.signal?.aborted ? init.signal.reason : e);
  const req = request(url, { method: init.method, headers: init.headers as Record<string, string>, signal: init.signal ?? undefined }, res => {
    const parts: Buffer[] = [];
    res.on("data", d => parts.push(d)).on("error", fail).on("end", () => resolve(new Response(Buffer.concat(parts), { status: res.statusCode })));
  });
  req.on("error", fail).end(init.body as string);
})) as unknown as typeof fetch;

export interface OllamaOptions { baseUrl: string; model: string; timeoutSec: number; numCtx: number; numThread?: number; keepAlive?: string | number }

export function ollamaProvider(o: OllamaOptions, fetcher: typeof fetch = post): LlmProvider {
  return {
    name: "ollama",
    complete: req => oneAtATime(async () => {
      if (req.signal?.aborted) throw cancelled(false); // while it waited for its turn
      const url = new URL("/api/chat", loopbackUrl(o.baseUrl));
      let res: Response, data: any;
      if (req.images) {
        // A model that cannot see answers all the same, and makes something up.
        const about: any = await fetcher(new URL("/api/show", url).href, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: req.model }) }).then(r => r.ok ? r.json() : null).catch(() => null);
        if (about && !about.capabilities?.includes("vision")) throw new LlmError(`The model ${req.model} cannot look at pictures. Choose one that can under AI Integrations`);
      }
      const began = Date.now();
      try {
        res = await fetcher(url.href, {
          method: "POST", redirect: "error", cache: "no-store", signal: req.signal ? AbortSignal.any([req.signal, AbortSignal.timeout(o.timeoutSec * 1000)]) : AbortSignal.timeout(o.timeoutSec * 1000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: req.model, stream: true, think: false, format: req.schema,
            keep_alive: o.keepAlive ?? "2m", // free the memory soon, so rendering has room
            options: { num_ctx: o.numCtx, num_predict: req.maxOutputTokens, temperature: 0.5, ...(o.numThread ? { num_thread: o.numThread } : {}) },
            messages: [
              { role: "system", content: `${req.system}\nReply only with JSON that matches this schema: ${JSON.stringify(req.schema)}` },
              { role: "user", content: req.user, ...(req.images ? { images: req.images.map(p => p.data) } : {}) },
            ],
          }),
        });
        // Streamed, so a slow generation is not cut off by the client's wait for a first reply.
        data = collect(await res.text());
      } catch (e: any) {
        if (req.signal?.aborted) throw cancelled(false);
        if (["TimeoutError", "AbortError"].includes(e?.name) || /TIMEOUT|ETIMEDOUT/.test(e?.cause?.code ?? e?.code ?? "")) {
          const waited = Math.min(o.timeoutSec, Math.max(1, Math.round((Date.now() - began) / 1000)));
          throw new LlmError(`Ollama took longer than ${waited} seconds with ${req.model}. The model may be too large for this computer's free memory: set OLLAMA_MODEL to a smaller one, close other programs, or raise OLLAMA_TIMEOUT_SEC.`, false, false, "timeout");
        }
        // A dropped connection means the server was there and died; anything else means it was not reachable.
        if (["ECONNRESET", "UND_ERR_SOCKET"].includes(e?.cause?.code ?? e?.code)) throw new LlmError("Ollama stopped while running the model, usually because there is not enough free memory.");
        throw new LlmError(`Ollama is not running at ${url.origin}. Start it with: ollama serve`, false, false, "offline");
      }
      if (res.status === 404) throw new LlmError(`The model ${req.model} is not downloaded. Run: ollama pull ${req.model}`);
      if (!res.ok) throw new LlmError(`Ollama error: ${String(data?.error ?? `HTTP ${res.status}`).slice(0, 200)}`);
      if (data?.done_reason === "length") throw new LlmError("The local model ran out of room before finishing", true);
      return { text: String(data?.message?.content ?? ""), inputTokens: data?.prompt_eval_count ?? 0, outputTokens: data?.eval_count ?? 0 };
    }),
  };
}

export interface OllamaHealth { running: boolean; modelInstalled: boolean; detail: string }
const cached = globalThis as unknown as { rvHealth?: { key: string; at: number; value: OllamaHealth } };
/** Asks the local server which models it has. Never loads a model or downloads anything. */
export async function ollamaHealth(fetcher: typeof fetch = fetch): Promise<OllamaHealth> {
  const { baseUrl, model } = config().ollama;
  const key = `${baseUrl}|${model}`;
  if (cached.rvHealth?.key === key && Date.now() - cached.rvHealth.at < 10_000) return cached.rvHealth.value;
  let value: OllamaHealth;
  try {
    const res = await fetcher(new URL("/api/tags", loopbackUrl(baseUrl)).href, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(1500) });
    const names: string[] = ((await res.json()) as any).models.map((m: any) => m.name);
    const found = names.includes(model) || names.includes(`${model}:latest`);
    value = { running: true, modelInstalled: found, detail: found ? "Server running, model downloaded" : `Server running. Model not downloaded: ollama pull ${model}` };
  } catch (e) {
    value = { running: false, modelInstalled: false, detail: e instanceof AppError ? e.message : "Server not reachable. Start it with: ollama serve" };
  }
  cached.rvHealth = { key, at: Date.now(), value };
  return value;
}

/** Asks Ollama to drop the model so a video render has the memory. Failure is harmless. */
export async function unloadOllama(fetcher: typeof fetch = fetch) {
  const { baseUrl, model } = config().ollama;
  try {
    await fetcher(new URL("/api/generate", loopbackUrl(baseUrl)).href, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(5000) });
  } catch {}
}
