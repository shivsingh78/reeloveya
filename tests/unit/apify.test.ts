import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after } from "node:test";
import { env as clean, tempData, LIVE as BASE } from "./helpers";
import { apifyConfig } from "../../lib/apify/config";
import { apifyTransport, ProviderError, REEL_ACTOR, type Transport } from "../../lib/apify/client";
import { normalizePost, normalizeProfile } from "../../lib/apify/normalize";
import { reconcileImports, startImport } from "../../lib/apify/imports";
import { addWatch, runDueWatch } from "../../lib/apify/watch";
import { repo } from "../../lib/store";

const dir = tempData("apify");
after(() => rmSync(dir, { recursive: true, force: true }));
const env = (vars: Record<string, string>) => { clean(vars); process.env.REELOVEYA_DATA_DIR = dir; };
const LIVE = { ...BASE, APIFY_ENABLED: "true", APIFY_API_TOKEN: "test-token", APIFY_AUTHORIZED_BY: "unit test", APIFY_MAX_USD_PER_IMPORT: "0.1", APIFY_MIN_INTERVAL_SEC: "0", APIFY_CACHE_HOURS: "0" };
const imported = async (url: string, t?: Transport) => {
  const { job, done } = await startImport(url, t);
  await done;
  return (await repo.read()).imports.find(j => j.id === job.id)!;
};
const posts = async () => (await repo.read()).insights.filter(i => i.origin === "apify");
beforeEach(async () => { env({}); await repo.update(db => { db.imports = []; db.spend = []; db.profiles = []; db.insights = []; db.snapshots = []; db.watches = []; }); });

test("live stays locked without mode, token, authorization and budget", async () => {
  env({ APIFY_SYNTHETIC: "false" });
  await assert.rejects(startImport("https://www.instagram.com/shop/"), /off/);
  env({ APIFY_ENABLED: "true", APIFY_API_TOKEN: "x", APIFY_SYNTHETIC: "false" });
  assert.match(apifyConfig().problem, /APP_MODE=live, APIFY_AUTHORIZED_BY, MONTHLY_API_BUDGET_USD/);
  await assert.rejects(startImport("https://www.instagram.com/shop/"), /locked/);
  env({ ...LIVE, MONTHLY_API_BUDGET_USD: "0" });
  assert.equal(apifyConfig().mode, "off");
  // Live mode never falls back to synthetic data.
  env({ APP_MODE: "live" });
  assert.equal(apifyConfig().mode, "off");
});

test("normalization rejects bad responses and hides unavailable values", () => {
  assert.equal(normalizePost({ error: "x" }), null);
  assert.equal(normalizePost({ shortCode: "../../etc", ownerUsername: "a" }), null);
  assert.equal(normalizeProfile({ username: "a" }), null); // no private flag: cannot confirm it is public
  const p = normalizePost({ shortCode: "AbC123xyz", ownerUsername: "shop", likesCount: -1, commentsCount: "7", videoPlayCount: 10, url: "javascript:alert(1)", timestamp: "nonsense" })!;
  assert.deepEqual(p.metrics, { views: 10 });
  assert.equal(p.postedAt, undefined);
  assert.ok(!("url" in p));
});

test("profile import scores posts; re-import updates instead of duplicating", async () => {
  const first = await imported("https://www.instagram.com/cafe.one/");
  assert.equal(first.status, "completed");
  assert.equal(first.added, 4);
  assert.ok((await posts()).every(i => i.score !== null && i.imported?.synthetic));
  const second = await imported("https://www.instagram.com/cafe.one/");
  assert.equal(second.added, 0);
  assert.equal(second.updated, 4);
  assert.equal((await posts()).length, 4);
  // The same Reel imported by URL is the same entry.
  await imported((await posts())[0].sourceUrl!);
  assert.equal((await posts()).length, 4);
});

test("private, missing and failed imports save nothing; thin data is flagged", async () => {
  for (const [url, message] of [["private_shop", /private/], ["missing_shop", /not available/], ["fail_shop", /timed out/]] as const) {
    const job = await imported(`https://www.instagram.com/${url}/`);
    assert.equal(job.status, "failed");
    assert.match(job.message, message);
  }
  assert.equal((await posts()).length, 0);
  assert.equal((await repo.read()).profiles.length, 0);
  const thin = await imported("https://www.instagram.com/reel/THINabc123/");
  assert.equal(thin.status, "insufficient");
  assert.equal((await posts())[0].score, null);
  assert.deepEqual((await posts())[0].imported!.missing, ["views", "likes"]);
});

