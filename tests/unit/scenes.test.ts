/** Scene choice, on-screen phrases, transcript correction and scene feedback. Made-up sentences; no model, no render. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ctaFor, direct, keyword, phrases, sceneFor } from "../../lib/edit/director";
import { applyOps, parseFeedback } from "../../lib/edit/revise";
import { sceneHtml } from "../../lib/edit/compose";
import { validatePlan } from "../../lib/edit/plan";
import { frameCount } from "../../lib/edit/timeline";

const cue = (text: string, from: number) => {
  const words = text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }));
  return { start: from, end: words.at(-1)!.end, text, words };
};
const lines = ["Yeh message ek-ek customer ko nahi jayega.", "Ek campaign se 500 customers ko jayega.", "Saath mein image aur price bhi hai.", "Aap yahin se purchase kar sakte hain.", "Koi doubt ho toh reply milega.", "Hum Instagram aur WhatsApp par hain."];
const captions = lines.map((t, i) => cue(t, i * 4 + 0.2));
const media: any = { id: "m", projectId: "p", role: "raw", name: "talk.mp4", probe: { duration: 30, width: 1920, height: 1080, hasAudio: true } };
const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], subject: { cx: 0.5, cy: 0.4, size: 0.1 }, transcript: { status: "done", detail: "", segments: captions.map(c => ({ start: c.start, end: c.end, text: c.text, words: c.words })) } };
const sources = [{ media, analysis }];
const rough: any = { projectId: "p", aspect: "9:16", sources: ["m"], stage: "rough", captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, color: "natural", removed: [], limitations: [], provenance: { references: [], analyses: ["a"] },
  clips: [{ id: "c1", mediaId: "m", start: 0, end: 24, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions }] };

test("each line gets the visual its words ask for, and plain lines stay on the speaker", () => {
  const of = (t: string) => sceneFor([cue(t, 0)], { assets: [] }, 1).template;
  assert.deepEqual(lines.map(of), ["strike", "counter", "checklist", "product", "chat", "channels"]);
  assert.equal(of("आज का मौसम अच्छा है"), "talk");
  assert.equal(of("अगर कोई डाउट हो तो रिप्लाई मिलेगा"), "chat");
  assert.equal(sceneFor([cue(lines[1], 0)], { assets: [] }, 1, undefined, new Set(["counter"])).template, "window");
  assert.deepEqual(ctaFor({ instructions: 'End with comment "venus"', brand: "My Venus" }), { title: "Comment “VENUS”", subtitle: "My Venus" });
  assert.equal(keyword("toh uska bhi"), undefined);
  assert.equal(keyword("500 customers ko"), "500");
});

test("the composed edit keeps every approved word and second, and is a valid plan", () => {
  const edit = direct(rough, sources, { brief: {}, assets: [] });
  assert.equal(edit.stage, "edit");
  assert.ok(edit.clips.length >= 5);
  assert.equal(edit.clips[0].start, 0);
  assert.equal(edit.clips.at(-1)!.end, 24);
  edit.clips.forEach((c, i) => { if (i) assert.equal(c.start, edit.clips[i - 1].end); });
  assert.equal(edit.clips.flatMap(c => c.captions.map(q => q.text)).join(" "), lines.join(" "));
  assert.equal(edit.clips[0].scene!.title, "1 message → 500 customers");
  assert.ok(edit.clips.every((c, i) => !c.tail || i === edit.clips.length - 1));
  validatePlan(edit, "p", [media]);
  // Captions are short phrases.
  assert.ok(phrases([cue("aap is message ke through mera product ka naam dekh sakte hain", 0)]).every(q => q.text.length <= 30));
});

test("scene feedback changes only the scene that was named", () => {
  const edit = direct(rough, sources, { brief: {}, assets: [] });
  const read = parseFeedback('Keep the speaker full-screen in scene 3 and change the opening hook to "500 customers, one message"', 24);
  assert.deepEqual(read.unread, []);
  const out = applyOps(edit, read.ops, sources).body;
  assert.deepEqual([out.clips[2].scene!.layout, out.clips[2].scene!.template], ["full", "talk"]);
  assert.equal(out.clips[0].scene!.title, "500 customers, one message");
  assert.deepEqual(out.clips.slice(1).filter((_, i) => i !== 1), edit.clips.slice(1).filter((_, i) => i !== 1));
  assert.throws(() => applyOps(rough, parseFeedback("add a visual explanation to scene 1", 24).ops, sources), /after the rough cut/);
  assert.throws(() => applyOps(edit, parseFeedback("remove the transition at 8 seconds", 24).ops, sources), /straight cut|No scene/);
  validatePlan(out, "p", [media]);
});

test("corrected transcript lines replace the words, and an emptied line cuts that part", () => {
  const out = applyOps(rough, [{ op: "lines", lines: [{ mediaId: "m", start: 0, end: 4, text: "" }, { mediaId: "m", start: 4.2, end: 7.5, text: "Sahi kiya hua sentence." }] }], sources).body;
  assert.equal(out.clips[0].start, 4);
  assert.ok(out.removed.some(r => r.reason === "feedback" && r.end === 4));
  assert.equal(out.clips[0].captions.map(q => q.text).join(" "), "Sahi kiya hua sentence.");
});

test("all on-screen text is escaped, and every segment keeps its own frames", () => {
  const edit = direct(rough, sources, { brief: {}, assets: [] });
  edit.clips[0].scene = { template: "hook", layout: "full", title: "<img src=x onerror=alert(1)>", reason: "" };
  const { html, frames } = sceneHtml(edit.clips.map(clip => ({ clip, plan: edit, assets: [], out: "" })), { width: 540, height: 960 });
  assert.ok(!html.includes("<img src=x"));
  assert.equal(frames, edit.clips.reduce((n, c) => n + frameCount(c), 0));
});
