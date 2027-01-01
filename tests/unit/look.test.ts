/** A model looks at stills of a finished video. The services are stand-ins: no picture leaves this computer. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("look");
import { anthropicProvider } from "../../lib/ai/anthropic";
import { ollamaProvider } from "../../lib/ai/ollama";
import { openaiProvider } from "../../lib/ai/openai";
import { sheetFile } from "../../lib/edit/jobs";
import { look, lookOffer } from "../../lib/edit/look";
import { repo } from "../../lib/store";
import type { Principal } from "../../lib/auth";

const who: Principal = { id: "owner", email: "o@test", role: "editor" }, other: Principal = { ...who, id: "other" };
const cloud = { APP_MODE: "live", AUTH_SECRET: "x".repeat(40), AI_PROVIDER: "anthropic", ANTHROPIC_ENABLED: "true", ANTHROPIC_API_KEY: "sk-ant-made-up", EDIT_ALLOW_PAID_AI: "true", MONTHLY_API_BUDGET_USD: "5", MAX_VIDEO_COST_USD: "2" };
const use = (vars: Record<string, string>) => { env(vars); process.env.REELOVEYA_DATA_DIR = dir; };
after(async () => { await repo.close(); rmSync(dir, { recursive: true, force: true }); });
const good = { notes: [{ scene: 2, text: "The title runs over the face." }] };
const claude = (sent: any[], answers: any[]) => anthropicProvider("sk-ant-made-up", 5, (async (_: unknown, init: RequestInit) => {
  sent.push(JSON.parse(String(init.body)));
  return new Response(JSON.stringify({ id: "x", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: JSON.stringify(answers.shift() ?? good) }], stop_reason: "end_turn", usage: { input_tokens: 1800, output_tokens: 60 } }), { headers: { "content-type": "application/json" } });
}) as typeof fetch);

test("stills go out only to the named company, each time with a yes, and the opinion changes nothing", async () => {
  await repo.update(db => {
    db.editProjects.push({ id: "p", ownerId: who.id, name: "n", aspect: "9:16", createdAt: "", updatedAt: "" });
    db.editJobs.push({ id: "j", projectId: "p", kind: "preview", status: "completed", attempts: 1, createdAt: "", file: "j.mp4", progress: "", planVersion: 1, info: { width: 540, height: 960, duration: 8, sizeBytes: 1, hasAudio: true, score: 96, findings: [], sheets: [{ scenes: [1, 2] }] } } as never);
  });
  use(cloud);
  await assert.rejects(lookOffer(who, "p", "j"), /no stills/);
  const file = sheetFile({ id: "j", projectId: "p" }, 1); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, "picture-bytes");
  const offer = await lookOffer(who, "p", "j");
  assert.ok(offer.cloud && !offer.problem && offer.stills === 2 && offer.most! > 0.1 && offer.most! < 1, JSON.stringify(offer));
  const sent: any[] = [], provider = claude(sent, [{ notes: [{ scene: 9, text: "x" }] }, good]);
  for (const to of [undefined, "openai", true]) await assert.rejects(look(who, "p", "j", { to }, { provider }), /only when you say so/);
  await assert.rejects(look(other, "p", "j", { to: "anthropic" }, { provider }), /not found/i);
  assert.equal(sent.length, 0);
  const said = await look(who, "p", "j", { to: "anthropic" }, { provider });
  assert.deepEqual([said.notes, sent.length], [good.notes, 2], "a scene that does not exist is asked about once more");
  assert.equal(sent[0].messages[0].content[0].source.data, Buffer.from("picture-bytes").toString("base64"));
  assert.ok(!JSON.stringify(sent).includes(dir) && said.usd > 0);
  const db = await repo.read(), info = db.editJobs[0].info!;
  assert.deepEqual([info.score, info.findings, info.look!.by, db.aiCalls.length, db.aiCalls[0].task], [96, [], who.id, 2, "look"]);
  assert.ok(db.aiCalls.reduce((n, c) => n + c.usd, 0) <= offer.most!);
  await assert.rejects(look(who, "p", "j", {}, { provider }), /only when you say so/, "one yes does not last");

  use({ ...cloud, EDIT_ALLOW_PAID_AI: "" });
  assert.match((await lookOffer(who, "p", "j")).problem!, /not switched on/);
  await assert.rejects(look(who, "p", "j", { to: "anthropic" }, { provider }), /not switched on/);
  use({ AI_PROVIDER: "template" });
  assert.match((await lookOffer(who, "p", "j")).problem!, /No AI model/);
  assert.equal(sent.length, 2);
});

test("pictures reach each provider in its own form, and a local model that cannot see is not believed", async () => {
  const req = { model: "m", system: "s", user: "u", schemaName: "look", schema: {}, maxOutputTokens: 10, images: [{ mime: "image/jpeg" as const, data: "QUJD" }] };
  let body: any;
  await openaiProvider("k", 5, (async (_: unknown, i: RequestInit) => { body = JSON.parse(String(i.body)); return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "{}" }] }] }); }) as typeof fetch).complete(req);
  assert.equal(body.input[1].content[0].image_url, "data:image/jpeg;base64,QUJD");
  const local = (capabilities: string[], asked: string[]) => ollamaProvider({ baseUrl: "http://127.0.0.1:1", model: "m", timeoutSec: 5, numCtx: 2048 }, (async (url: string, i: RequestInit) => {
    asked.push(new URL(url).pathname); body = JSON.parse(String(i.body));
    return asked.at(-1) === "/api/show" ? Response.json({ capabilities }) : new Response(JSON.stringify({ message: { content: "{}" }, done: true }));
  }) as typeof fetch).complete(req);
  const blind: string[] = [], seeing: string[] = [];
  await assert.rejects(local(["completion"], blind), /cannot look at pictures/);
  assert.deepEqual(blind, ["/api/show"]);
  await local(["completion", "vision"], seeing);
  assert.deepEqual([seeing, body.messages[1].images], [["/api/show", "/api/chat"], ["QUJD"]]);
});
