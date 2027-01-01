/** MOCKED: a local stand-in server answers. No model runs. Real inference: npm run test:ollama */
import "../block-external.mjs";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { env, tempData } from "./helpers";
const dir = tempData("ollama");
import { startMockOllama } from "../mock-ollama.mjs";
import { aiChoice, providerStatuses } from "../../lib/env";
import { loopbackUrl, ollamaHealth, ollamaProvider } from "../../lib/ai/ollama";
import { analyzeInsight, addInsight } from "../../lib/insights";
import { assertRenderable, createScript, regenerateScene, transition } from "../../lib/scripts";
import { enqueueRender } from "../../lib/render/queue";
import { repo } from "../../lib/store";

let behave: ((body: any) => any) | undefined;
const mock = await startMockOllama({ behave: (b: any) => behave?.(b) });
// A port that was just closed: nothing is listening there.
const stopped = await startMockOllama();
await stopped.close();
after(async () => { await mock.close(); rmSync(dir, { recursive: true, force: true }); });
const set = (vars: Record<string, string> = {}) => { env({ AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url, ...vars }); process.env.REELOVEYA_DATA_DIR = dir; };
beforeEach(async () => { behave = undefined; mock.requests.length = 0; set(); await repo.update(db => { db.scripts = []; db.insights = []; db.spend = []; db.aiCalls = []; }); });
const make = (language: "english" | "hindi" | "hinglish" = "english") => createScript({ topic: "Weekday offer", language, duration: 15 });
const nothingSaved = async () => assert.equal((await repo.read()).scripts.length, 0);

test("English, Hindi and Hinglish scripts with zero budgets: free, labelled, DRAFT", async () => {
  for (const language of ["english", "hindi", "hinglish"] as const) {
    const s = await make(language);
    assert.equal(s.status, "DRAFT");
    assert.equal(s.generation!.source, "ollama");
    assert.equal(s.generation!.usd, 0);
    assert.match(s.provider, /Ollama model qwen3:4b-instruct/);
    assert.equal(/[\u0900-\u097F]/.test(s.content.hook), language === "hindi");
  }
  const db = await repo.read();
  assert.equal(db.spend.length, 0);
  assert.ok(db.aiCalls.every(c => c.provider === "ollama" && c.usd === 0 && c.ms! >= 0));
  const sent = mock.requests[0];
  assert.equal(sent.think, false);
  assert.equal(sent.stream, true);
  assert.equal(sent.options.num_ctx, 4096);
  assert.equal(sent.format.additionalProperties, false);
});

test("analysis and scene rewrite use the local model; approval is still required to render", async () => {
  const i = await addInsight({ topic: "Cafe", observation: "Empty tables after lunch" });
  assert.equal((await analyzeInsight(i.id)).analysis!.source, "ollama");
  const s = await make();
  await transition(s.id, "submit", 1); await transition(s.id, "approve", 1);
  const next = await regenerateScene(s.id, 1, "shorter");
  assert.equal(next.version, 2);
  assert.equal(next.status, "DRAFT");
  assert.throws(() => assertRenderable(next), /approval/);
  await assert.rejects(enqueueRender(s.id), /approval/);
});

test("wrong language, invalid JSON and schema failures are retried once, then nothing is saved", async () => {
  for (const [text, message] of [["not json", /invalid JSON/], ['{"hook":1}', /schema/]] as const) {
    mock.requests.length = 0;
    behave = () => ({ text });
    await assert.rejects(make(), message);
    assert.equal(mock.requests.length, 2);
    await nothingSaved();
  }
  behave = () => ({ text: JSON.stringify({ hook: "English only", cta: "Save", scenes: [{ narration: "English.", visual: "v", onScreenText: "t", stockQuery: "q" }] }) });
  await assert.rejects(make("hindi"), /Devanagari/);
  let n = 0;
  behave = () => (n++ === 0 ? { text: "{" } : undefined);
  assert.equal((await make()).status, "DRAFT");
});

