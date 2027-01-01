/** Vendor boundary: implement this to add another model provider, then list it in registry.ts. */
/** data is base64. */
export interface Picture { mime: "image/jpeg"; data: string }
export interface LlmRequest { model: string; system: string; user: string; schemaName: string; schema: object; maxOutputTokens: number; signal?: AbortSignal; images?: Picture[] }
export interface LlmResult { text: string; inputTokens: number; outputTokens: number }
export interface LlmProvider { name: string; complete(req: LlmRequest): Promise<LlmResult>; /** free of charge; also proves the key */ models?(signal?: AbortSignal): Promise<string[]> }

/** auth: key refused. quota: no credit. rate: too many requests. answer: it replied, but not usably. */
export type LlmErrorKind = "auth" | "quota" | "rate" | "timeout" | "offline" | "server" | "refused" | "answer" | "request" | "cancelled";
export class LlmError extends Error {
  billable: boolean; retryable: boolean; kind: LlmErrorKind; waitMs?: number;
  constructor(message: string, billable = false, retryable = false, kind: LlmErrorKind = billable ? "answer" : "request", waitMs?: number) { super(message); this.billable = billable; this.retryable = retryable; this.kind = kind; this.waitMs = waitMs; }
}
export const cancelled = (sent: boolean) => new LlmError("Cancelled", sent, false, "cancelled");

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;
const sleeping: Sleep = (ms, signal) => new Promise((resolve, reject) => {
  const stop = () => { clearTimeout(t); reject(cancelled(false)); }, t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
});
const LONGEST_WAIT = 30_000;
/** At most three tries, and only after an answer that says nothing was done. A provider that asks for a longer wait than is
 *  reasonable to sit through is not asked again. */
export async function retrying<T>(once: () => Promise<T>, signal?: AbortSignal, sleep: Sleep = sleeping): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw cancelled(false);
    try { return await once(); } catch (e) {
      const wait = e instanceof LlmError ? e.waitMs ?? 800 * 2 ** attempt : 0;
      if (!(e instanceof LlmError) || !e.retryable || attempt >= 2 || wait > LONGEST_WAIT) throw e;
      await sleep(wait, signal);
    }
  }
}
/** "Retry-After" in seconds or as a date. */
export function retryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}
/** True when the connection was never made, so nothing can have been charged. */
export const neverSent = (e: any): boolean => ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"].includes(e?.code) || (!!e?.cause && neverSent(e.cause));
