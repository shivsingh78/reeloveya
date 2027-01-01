/** AI providers, keys, limits and consent. Every provider here is made up; nothing touches the network. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { env, LIVE, tempData } from "./helpers";
const dir = tempData("ai");
const { config, providerProblem } = await import("../../lib/env");
const { anthropicProvider } = await import("../../lib/ai/anthropic");
const { openaiProvider } = await import("../../lib/ai/openai");
const { LlmError, retryAfter } = await import("../../lib/ai/provider");
const { runTask } = await import("../../lib/ai/service");
const { editingProblem, worstCase } = await import("../../lib/ai/registry");
const { change, check, connect, disconnect, overview } = await import("../../lib/ai/integrations");
const { changePrefs, readPrefs } = await import("../../lib/ai/prefs");
const { setVaults, vault } = await import("../../lib/ai/vault");
const { asJob, stopWork } = await import("../../lib/live/work");
const { setSharing } = await import("../../lib/mcp/editor-tools");
const { createProject } = await import("../../lib/edit/service");
const { makePlan } = await import("../../lib/edit/plan");
const { authorize } = await import("../../lib/http");
const { repo } = await import("../../lib/store");
type Provider = import("../../lib/ai/provider").LlmProvider;

const KEY = "sk-ant-canary-0123456789abcdef", who = { id: "u1", email: "u1@test.local", role: "approver" as const };
/** Stands in for the operating system: what it stores is scrambled, and only it can undo it. */
const fakeVault = (over = {}) => { const kept = new Map<string, string>(); return { id: "fake", label: "a test vault", available: async () => true, save: async (n: string, s: string) => void kept.set(n, s), read: async (n: string) => kept.get(n) ?? "", drop: async (n: string) => void kept.delete(n), kept, ...over }; };
const set = (vars: Record<string, string> = {}) => { env(vars); process.env.REELOVEYA_DATA_DIR = dir; };
beforeEach(async () => { set({ APP_MODE: "live", AUTH_SECRET: LIVE.AUTH_SECRET }); rmSync(path.join(dir, "ai-settings.json"), { force: true }); setVaults([fakeVault()]); await repo.update(db => { db.spend = []; db.aiCalls = []; }); });
after(async () => { await repo.close(); rmSync(dir, { recursive: true, force: true }); });

const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const message = (text: string, stop = "end_turn") => json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: stop, content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }], usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 50 } });
const wrong = (status: number, type: string, text = "x", headers = {}) => json({ type: "error", error: { type, message: text } }, status, headers);
const ask = { model: "claude-opus-5-6", system: "s", user: "u", schemaName: "x", schema: { type: "object", properties: { a: { type: "string", maxLength: 5 } }, required: ["a"], additionalProperties: false }, maxOutputTokens: 100 };
const script = (...answers: (() => Response | Promise<Response>)[]) => { const sent: { url: string; init: any }[] = [], waits: number[] = []; return { sent, waits, fetch: (async (url: any, init: any) => { sent.push({ url: String(url), init }); return answers[Math.min(sent.length, answers.length) - 1](); }) as typeof fetch, sleep: async (ms: number) => void waits.push(ms) }; };
const fails = async (p: Promise<unknown>) => { try { await p; } catch (e) { assert.ok(e instanceof LlmError, String(e)); return e; } assert.fail("it should have failed"); };

test("Anthropic: the request is well formed, and the answer and its tokens are read", async () => {
  const s = script(() => message('{"a":"b"}')), r = await anthropicProvider(KEY, 5, s.fetch, s.sleep).complete(ask);
  assert.deepEqual(r, { text: '{"a":"b"}', inputTokens: 120, outputTokens: 50 });
  const body = JSON.parse(s.sent[0].init.body), headers = new Headers(s.sent[0].init.headers);
  assert.equal(s.sent[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(headers.get("authorization"), `Bearer ${KEY}`);
  assert.equal(body.output_config.format.type, "json_schema");
  assert.equal(body.output_config.format.schema.properties.a.maxLength, undefined, "limits the service does not accept are only described");
  assert.ok(!("temperature" in body) && !("tool_choice" in body));
});

test("Anthropic: each failure is told apart, and only harmless ones are tried again", async () => {
  const cases: [() => Response | Promise<Response>, string, number, boolean][] = [
    [() => wrong(401, "authentication_error"), "auth", 1, false],
    [() => wrong(402, "billing_error"), "quota", 1, false],
    [() => wrong(400, "invalid_request_error", "Your credit balance is too low to access the API"), "quota", 1, false],
    [() => wrong(400, "invalid_request_error", "bad schema"), "request", 1, false],
    [() => wrong(429, "rate_limit_error", "x", { "retry-after": "2" }), "rate", 3, false],
    [() => wrong(429, "rate_limit_error", "x", { "retry-after": "3600" }), "rate", 1, false],
    [() => wrong(529, "overloaded_error"), "server", 3, false],
    [() => message("", "refusal"), "refused", 1, true],
    [() => message('{"a"', "max_tokens"), "answer", 1, true],
    [() => message("", "schema_enforcement_failed"), "answer", 1, true],
    [() => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } })), "offline", 1, false],
    [() => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })), "timeout", 1, true],
  ];
  for (const [answer, kind, times, billable] of cases) {
    const s = script(answer), e = await fails(anthropicProvider(KEY, 5, s.fetch, s.sleep).complete(ask));
    assert.deepEqual([e.kind, s.sent.length, e.billable], [kind, times, billable], e.message);
    assert.ok(!e.message.includes(KEY));
    if (kind === "rate" && times === 3) assert.deepEqual(s.waits, [2000, 2000]);
  }
});

