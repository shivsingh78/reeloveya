import { AppError } from "../store.ts";

export const PROFILE_ACTOR = "apify~instagram-profile-scraper";
export const REEL_ACTOR = "apify~instagram-reel-scraper";
export interface RunLimits { maxItems: number; maxUsd: number; timeoutSec: number }
export interface RunResult { items: unknown[]; usd?: number }
export interface Transport { run(actor: string, input: Record<string, unknown>, limits: RunLimits): Promise<RunResult> }

/** `charged` = money may have been spent even though the call failed. */
export class ProviderError extends AppError {
  charged: boolean; usd?: number;
  constructor(message: string, charged: boolean, usd?: number) { super(message, 502); this.charged = charged; this.usd = usd; }
}

const DONE = new Set(["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"]);
const reason = (status: number) =>
  status === 401 || status === 403 ? "Apify rejected the credentials" :
  status === 402 ? "Apify reports insufficient credit or a plan limit" :
  status === 429 ? "Apify rate limit reached. Try again in a minute" : `Apify returned HTTP ${status}`;

export function apifyTransport(token: string, fetcher: typeof fetch = fetch, sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))): Transport {
  const call = async (path: string, init: RequestInit = {}) =>
    fetcher(`https://api.apify.com/v2${path}`, {
      ...init, signal: AbortSignal.timeout(75_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
  // Only reads are retried. Starting a run is never retried, so it cannot be billed twice.
  const get = async (path: string) => {
    for (let attempt = 0; ; attempt++) {
      let res: Response | undefined;
      try { res = await call(path); } catch { if (attempt >= 3) throw new Error("Network error while talking to Apify"); }
      if (res?.ok) return res.json();
      if (res && ((res.status !== 429 && res.status < 500) || attempt >= 3)) throw new Error(reason(res.status));
      await sleep(500 * 2 ** attempt * (1 + Math.random()));
    }
  };

  return {
    async run(actor, input, limits) {
      const query = new URLSearchParams({ maxItems: String(limits.maxItems), maxTotalChargeUsd: limits.maxUsd.toFixed(4), timeout: String(limits.timeoutSec) });
      let started: Response;
      try { started = await call(`/acts/${actor}/runs?${query}`, { method: "POST", body: JSON.stringify(input) }); }
      catch { throw new ProviderError("No response while starting the Apify run. Check the Apify console before retrying.", true); }
      if (!started.ok) throw new ProviderError(reason(started.status), started.status >= 500);
      let run = (await started.json().catch(() => null))?.data;
      if (!/^[A-Za-z0-9]+$/.test(run?.id ?? "")) throw new ProviderError("Apify returned an unexpected response", true);
      const deadline = Date.now() + limits.timeoutSec * 1000;
      const usd = () => (typeof run.usageTotalUsd === "number" ? run.usageTotalUsd : undefined);
      try {
        while (!DONE.has(run.status)) {
          const left = Math.ceil((deadline - Date.now()) / 1000);
          if (left <= 0) {
            await call(`/actor-runs/${run.id}/abort`, { method: "POST" }).catch(() => {});
            throw new Error(`Apify run timed out after ${limits.timeoutSec}s and was asked to stop`);
          }
          run = (await get(`/actor-runs/${run.id}?waitForFinish=${Math.min(left, 60)}`)).data;
          if (!DONE.has(run.status)) await sleep(1000);
        }
        if (run.status !== "SUCCEEDED") throw new Error(`Apify run ended with status ${run.status}`);
        if (!/^[A-Za-z0-9]+$/.test(run.defaultDatasetId ?? "")) throw new Error("Apify returned no dataset");
        const items = await get(`/datasets/${run.defaultDatasetId}/items?clean=true&limit=${limits.maxItems}`);
        if (!Array.isArray(items)) throw new Error("Apify returned an unexpected dataset");
        return { items: items.slice(0, limits.maxItems), usd: usd() };
      } catch (e: any) {
        throw new ProviderError(e.message, true, usd());
      }
    },
  };
}