test("limits: collection size, per-import cost, monthly budget, rate, concurrency", async () => {
  env({ APIFY_MAX_RESULTS: "2" });
  assert.equal((await imported("https://www.instagram.com/small/")).added, 2);
  env({ APIFY_MAX_IMPORTS_PER_DAY: "1" });
  await assert.rejects(startImport("https://www.instagram.com/again/"), /Daily/);
  env({ APIFY_MIN_INTERVAL_SEC: "60" });
  await assert.rejects(startImport("https://www.instagram.com/again/"), /Wait 60/);
  env({});
  const running = await startImport("https://www.instagram.com/slow_one/");
  await assert.rejects(startImport("https://www.instagram.com/other/"), /Another import/);
  await running.done;
  const never: Transport = { run: async () => assert.fail("must not call the provider") };
  env({ ...LIVE, APIFY_MAX_USD_PER_IMPORT: "0.001" });
  await assert.rejects(startImport("https://www.instagram.com/shop/", never), /per-import/);
  env({ ...LIVE, MONTHLY_API_BUDGET_USD: "0.01" });
  await assert.rejects(startImport("https://www.instagram.com/shop/", never), /Monthly/);
  env({ ...LIVE, APIFY_ALLOWED_HANDLES: "ourbrand" });
  await assert.rejects(startImport("https://www.instagram.com/shop/", never), /authorized list/);
});

test("live accounting: charged failures count, a private profile stops before posts", async () => {
  env(LIVE);
  await imported("https://www.instagram.com/shop/", { run: async () => { throw new ProviderError("timed out", true); } });
  assert.ok((await repo.read()).spend[0].usd > 0);
  await imported("https://www.instagram.com/shop/", { run: async () => { throw new ProviderError("bad credentials", false); } });
  assert.equal((await repo.read()).spend.at(-1)!.usd, 0);
  const calls: string[] = [];
  await imported("https://www.instagram.com/shop/", { run: async a => { calls.push(a); return { items: [{ username: "shop", private: true }] }; } });
  assert.equal(calls.length, 1);
});

test("an import interrupted by a restart is marked failed", async () => {
  await repo.update(db => { db.imports.push({ id: "old", createdAt: new Date().toISOString(), url: "u", synthetic: true, status: "running", message: "", added: 0, updated: 0, skipped: 0, costUsd: 0 }); });
  await reconcileImports();
  assert.equal((await repo.read()).imports[0].status, "failed");
});

test("monitoring takes a snapshot per run and only runs when due", async () => {
  await addWatch("https://www.instagram.com/watched.cafe/", 24, "tester");
  await assert.rejects(addWatch("https://www.instagram.com/watched.cafe/", 24, "tester"), /already/);
  await assert.rejects(addWatch("https://www.instagram.com/reel/AbC123xyz/", 24, "tester"), /profile/);
  const t = Date.now();
  assert.ok(await runDueWatch(t));
  assert.equal((await repo.read()).snapshots.length, 4);
  assert.equal(await runDueWatch(t + 3_600_000), null);
  assert.ok(await runDueWatch(t + 25 * 3_600_000));
  const db = await repo.read();
  assert.equal(db.snapshots.length, 8);
  assert.equal(db.insights.length, 4);
});

// The HTTP client is exercised against a fake fetch: no network.
const fake = (handler: (url: string, init: RequestInit) => [number, unknown]) => {
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    const [status, body] = handler(url, init);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { seen, transport: apifyTransport("secret-token", f, async () => {}) };
};
const limits = { maxItems: 3, maxUsd: 0.05, timeoutSec: 30 };

test("client sends limits, keeps the token in a header and retries reads only", async () => {
  let reads = 0;
  const { seen, transport } = fake((url, init) =>
    init.method === "POST" ? [201, { data: { id: "run1", status: "READY" } }]
    : url.includes("/actor-runs/") ? (reads++ === 0 ? [429, {}] : [200, { data: { id: "run1", status: "SUCCEEDED", defaultDatasetId: "ds1", usageTotalUsd: 0.008 } }])
    : [200, [{ a: 1 }]]);
  const r = await transport.run(REEL_ACTOR, { username: ["x"] }, limits);
  assert.deepEqual(r, { items: [{ a: 1 }], usd: 0.008 });
  assert.match(seen[0].url, /maxItems=3&maxTotalChargeUsd=0\.0500&timeout=30/);
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, "Bearer secret-token");
  assert.ok(seen.every(s => !s.url.includes("secret-token")));
  assert.equal(seen.filter(s => s.init.method === "POST").length, 1);
});

test("client aborts on timeout and never re-starts a run", async () => {
  const late = fake((url, init) => init.method === "POST" ? [201, { data: { id: "run2", status: "RUNNING" } }] : [200, { data: {} }]);
  await assert.rejects(late.transport.run(REEL_ACTOR, {}, { ...limits, timeoutSec: 0 }), /timed out/);
  assert.ok(late.seen.some(s => s.url.endsWith("/actor-runs/run2/abort")));
  const limited = fake(() => [429, {}]);
  await assert.rejects(limited.transport.run(REEL_ACTOR, {}, limits), /rate limit/);
  assert.equal(limited.seen.length, 1);
});