test("OpenAI: credit, limits and being offline are told apart; a lost answer is never sent twice", async () => {
  for (const [answer, kind, times] of [
    [() => json({ error: { type: "insufficient_quota" } }, 429), "quota", 1], [() => json({ error: {} }, 429, { "retry-after": "1" }), "rate", 3], [() => json({}, 401), "auth", 1],
    [() => Promise.reject(Object.assign(new TypeError("x"), { cause: { code: "ECONNREFUSED" } })), "offline", 1], [() => Promise.reject(new DOMException("late", "TimeoutError")), "timeout", 1],
  ] as [() => Response | Promise<Response>, string, number][]) {
    const s = script(answer), e = await fails(openaiProvider("sk-test-key-000000", 5, s.fetch, s.sleep).complete({ ...ask, model: "gpt-6-luna" }));
    assert.deepEqual([e.kind, s.sent.length], [kind, times], e.message);
  }
  assert.equal(retryAfter("2"), 2000); assert.equal(retryAfter("nonsense"), undefined);
});

test("a key is kept by the vault only, never given back, and forgotten on disconnect", async () => {
  const v = fakeVault(); setVaults([v]);
  await connect("anthropic", `  ${KEY}\n`);
  assert.equal(v.kept.get("anthropic"), KEY);
  const files = readdirSync(dir).filter(f => statSync(path.join(dir, f)).isFile());
  assert.ok(files.includes("ai-settings.json") && files.every(f => !readFileSync(path.join(dir, f)).includes(KEY)));
  const shown = JSON.stringify(await overview(who));
  assert.ok(!shown.includes(KEY) && !shown.includes("canary"));
  assert.match((await overview(who)).providers.find(p => p.id === "anthropic")!.evidence.text, /budget/i, "a key alone allows nothing");
  await change({ monthlyUsd: 1 }); await change({ provider: "anthropic" });
  await disconnect("anthropic");
  assert.equal(v.kept.size, 0);
  assert.equal(config().aiProvider, "template", "nothing keeps pointing at a service without a key");
  await assert.rejects(change({ provider: "anthropic" }), /No API key/);
});

test("a key is refused without protection, when damaged in storage, and when it is a subscription sign-in", async () => {
  setVaults([fakeVault({ available: async () => false })]);
  await assert.rejects(connect("anthropic", KEY), /never saved unprotected/);
  setVaults([fakeVault({ read: async () => "something else" })]);
  await assert.rejects(connect("anthropic", KEY), /could not be stored safely/);
  assert.deepEqual(readPrefs(dir).keys, {});
  setVaults([fakeVault()]);
  await assert.rejects(connect("anthropic", "sk-ant-oat01-abcdefghijkl"), /subscription/);
  await assert.rejects(connect("openai", KEY), /Anthropic key/);
});

test("Windows protection: a made-up key survives, its file is unreadable, and a moved one does not open", async t => {
  setVaults(undefined);
  const v = await vault();
  if (v?.id !== "windows") return t.skip("no Windows here");
  await connect("anthropic", KEY);
  const file = path.join(dir, "keys", "anthropic.dpapi"), text = readFileSync(file, "utf8");
  assert.ok(!text.includes(KEY) && !Buffer.from(text, "base64").includes(KEY));
  setVaults(undefined); // as after a restart
  const { readKey } = await import("../../lib/ai/vault");
  assert.equal(await readKey(dir, "anthropic", "windows"), KEY);
  const { copyFileSync } = await import("node:fs");
  copyFileSync(file, path.join(dir, "keys", "openai.dpapi"));
  await assert.rejects(readKey(dir, "openai", "windows"), /Enter it again/);
  await disconnect("anthropic");
  assert.ok(!existsSync(file));
});