test("missing model, stopped server, crash and timeout give clear errors and no fallback", async () => {
  // A fully configured paid provider must still never be used.
  const paid = { APP_MODE: "live", AUTH_SECRET: "z".repeat(40), OPENAI_ENABLED: "true", OPENAI_API_KEY: "sk-canary", MONTHLY_API_BUDGET_USD: "5" };
  set({ ...paid, OLLAMA_MODEL: "absent:1b" });
  await assert.rejects(make(), /ollama pull absent:1b/);
  set({ ...paid, OLLAMA_BASE_URL: stopped.url });
  await assert.rejects(make(), /not running/);
  set(paid);
  behave = () => ({ drop: true });
  await assert.rejects(make(), /free memory/);
  set({ ...paid, OLLAMA_TIMEOUT_SEC: "1" });
  behave = () => ({ delay: 1500 });
  await assert.rejects(make(), /longer than 1 seconds/);
  await nothingSaved();
  assert.equal((await repo.read()).spend.length, 0);
});

test("provider switching keeps the old default and the paid controls", async () => {
  env(); assert.equal(aiChoice(), "template");
  env({ APP_MODE: "live" }); assert.equal(aiChoice(), "openai");
  set({ AI_PROVIDER: "template" });
  assert.match((await createScript({ topic: "T", language: "english", duration: 10 })).provider, /no AI model/);
  assert.equal(mock.requests.length, 0);
  set({ AI_PROVIDER: "openai" });
  await assert.rejects(createScript({ topic: "T", language: "english", duration: 10 }), /No API key is saved/);
  set({ AI_PROVIDER: "openai", APP_MODE: "live", OPENAI_ENABLED: "true", OPENAI_API_KEY: "k" });
  await assert.rejects(createScript({ topic: "T", language: "english", duration: 10 }), /MONTHLY_API_BUDGET_USD/);
  set({ AI_PROVIDER: "olama" });
  await assert.rejects(createScript({ topic: "T", language: "english", duration: 10, provider: "ai" }), /AI_PROVIDER must be/);
  assert.equal(providerStatuses().find(p => p.id === "openai")!.state, "disabled");
});

test("only loopback endpoints; health reports server and model", async () => {
  for (const ok of ["http://127.0.0.1:11434", "http://localhost:11434", "http://[::1]:11434"]) assert.ok(loopbackUrl(ok));
  for (const bad of ["http://192.168.1.5:11434", "http://example.com", "https://127.0.0.1:11434", "http://127.0.0.1.evil.com", "http://0.0.0.0:11434", "http://user@127.0.0.1:11434", "http://127.0.0.1:11434/x", "junk"])
    assert.throws(() => loopbackUrl(bad), /local address/, bad);
  set({ OLLAMA_BASE_URL: "http://10.0.0.1:11434" });
  await assert.rejects(make(), /local address/);
  set();
  assert.deepEqual([(await ollamaHealth()).running, (await ollamaHealth()).modelInstalled], [true, true]);
  set({ OLLAMA_BASE_URL: stopped.url });
  assert.equal((await ollamaHealth()).running, false);
});

test("a streamed reply is joined, and the counts come from its last piece", async () => {
  const pieces = [{ message: { content: '{"a":' } }, { message: { content: "1}" } }, { message: { content: "" }, done: true, done_reason: "stop", prompt_eval_count: 7, eval_count: 3 }];
  const provider = ollamaProvider({ baseUrl: "http://127.0.0.1:11434", model: "m", timeoutSec: 5, numCtx: 2048 }, (async () => new Response(pieces.map(p => JSON.stringify(p)).join("\n") + "\n")) as any);
  assert.deepEqual(await provider.complete({ model: "m", system: "s", user: "u", schemaName: "x", schema: {}, maxOutputTokens: 9 }), { text: '{"a":1}', inputTokens: 7, outputTokens: 3 });
});
