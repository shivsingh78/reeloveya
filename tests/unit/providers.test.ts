/** All provider behaviour here is exercised against fake responses. Nothing touches the network. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { env, tempData, LIVE } from "./helpers";
const dir = tempData("providers");
import { config, providerProblem, providerStatuses } from "../../lib/env";
import { reserve, settle } from "../../lib/billing";
import { repo } from "../../lib/store";
import { openaiProvider } from "../../lib/ai/openai";
import { LlmError, type LlmProvider } from "../../lib/ai/provider";
import { copiesSource } from "../../lib/ai/originality";
import { analyzeInsight, addInsight } from "../../lib/insights";
import { createScript, regenerateScene } from "../../lib/scripts";
import { sarvamProvider } from "../../lib/voice/sarvam";
import { filterCandidates, searchPexels } from "../../lib/stock/pexels";
import { assertAllowed, safeDownload } from "../../lib/stock/safe-fetch";

after(() => rmSync(dir, { recursive: true, force: true }));
const set = (vars: Record<string, string>) => { env(vars); process.env.REELOVEYA_DATA_DIR = dir; };
const AI = { ...LIVE, OPENAI_ENABLED: "true", OPENAI_API_KEY: "sk-test-secret" };
beforeEach(async () => { set({}); await repo.update(db => { db.spend = []; db.aiCalls = []; db.scripts = []; db.insights = []; }); });

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const completed = (text: string) => ({ status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 1000, output_tokens: 200 } });
const request = { model: "m", system: "s", user: "u", schemaName: "x", schema: {}, maxOutputTokens: 100 };
const scriptJson = { hook: "Your tables could be busier", scenes: [{ narration: "Start with one clear offer.", visual: "Counter", onScreenText: "One offer", stockQuery: "cafe counter" }], cta: "Save this idea" };
const fakeLlm = (...texts: (string | Error)[]) => {
  const models: string[] = [];
  const provider: LlmProvider = { name: "fake", async complete(r) {
    models.push(r.model);
    const next = texts[Math.min(models.length - 1, texts.length - 1)];
    if (next instanceof Error) throw next;
    return { text: next, inputTokens: 1000, outputTokens: 500 };
  } };
  return { provider, models };
};

test("demo mode starts with no keys; enabling without keys fails closed and never leaks", () => {
  assert.equal(config().mode, "demo");
  assert.deepEqual(providerStatuses().map(p => p.state), ["mock", "mock", "disabled", "disabled", "disabled", "disabled"]);
  set({ APP_MODE: "live", OPENAI_ENABLED: "true" });
  assert.match(providerProblem("openai"), /OPENAI_API_KEY, MONTHLY_API_BUDGET_USD/);
  assert.equal(providerStatuses().find(p => p.id === "openai")!.state, "unavailable");
  set(AI);
  assert.equal(providerStatuses().find(p => p.id === "openai")!.state, "configured");
  assert.ok(!JSON.stringify(providerStatuses()).includes("sk-test-secret"));
});

test("budget and per-video limits block before any call", async () => {
  set({});
  await assert.rejects(reserve("openai", 0.01), /MONTHLY_API_BUDGET_USD/);
  set({ MONTHLY_API_BUDGET_USD: "1", MAX_VIDEO_COST_USD: "0.02" });
  const job = await reserve("sarvam", 0.015, "v1");
  await assert.rejects(reserve("sarvam", 0.01, "v1"), /Per-video/);
  await settle(job, 0, "failed");
  await reserve("sarvam", 0.01, "v1");
  await assert.rejects(reserve("openai", 5), /Monthly/);
});

test("OpenAI adapter: request shape, rate limit retry, refusal, truncation, bad key, timeout", async () => {
  const seen: any[] = [];
  let n = 0;
  const ok = openaiProvider("sk-test-secret", 5, (async (url: string, init: RequestInit) => { seen.push({ url, init }); return n++ === 0 ? reply({}, 429) : reply(completed("{}")); }) as never, async () => {});
  assert.deepEqual(await ok.complete(request), { text: "{}", inputTokens: 1000, outputTokens: 200 });
  assert.equal(seen.length, 2);
  assert.equal(JSON.parse(seen[0].init.body).text.format.strict, true);
  assert.ok(!seen[0].url.includes("sk-test"));
  const fail = async (res: () => Response | Promise<Response>, message: RegExp) =>
    assert.rejects(openaiProvider("k", 5, (async () => res()) as never, async () => {}).complete(request), message);
  await fail(() => reply({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }), /declined/);
  await fail(() => reply({ status: "incomplete" }), /incomplete/);
  await fail(() => reply({}, 401), /rejected the API key/);
  await fail(() => reply({}, 429), /rate limit/);
  await fail(() => reply({ error: { type: "insufficient_quota" } }, 429), /no credits/);
  await fail(() => Promise.reject(new Error("abort")), /in time/);
});

test("AI script: validated, costed, versioned prompt; no silent template fallback", async () => {
  set({ APP_MODE: "live" });
  await assert.rejects(createScript({ topic: "T", language: "english", duration: 15 }), /AI provider unavailable/);
  assert.equal((await repo.read()).scripts.length, 0);
  set(AI);
  const { provider, models } = fakeLlm(JSON.stringify(scriptJson));
  const s = await createScript({ topic: "Weekdays", language: "english", duration: 15 }, provider);
  assert.match(s.provider, /gpt-5\.4-mini, prompt script-v1/);
  assert.equal(s.status, "DRAFT");
  assert.deepEqual(models, ["gpt-5.4-mini"]);
  const db = await repo.read();
  assert.ok(Math.abs(db.spend[0].usd - (1000 * 0.75 + 500 * 4.5) / 1e6) < 1e-9);
  assert.equal(db.aiCalls[0].ok, true);
  const strong = fakeLlm(JSON.stringify(scriptJson));
  await createScript({ topic: "Weekdays", language: "english", duration: 15, strength: "strong" }, strong.provider);
  assert.deepEqual(strong.models, ["gpt-6.1-terra"]);
});

test("malformed AI output is retried, then the fallback model; nothing is saved if all fail", async () => {
  set(AI);
  const recovers = fakeLlm("not json", JSON.stringify(scriptJson));
  await createScript({ topic: "A", language: "english", duration: 10 }, recovers.provider);
  assert.equal(recovers.models.length, 2);
  const falls = fakeLlm(new LlmError("OpenAI returned HTTP 500", false, true), JSON.stringify(scriptJson));
  await createScript({ topic: "B", language: "english", duration: 10 }, falls.provider);
  assert.deepEqual(falls.models, ["gpt-5.4-mini", "gpt-6.1-terra"]);
  const before = (await repo.read()).scripts.length;
  await assert.rejects(createScript({ topic: "C", language: "english", duration: 10 }, fakeLlm('{"hook":1}').provider), /schema/);
  assert.equal((await repo.read()).scripts.length, before);
  assert.ok((await repo.read()).aiCalls.some(c => !c.ok && c.usd > 0));
  set({ ...AI, OPENAI_SCRIPT_MODEL: "unknown-model" });
  await assert.rejects(createScript({ topic: "D", language: "english", duration: 10 }, falls.provider), /No price known/);
});

test("scripts that reuse a source caption are rejected", async () => {
  const caption = "Why is your cafe completely empty on every single weekday afternoon";
  assert.ok(copiesSource(["Ask why is your cafe completely empty on every afternoon"], [caption]));
  assert.ok(!copiesSource(["A quieter week is a chance to test one offer"], [caption]));
  set(AI);
  await addInsight({ topic: "Cafe", observation: caption });
  const copy = JSON.stringify({ ...scriptJson, hook: caption.slice(0, 100) });
  await assert.rejects(createScript({ topic: "Cafe", language: "english", duration: 10 }, fakeLlm(copy).provider), /reuses wording/);
});

test("AI analysis is stored; scene rewrite creates a new unapproved version", async () => {
  set(AI);
  const i = await addInsight({ topic: "Cafe", observation: "Empty tables" });
  const analysis = { category: "Local business", hookType: "question", pattern: "Names a pain then offers one step", audience: "Owners", opportunities: ["A behind the counter routine"] };
  const done = await analyzeInsight(i.id, fakeLlm(JSON.stringify(analysis)).provider);
  assert.equal(done.analysis!.promptVersion, "analyze-v1");
  const s = await createScript({ topic: "Cafe", language: "english", duration: 10, provider: "template" });
  const next = await regenerateScene(s.id, 0, "shorter", fakeLlm(JSON.stringify(scriptJson.scenes[0])).provider);
  assert.equal(next.version, 2);
  assert.equal(next.status, "DRAFT");
  assert.equal(next.content.scenes[0].narration, "Start with one clear offer.");
});

test("Sarvam adapter: request shape and errors", async () => {
  const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(200)]).toString("base64");
  let sent: any;
  const ok = sarvamProvider("sarvam-secret", "bulbul:v3", "shubh", (async (_: string, init: RequestInit) => { sent = init; return reply({ audios: [wav] }); }) as never);
  assert.ok((await ok.synthesize("नमस्ते", "hindi")).length > 100);
  assert.equal(sent.headers["api-subscription-key"], "sarvam-secret");
  assert.equal(JSON.parse(sent.body).language_code, "hi-IN");
  const fail = (status: number, body: unknown, message: RegExp) =>
    assert.rejects(sarvamProvider("k", "bulbul:v3", "shubh", (async () => reply(body, status)) as never, async () => {}).synthesize("hi", "english"), message);
  await fail(403, {}, /rejected the API key/);
  await fail(429, {}, /rate limit/);
  await fail(200, { audios: ["bm90IGF1ZGlv"] }, /no usable audio/);
});

test("Pexels: portrait filtering, locked without a key, SSRF blocked", async () => {
  const video = (w: number, h: number) => ({ url: "https://www.pexels.com/video/1", duration: 8, image: "https://images.pexels.com/x.jpg", user: { name: "A", url: "u" }, width: w, height: h, video_files: [{ file_type: "video/mp4", width: w, height: h, link: "https://videos.pexels.com/v.mp4" }] });
  assert.equal(filterCandidates("video", { videos: [video(1080, 1920), video(1920, 1080), video(360, 640)] }).length, 1);
  await assert.rejects(searchPexels("cafe", "video"), /PEXELS_ENABLED/);
  for (const bad of ["http://images.pexels.com/a.jpg", "https://127.0.0.1/a", "https://169.254.169.254/latest", "https://images.pexels.com.evil.com/a", "https://user@images.pexels.com/a", "https://images.pexels.com:8080/a", "file:///etc/passwd"])
    assert.throws(() => assertAllowed(bad), /allowed|Invalid/, bad);
  const redirect = (async () => new Response(null, { status: 302, headers: { location: "http://localhost:3100/api/state" } })) as never;
  await assert.rejects(safeDownload("https://images.pexels.com/a.jpg", "image", 100, redirect), /not allowed/);
  const big = (async () => new Response(new Uint8Array(500), { headers: { "content-type": "image/jpeg" } })) as never;
  await assert.rejects(safeDownload("https://images.pexels.com/a.jpg", "image", 100, big), /too large/);
  const html = (async () => new Response("<html>", { headers: { "content-type": "text/html" } })) as never;
  await assert.rejects(safeDownload("https://images.pexels.com/a.jpg", "image", 100, html), /media type/);
});