const answering = (value: unknown, seen?: any[]): Provider => ({ name: "fake", complete: async r => { seen?.push(r); return { text: JSON.stringify(value), inputTokens: 1000, outputTokens: 100 }; } });
const ready = async (limits = {}) => { await connect("anthropic", KEY); await change({ monthlyUsd: 1, ...limits }); await change({ provider: "anthropic" }); };

test("limits: the server's setting wins, one request, one day and one month are each capped before anything is sent", async () => {
  await ready();
  const seen: any[] = [], go = () => runTask("ping", "x", { provider: answering({ ready: true }, seen) });
  const r = await go();
  assert.equal(r.source, "anthropic"); assert.ok(Math.abs(r.usd - (1000 * 4 + 100 * 20) / 1e6) < 1e-12);
  const db = await repo.read();
  assert.deepEqual([db.spend.length, db.spend[0].provider, db.aiCalls[0].inputTokens], [1, "anthropic", 1000]);
  await change({ requestUsd: 0.001 }); await assert.rejects(go(), /more than the limit/); await change({ requestUsd: null });
  await change({ requestsPerDay: 1 }); await assert.rejects(go(), /for today/); await change({ requestsPerDay: "" });
  await change({ monthlyUsd: 0.01 }); await assert.rejects(go(), /would be exceeded/); await change({ monthlyUsd: 5 });
  process.env.MONTHLY_API_BUDGET_USD = "0"; assert.equal(config().monthlyBudget, 0); await assert.rejects(go(), /unavailable/);
  process.env.MONTHLY_API_BUDGET_USD = "2"; assert.equal(config().monthlyBudget, 2); await change({ monthlyUsd: 1 }); assert.equal(config().monthlyBudget, 1);
  process.env.ANTHROPIC_ENABLED = "false"; assert.match(providerProblem("anthropic"), /ANTHROPIC_ENABLED/); delete process.env.ANTHROPIC_ENABLED;
  assert.equal(seen.length, 1, "nothing that was refused was sent");
});

test("a chosen model is the only one asked, needs a price, and a failure does not move to another", async () => {
  await ready();
  await assert.rejects(change({ model: { id: "anthropic", name: "claude-future-9" } }), /No price/);
  await change({ model: { id: "anthropic", name: "claude-future-9", price: [3, 9] } });
  assert.ok(Math.abs(worstCase("claude-future-9", 1000, 1000) - (3000 * 3 + 1000 * 9) / 1e6) < 1e-12);
  const asked: string[] = [];
  await assert.rejects(runTask("ping", "x", { provider: { name: "f", complete: async r => { asked.push(r.model); throw new LlmError("down", false, false, "server"); } } }), /down/);
  assert.deepEqual(asked, ["claude-future-9"]);
  const call = (await repo.read()).aiCalls.at(-1)!;
  assert.deepEqual([call.ok, call.kind, call.usd], [false, "server", 0]);
});

test("stopping a job stops its request, books the possible cost and asks nobody else", async () => {
  await ready();
  let calls = 0;
  const hanging: Provider = { name: "h", complete: r => { calls++; return new Promise((_, no) => r.signal!.addEventListener("abort", () => no(new LlmError("Cancelled", true, false, "cancelled")))); } };
  const work = asJob("job-1", () => runTask("ping", "x", { provider: hanging }));
  setTimeout(() => stopWork("job-1"), 50);
  await assert.rejects(work, /Cancelled/);
  const db = await repo.read();
  assert.equal(calls, 1);
  assert.deepEqual([db.aiCalls.at(-1)!.kind, db.aiCalls.at(-1)!.jobId, db.spend.at(-1)!.usd > 0], ["cancelled", "job-1", true]);
});

