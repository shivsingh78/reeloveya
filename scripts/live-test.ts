/** PAID. One small real request per configured provider:  npm run test:live -- <reel-or-profile-url> [capUSD] */
import path from "node:path";
process.loadEnvFile(".env.local");
const [url, cap = "0.10"] = process.argv.slice(2);
if (!url) { console.error("Usage: npm run test:live -- <instagram url> [capUSD]"); process.exit(1); }
// Limits and storage for this run only; the env file is not changed.
Object.assign(process.env, { MONTHLY_API_BUDGET_USD: cap, MAX_VIDEO_COST_USD: String(Number(cap) / 2), REELOVEYA_DATA_DIR: path.resolve("data/live-test"), DATABASE_URL: "" });

const { aiChoice, config, providerProblem } = await import("../lib/env");
const { repo, newId, now } = await import("../lib/store");
const { apifyTransport } = await import("../lib/apify/client");
const { startImport } = await import("../lib/apify/imports");
const { analyzeInsight } = await import("../lib/insights");
const { createScript } = await import("../lib/scripts");
const { produce } = await import("../lib/render/pipeline");

const step = async (name: string, fn: () => Promise<string>) => {
  try { console.log(`PASS  ${name}: ${await fn()}`); }
  catch (e) { console.log(`FAIL  ${name}: ${(e as Error).message}`); process.exitCode = 1; }
};
let insightId: string | undefined, topic = "A simple habit for busier weekdays";
let scriptId: string | undefined;

if (!providerProblem("apify")) await step("Apify import", async () => {
  const inner = apifyTransport(config().apify.token);
  const { job, done } = await startImport(url, {
    async run(actor, input, limits) {
      const r = await inner.run(actor, input, limits);
      console.log(`      ${actor}: ${r.items.length} item(s), $${r.usd ?? "?"}, fields: ${Object.keys((r.items[0] as object) ?? {}).join(",")}`);
      return r;
    },
  });
  await done;
  const db = await repo.read();
  const result = db.imports.find(j => j.id === job.id)!;
  if (result.status === "failed") throw new Error(result.message);
  const i = db.insights.find(x => x.origin === "apify")!;
  insightId = i.id;
  return `${result.message} | @${i.imported!.owner}, metrics ${JSON.stringify(i.metrics)}, score ${i.score ?? "none"}, caption ${i.imported!.caption.length} chars`;
});
else console.log(`SKIP  Apify: ${providerProblem("apify")}`);

if (aiChoice() === "openai" && !providerProblem("openai")) {
  if (insightId) await step("OpenAI analysis", async () => {
    const a = (await analyzeInsight(insightId!)).analysis!;
    topic = a.opportunities[0].slice(0, 100);
    return `${a.model}: ${a.category} | ${a.hookType} | ${a.pattern}\n      angles: ${a.opportunities.join("; ")}`;
  });
  await step("OpenAI script", async () => {
    const s = await createScript({ topic, language: "hinglish", duration: 15, insightId, provider: "ai" });
    scriptId = s.id;
    return `${s.provider}\n      hook: ${s.content.hook}\n${s.content.scenes.map(x => `      - ${x.narration}`).join("\n")}\n      cta: ${s.content.cta}`;
  });
} else console.log(`SKIP  OpenAI: ${providerProblem("openai") || "not the selected AI provider"}`);

if (!providerProblem("sarvam")) await step("Sarvam voice and render", async () => {
  if (!scriptId) scriptId = (await createScript({ topic, language: "hinglish", duration: 15, provider: "template" })).id;
  const id = newId();
  await repo.update(db => {
    const s = db.scripts.find(x => x.id === scriptId)!;
    // A technical test render: the script is not approved and stays a draft.
    db.renders.unshift({ id, scriptId: s.id, version: s.version, topic: `LIVE TEST ${s.topic}`, status: "rendering", createdAt: now(), content: s.content, quality: "final" });
  });
  const db = await repo.read();
  const out = await produce(db.renders.find(r => r.id === id)!, db);
  await repo.update(d => { Object.assign(d.renders.find(r => r.id === id)!, out, { status: "completed", finishedAt: now() }); });
  return `${out.width}x${out.height}, ${out.duration}s, audio ${out.hasAudio}, voice ${out.voice}${out.note ? `, ${out.note}` : ""}\n      ${path.resolve("data/live-test/renders", out.file!)}`;
});
else console.log(`SKIP  Sarvam: ${providerProblem("sarvam")}`);

const db = await repo.read();
console.log("\nEstimated spend (ledger):");
for (const s of db.spend) console.log(`  ${s.provider} $${s.usd.toFixed(5)} ${s.units ?? ""}`);
console.log(`  total $${db.spend.reduce((a, s) => a + s.usd, 0).toFixed(5)} of a $${cap} cap`);
