/** Storyboard validation, the plain fallback, on-screen phrases, transcript correction and scene feedback.
 *  Made-up sentences on two unrelated topics; the model is a stand-in, so nothing here shows its taste. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ctaFor, direct, keyword, phrases, sceneFor } from "../../lib/edit/director";
import { accept, grounded, type BeatChoice } from "../../lib/edit/storyboard";
import { applyOps, parseFeedback } from "../../lib/edit/revise";
import { sceneHtml } from "../../lib/edit/compose";
import { validatePlan } from "../../lib/edit/plan";
import { frameCount } from "../../lib/edit/timeline";

const cue = (text: string, from: number) => {
  const words = text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }));
  return { start: from, end: words.at(-1)!.end, text, words };
};
const lines = ["Water your plants early in the morning.", "Most pots need only 200 ml a day.", "Check the soil with one finger.", "Yellow leaves mean too much water.", "Move the pot away from noon sun.", "Show me your balcony garden."];
const captions = lines.map((t, i) => cue(t, i * 4 + 0.2));
const media: any = { id: "m", projectId: "p", role: "raw", name: "talk.mp4", probe: { duration: 30, width: 1920, height: 1080, hasAudio: true } };
const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], subject: { cx: 0.5, cy: 0.4, size: 0.1 }, transcript: { status: "done", detail: "", segments: captions.map(c => ({ start: c.start, end: c.end, text: c.text, words: c.words })) } };
const sources = [{ media, analysis }];
const rough: any = { projectId: "p", aspect: "9:16", sources: ["m"], stage: "rough", captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, color: "natural", removed: [], limitations: [], provenance: { references: [], analyses: ["a"] },
  clips: [{ id: "c1", mediaId: "m", start: 0, end: 24, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions }] };
const pot: any = { id: "b1", projectId: "p", role: "broll", name: "soil.jpg", probe: { duration: 0 } };
const choice = (over: Partial<BeatChoice>): BeatChoice => ({ n: 1, template: "talk", title: "", items: [], highlight: "", picture: "", file: "", fullScreen: false, ...over });
const beat = (line: number): any => ({ ...rough.clips[0], start: line * 4, end: line * 4 + 4, captions: [captions[line]] });
const said = lines.join(" ");

test("figures and claims the speaker did not say are refused", () => {
  assert.equal(grounded("200 ml a day", said), "200 ml a day");
  for (const invented of ["500 ml", "Save 30%", "Best plants", "Free delivery", "₹99"]) assert.equal(grounded(invented, said), null, invented);
  assert.equal(grounded("<b>Soil</b>", said), "bSoil/b");
  const refused = accept(choice({ template: "product", title: "Only ₹99" }), beat(2), 2, said, { assets: [] }, []);
  assert.equal(refused.scene.template, "talk");
  assert.match(refused.scene.reason, /not said/);
});

test("accepted items land on their words, and every beat states what it has or lacks", () => {
  const ctx = { assets: [pot] };
  const flow = accept(choice({ template: "flow", items: ["soil", "finger"], highlight: "soil" }), beat(2), 2, said, ctx, []).scene;
  assert.deepEqual(flow.items!.map(i => i.at), [captions[2].words[2].start, captions[2].words[5].start]);
  assert.equal(flow.need!.status, "generatable");
  assert.equal(accept(choice({ template: "product", title: "Pots", picture: "A photo of the pot" }), beat(1), 1, said, { assets: [] }, []).scene.need!.status, "missing");
  const shown = accept(choice({ template: "broll", file: "soil.jpg" }), beat(2), 2, said, ctx, []).scene;
  assert.deepEqual([shown.assets, shown.need!.status], [["b1"], "available"]);
  assert.equal(accept(choice({ template: "talk", picture: "A photo of a yellow leaf" }), beat(3), 3, said, { assets: [] }, []).scene.need!.status, "optional");
  // A photo does not replace a screen, and the brand layout is only for the brand.
  const screen = accept(choice({ template: "window", title: "Soil", items: ["soil", "finger"], file: "soil.jpg" }), beat(2), 2, said, ctx, []).scene;
  assert.deepEqual([screen.template, screen.assets], ["window", undefined]);
  assert.notEqual(accept(choice({ template: "window", title: "Soil" }), beat(2), 2, said, ctx, []).scene.template, "window", "an empty screen is not drawn");
  assert.equal(accept(choice({ template: "wordmark", title: "Noon sun" }), beat(4), 4, said, { brief: { brand: "Leaf Co" }, assets: [] }, []).scene.template, "talk");
  // Choices the templates cannot carry out fall back instead of drawing an empty scene.
  for (const bad of [{ template: "counter" as const }, { template: "broll" as const, file: "missing.jpg" }, { template: "hook" as const, title: "Plants" }]) assert.equal(accept(choice(bad), beat(3), 3, said, { assets: [] }, []).scene.template, "talk", bad.template);
  assert.equal(accept(choice({ template: "flow", items: ["pot"] }), beat(4), 4, said, ctx, ["flow"]).scene.template, "talk");
});

test("the fallback assumes nothing about the subject, and the composed edit keeps every approved word and second", () => {
  assert.equal(sceneFor([cue("Hum is system se Instagram par product bechte hain", 0)], { assets: [] }).template, "talk");
  assert.equal(sceneFor([captions[1]], { assets: [] }).template, "counter");
  assert.equal(sceneFor([captions[2]], { assets: [pot] }).template, "broll");
  assert.equal(keyword("water the soil"), undefined);
  assert.deepEqual(ctaFor({ instructions: 'End with comment "green"', brand: "Leaf" }), { title: "Comment “GREEN”", subtitle: "Leaf" });
  const edit = direct(rough, sources, { brief: {}, assets: [] });
  assert.equal(edit.stage, "edit");
  assert.ok(edit.clips.length >= 5);
  assert.equal(edit.clips.at(-1)!.end, 24);
  edit.clips.forEach((c, i) => { if (i) assert.equal(c.start, edit.clips[i - 1].end); });
  assert.equal(edit.clips.flatMap(c => c.captions.map(q => q.text)).join(" "), lines.join(" "));
  assert.ok(edit.clips.every((c, i) => !c.tail || i === edit.clips.length - 1));
  validatePlan(edit, "p", [media]);
  assert.ok(phrases([cue("you can check the soil with one finger before adding any water", 0)]).every(q => q.text.length <= 30));
});

test("scene feedback changes only the scene that was named", () => {
  const edit = direct(rough, sources, { brief: {}, assets: [] });
  const read = parseFeedback('add a visual to scene 3 and change the opening hook to "Water less"', 24);
  assert.deepEqual(read.unread, []);
  const out = applyOps(edit, read.ops, sources).body;
  assert.equal(out.clips[2].scene!.template, "flow");
  assert.equal(out.clips[0].scene!.title, "Water less");
  assert.deepEqual(out.clips.slice(1).filter((_, i) => i !== 1), edit.clips.slice(1).filter((_, i) => i !== 1));
  assert.throws(() => applyOps(rough, parseFeedback("add a visual explanation to scene 1", 24).ops, sources), /after the rough cut/);
  validatePlan(out, "p", [media]);
});

test("corrected transcript lines replace the words, and an emptied line cuts that part", () => {
  const out = applyOps(rough, [{ op: "lines", lines: [{ mediaId: "m", start: 0, end: 4, text: "" }, { mediaId: "m", start: 4.2, end: 7.5, text: "The corrected sentence." }] }], sources).body;
  assert.equal(out.clips[0].start, 4);
  assert.ok(out.removed.some(r => r.reason === "feedback" && r.end === 4));
  assert.equal(out.clips[0].captions.map(q => q.text).join(" "), "The corrected sentence.");
});

test("all on-screen text is escaped, and every segment keeps its own frames", () => {
  const edit = direct(rough, sources, { brief: {}, assets: [] });
  edit.clips[0].scene = { template: "hook", layout: "full", title: "<img src=x onerror=alert(1)>", reason: "" };
  edit.clips[1].scene = { template: "chat", layout: "split", items: [{ text: "<script>a</script>", at: 5 }], reason: "" };
  const { html, frames } = sceneHtml(edit.clips.map(clip => ({ clip, plan: edit, assets: [], out: "" })), { width: 540, height: 960 });
  assert.ok(!html.includes("<img src=x") && !html.includes("<script>a"));
  assert.equal(frames, edit.clips.reduce((n, c) => n + frameCount(c), 0));
});