test("a project's words go only to the company its owner named, and only when paid editing is on", async () => {
  await ready();
  const made = await createProject(who, { name: "Secret", aspect: "9:16" } as any), one = async () => (await repo.read()).editProjects.find(p => p.id === made.id)!;
  const seen: any[] = [], plan = async () => runTask("editplan", "words", { provider: answering({ keep: [], captionPosition: "bottom", captionSize: "medium", transition: "cut", zoom: "none", rationale: "ok" }, seen), project: await one() });
  await assert.rejects(plan(), /not switched on/);
  await change({ paidEditing: true }); await assert.rejects(plan(), /may not be sent to Anthropic/);
  await assert.rejects(runTask("editplan", "words", { provider: answering({}, seen) }), /may not be sent/, "a caller that names no project is refused");
  await assert.rejects(setSharing({ ...who, id: "u2" }, made.id, { cloud: "anthropic" }), /not found/i);
  await setSharing(who, made.id, { cloud: "openai" }); await assert.rejects(plan(), /may not be sent to Anthropic/);
  assert.equal(seen.length, 0);
  await setSharing(who, made.id, { cloud: "anthropic" }); assert.equal(editingProblem(await one()), "");
  assert.equal((await plan()).source, "anthropic"); assert.equal(seen.length, 1);
  assert.equal((await repo.read()).aiCalls.at(-1)!.projectId, made.id);
  assert.equal((await one()).sharing, undefined, "an AI app gets no access through this");
  await setSharing(who, made.id, { cloud: "" }); await assert.rejects(plan(), /may not be sent/);
});

test("without permission the plan is made by rules, and says so", async () => {
  await ready();
  const media: any = { id: "m", projectId: "p", role: "raw", name: "a.mp4", probe: { duration: 6, width: 1080, height: 1920, fps: 30, hasAudio: true } };
  const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], frames: [], fades: 0, transcript: { status: "done", detail: "", segments: [{ start: 0, end: 5, text: "Hello there", words: [{ start: 0, end: 2, word: "Hello" }, { start: 2, end: 5, word: "there" }] }] } };
  const seen: any[] = [], made = await makePlan({ projectId: "p", aspect: "9:16", sources: [{ media, analysis }], refs: [], brief: {} }, answering({}, seen));
  assert.equal(seen.length, 0); assert.equal(made.planner.source, "fallback"); assert.match(made.planner.note, /no model was asked/i);
});

test("the status shows only what was seen with the present key", async () => {
  await ready();
  const look = async () => (await overview(who)).providers.find(p => p.id === "anthropic")!.evidence;
  assert.equal((await look()).level, "unproven");
  const real = globalThis.fetch;
  const say = (r: () => Response) => { globalThis.fetch = (async (u: any, i: any) => String(u).includes("anthropic.com") ? r() : real(u, i)) as typeof fetch; };
  try {
    say(() => json({ data: [{ id: "claude-opus-5-6", type: "model" }], has_more: false })); await check("anthropic"); assert.equal((await look()).level, "key");
    await runTask("ping", "x", { provider: answering({ ready: true }) }); assert.equal((await look()).level, "works");
    await change({ model: { id: "anthropic", name: "claude-haiku-5-5" } }); assert.equal((await look()).level, "key", "another model proves nothing about this one"); await change({ model: { id: "anthropic", name: "claude-opus-5-6" } });
    say(() => wrong(401, "authentication_error")); await check("anthropic"); assert.deepEqual([(await look()).level, (await look()).text], ["failing", "Anthropic rejected the API key"]);
    await new Promise(r => setTimeout(r, 5)); await connect("anthropic", `${KEY}-new`); assert.equal((await look()).level, "unproven", "what an earlier key did proves nothing about this one");
  } finally { globalThis.fetch = real; }
});

test("folders for AI apps: a real folder is accepted; a drive, the app's own data and nonsense are not", async () => {
  const ok = path.join(dir, "..", `.e2e-data-videos-${process.pid}`); mkdirSync(ok);
  try {
    await change({ mediaDirs: [ok] }); assert.equal(config().mcpMediaDirs.length, 1);
    for (const bad of ["/", dir, path.dirname(dir), "relative", "/no/such/folder"]) await assert.rejects(change({ mediaDirs: [bad] }), /folder|drive/, bad);
  } finally { rmSync(ok, { recursive: true }); }
});

test("a damaged settings file switches everything off, and other websites cannot change settings", async () => {
  changePrefs(dir, p => { p.mcp = true; p.monthlyUsd = 50; }); assert.ok(config().mcpEnabled);
  const { writeFileSync } = await import("node:fs"); writeFileSync(path.join(dir, "ai-settings.json"), "{broken");
  assert.deepEqual([config().mcpEnabled, config().monthlyBudget], [false, 0]);
  set({ APP_MODE: "demo" });
  const from = (origin?: string) => authorize(new Request("http://127.0.0.1:3100/api/ai", { method: "POST", headers: { host: "127.0.0.1:3100", ...(origin ? { origin } : {}) } }));
  await repo.update(db => { db.users = []; });
  await from(); await from("http://127.0.0.1:3100");
  for (const o of ["https://evil.example", "http://127.0.0.1:9999", "null"]) await assert.rejects(from(o), /another website/);
});
