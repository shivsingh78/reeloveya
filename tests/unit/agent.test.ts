/** The editing agent's tools and loop. The model is a stand-in that returns fixed calls, so this shows that calls
 *  are validated and applied, not that a model chooses well. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.REELOVEYA_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "rv-agent-"));
Object.assign(process.env, { AI_PROVIDER: "ollama", DATABASE_URL: "" });
const { blank, runAgent } = await import("../../lib/edit/agent");
const { runTool } = await import("../../lib/edit/tools");
const { direct } = await import("../../lib/edit/director");
const { sceneHtml } = await import("../../lib/edit/compose");

const lines = ["Water your plants early in the morning.", "Most pots need only 200 ml a day.", "Check the soil with one finger.", "Yellow leaves mean too much water."];
const captions = lines.map((text, i) => ({ start: i * 4 + 0.2, end: i * 4 + 3.4, text }));
const media: any = { id: "m", projectId: "p", role: "raw", name: "talk.mp4", probe: { duration: 16, width: 1920, height: 1080, hasAudio: true } };
const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], transcript: { status: "done", detail: "", segments: captions.map(c => ({ ...c, words: [] })) } };
const sources = [{ media, analysis }];
const rough: any = { projectId: "p", aspect: "9:16", sources: ["m"], stage: "rough", captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, removed: [], limitations: [], provenance: { references: [], analyses: ["a"] },
  clips: [{ id: "c1", mediaId: "m", start: 0, end: 16, framing: "fit", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions }] };
const workspace = () => ({ body: direct(rough, sources, { assets: [] }), sources, ctx: { assets: [] }, media: [media], projectId: "p", said: lines.join(" "), changes: [] as string[] });
const call = (tool: any, over = {}) => ({ ...blank(tool), ...over });
const stand = (...answers: object[]) => {
  const asked: string[] = [];
  return { asked, name: "stand-in", complete: async (r: { user: string }) => { asked.push(r.user); return { text: JSON.stringify(answers.shift() ?? { calls: [], done: true, summary: "" }), inputTokens: 1, outputTokens: 1 }; } };
};

test("tools change only what they name and refuse what was not said", () => {
  const w = workspace(), before = structuredClone(w.body);
  assert.match(runTool(w, call("timeline")), /scene 1: 0\.0-/);
  runTool(w, call("set_scene", { scene: 2, template: "steps", layout: "card", title: "Water right", items: ["Check the soil", "200 ml"] }));
  assert.deepEqual([w.body.clips[1].scene!.template, w.body.clips[1].scene!.layout], ["steps", "card"]);
  assert.deepEqual(w.body.clips.filter((_, i) => i !== 1), before.clips.filter((_, i) => i !== 1));
  for (const bad of [call("set_scene", { scene: 2, template: "product", title: "Only ₹99" }), call("set_scene", { scene: 99, template: "talk" }), call("set_scene", { scene: 2, template: "<script>" }), call("set_zoom", { scene: 1, value: "spin" }), call("set_scene", { scene: 1, template: "broll", file: "../../etc/passwd" })])
    assert.throws(() => runTool(w, bad));
  const { html } = sceneHtml(w.body.clips.map(clip => ({ clip, plan: w.body, assets: [], out: "" })), { width: 540, height: 960 });
  assert.ok(html.includes("class=\"mid\"") && html.includes("class=\"step\""));
});

test("the agent reads, is told about its mistake, corrects it, and reports what it did", async () => {
  const w = workspace();
  const model = stand(
    { calls: [{ ...call("set_zoom", { scene: 9, value: "punch" }) }], done: true, summary: "" },
    { calls: [{ ...call("set_zoom", { scene: 1, value: "punch" }) }, { ...call("set_end_card", { title: "Save this" }) }], done: true, summary: "Zoomed scene 1" },
  );
  const out = await runAgent("punch in on the opening and end with \"Save this\"", w, async () => {}, model);
  assert.equal(w.body.clips[0].zoom, "punch");
  assert.equal(w.body.cta!.title, "Save this");
  assert.match(model.asked[1], /There is no scene 9/);
  assert.equal(out.summary, "Zoomed scene 1");
  await assert.rejects(runAgent("do something impossible", workspace(), async () => {}, stand({ calls: [], done: true, summary: "I have no tool for that." })), /Nothing was changed.*no tool/);
});

test("the agent stops at its step limit", async () => {
  let n = 0;
  const model = { name: "stand-in", complete: async () => ({ text: JSON.stringify({ calls: [{ ...call("transcript", { scene: 1 }), from: ++n }], done: false, summary: "" }), inputTokens: 1, outputTokens: 1 }) };
  await assert.rejects(runAgent("loop", workspace(), async () => {}, model), /Nothing was changed/);
  assert.equal(n, 6);
});
