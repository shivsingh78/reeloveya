/** One regression test for each defect confirmed in the Phase 0 audit that can be shown without a server.
 *  Sentences are made up and about other topics than the clip the defects were found in; no model runs here. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.REELOVEYA_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "rv-quality-"));
Object.assign(process.env, { AI_PROVIDER: "ollama", DATABASE_URL: "", TRANSCRIBE_PYTHON: process.execPath, TRANSCRIBE_MODEL: "small.en" });
const { figures, sameWord, skeleton, spellEnglish, spellNames } = await import("../../lib/edit/sound");
const { accept, anchored, grounded, request, titleProblem } = await import("../../lib/edit/storyboard");
const { storyboard } = await import("../../lib/edit/direct-ai");
const { piecesOf, sceneFor } = await import("../../lib/edit/director");
const { buildPlan, fallbackChoice, validatePlan } = await import("../../lib/edit/plan");
const { MAX_CLIPS } = await import("../../lib/edit/timeline");
const { captionPlace, fit } = await import("../../lib/edit/compose");
const { critique } = await import("../../lib/edit/critic");
const { transcriptionProblem, vocabularyFor } = await import("../../lib/edit/transcribe");
const { data } = await import("../../lib/ai/prompts");

const cue = (text: string, from: number, step = 0.4) => {
  const words = text.split(" ").map((word, i) => ({ word, start: from + i * step, end: from + i * step + step * 0.75 }));
  return { start: from, end: words.at(-1)!.end, text, words };
};
const LINES = ["सुबह पौधों को water देना है", "एक bag में एक हज़ार seeds हैं", "soil check करो और sunlight देखो", "हमारी नर्सरी का नाम ग्रीन लीफ है", "yellow पत्ते मतलब ज़्यादा पानी", "video save करके रखना अभी"];
const captions = LINES.map((t, i) => cue(t, i * 4 + 0.2));
const media: any = { id: "m", projectId: "p", role: "raw", name: "talk.mp4", probe: { duration: 24, width: 1920, height: 1080, hasAudio: true } };
const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], transcript: { status: "done", detail: "", segments: captions.map(c => ({ start: c.start, end: c.end, text: c.text, words: c.words })) } };
const sources = [{ media, analysis }];
const rough: any = { projectId: "p", aspect: "9:16", sources: ["m"], stage: "rough", captions: { enabled: false, position: "bottom", size: "medium" }, audio: { keepOriginal: true, normalize: true }, removed: [], limitations: [], provenance: { references: [], analyses: ["a"] },
  clips: [{ id: "c1", mediaId: "m", start: 0, end: 24, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions }] };
const picture = (id: string, name: string): any => ({ id, projectId: "p", role: "broll", name, probe: { duration: 0 } });
const said = LINES.join(" ");
const choice = (over: object): any => ({ n: 1, template: "talk", title: "", items: [], highlight: "", picture: "", file: "", fullScreen: false, ...over });
const beat = (line: number): any => ({ ...rough.clips[0], start: line * 4, end: line * 4 + 4, captions: [captions[line]] });
const quiet = async () => {};
/** Answers each request with what `reply` gives for it, or throws what it throws. */
const model = (reply: (beats: { n: number; problem?: string }[], call: number) => object[] | Error) => {
  const asked: { n: number; problem?: string; speech: string }[][] = [], users: string[] = [];
  return { asked, users, name: "stand-in", complete: async (r: { user: string }) => {
    users.push(r.user);
    const beats = JSON.parse(r.user.slice(r.user.indexOf("{"), r.user.lastIndexOf("}") + 1)).beats;
    asked.push(beats);
    const out = reply(beats, asked.length);
    if (out instanceof Error) throw out;
    return { text: JSON.stringify({ beats: out }), inputTokens: 1, outputTokens: 1 };
  } };
};

test("a word is recognised in either script, and unrelated words are not", () => {
  for (const [a, b] of [["मैसेज", "message"], ["परचेस", "purchase"], ["वेबसाइट", "website"], ["कैंपेन", "campaign"], ["प्राइस", "price"]]) assert.ok(sameWord(a, b), `${a} ${b} ${skeleton(a)} ${skeleton(b)}`);
  for (const [a, b] of [["purchase", "reply"], ["पानी", "price"], ["नाम", "image"]]) assert.ok(!sameWord(a, b), `${a} ${b}`);
  assert.deepEqual(figures(cue("दो लाख और 1,500 seeds", 0).words).map(f => f.value), [200_000, 1500]);
});

test("names are spelled the way the person typed them, only where they are said", () => {
  const { words, fixes } = spellNames(cue("यह ग्रीन लीफ का नया stock है", 0).words, ["Green Leaf"]);
  assert.equal(words.map(w => w.word).join(" "), "यह Green Leaf का नया stock है");
  assert.deepEqual([words[1].start, fixes[0].heard], [0.4, "ग्रीन लीफ"]);
  for (const other of ["ग्राहक को लाभ मिला", "green soil and leaf"]) assert.deepEqual(spellNames(cue(other, 0).words, ["Green Leaf"]).fixes, [], other);
  assert.deepEqual(vocabularyFor({ brand: "Green Leaf", context: "A nursery owner. We work with Rose Garden in Pune" }), ["Green Leaf", "Rose Garden", "Pune"]);
});

test("everyday English words are spelled one way, and Hindi words are left alone", () => {
  const spelled = (t: string) => spellEnglish(cue(t, 0).words).words.map(w => w.word).join(" ");
  assert.equal(spelled("मेरे कस्टमर, और कस्ट्रमर को डिसकाउंट वेबसाइट पर"), "मेरे customer, और customer को discount website पर");
  for (const hindi of ["प्रदत्त सुविधा दिलावर को मिली", "समाज के परिवार में सरकार का कर्मचारी", "प्रदेश के प्रत्येक विद्यार्थी को पुरस्कार", "मसाज के बाद कमरा साफ़ करना", "बाज़ार में समान खरीदने जाना पड़ता है"]) assert.equal(spelled(hindi), hindi);
});

test("an English-only speech model is refused for Hindi and allowed for English", () => {
  assert.match(transcriptionProblem("hi"), /only knows English.*multilingual/);
  assert.equal(transcriptionProblem("en"), "");
  process.env.TRANSCRIBE_MODEL = "large-v3-turbo";
  assert.equal(transcriptionProblem("hi"), "");
  process.env.TRANSCRIBE_MODEL = "small.en";
});

test("the project's instructions reach the storyboard model", async () => {
  const m = model(beats => beats.map(b => choice({ n: b.n })));
  await storyboard(rough, sources, { brief: { context: "Plant nursery", instructions: "Show the seed packet when seeds are mentioned" }, assets: [] }, quiet, m);
  assert.ok(m.users.every(u => u.includes("Show the seed packet when seeds are mentioned")));
  assert.ok(!data(request([0], piecesOf(rough), { assets: [] }, [])).includes("instructions"));
});

test("titles in the wrong script, about another beat, or copied from speech are refused", () => {
  const heard = captions[2].words;
  assert.equal(titleProblem("Soil check", "callout", heard), undefined);
  assert.match(titleProblem("मिट्टी check", "callout", heard)!, /Roman/);
  assert.match(titleProblem("Seed packets", "callout", heard)!, /not about/);
  assert.match(titleProblem("Main soil check kar raha hoon", "callout", heard)!, /spoken sentence/);
  assert.match(titleProblem("Soil check nahi", "strike", heard)!, /negative/);
  assert.match(titleProblem("Check the soil and sunlight every single morning", "callout", heard)!, /too long/);
  // The opening headline may sum up the whole video.
  assert.equal(accept(choice({ template: "hook", title: "1000 seeds, one bag" }), beat(0), 0, said, { assets: [] }, []).scene.template, "hook");
  const listed = accept(choice({ template: "checklist", items: ["Soil", "Sunlight", "Free delivery box"] }), beat(2), 2, `${said} free`, { assets: [] }, []).scene;
  assert.deepEqual(listed.items!.map(i => i.text), ["Soil", "Sunlight"], "an item nobody said in this beat is left out");
  assert.ok(Math.abs(listed.items![1].at - captions[2].words[4].start) < 0.001, "an item lands on its word");
});

test("a figure or claim said in Hindi counts as said, an invented one does not", () => {
  assert.equal(grounded("1000 seeds", said), "1000 seeds");
  assert.equal(grounded("Discount", "आज डिस्काउंट भी है"), "Discount");
  assert.equal(grounded("2000 seeds", said), null);
  assert.equal(grounded("50% off", said), null);
  assert.ok(anchored("1000 packets", captions[1].words));
  const counted = accept(choice({ template: "counter", title: "Seeds in a bag" }), beat(1), 1, said, { assets: [] }, []).scene;
  assert.deepEqual([counted.template, counted.value], ["counter", 1000]);
  assert.equal(sceneFor([captions[1]], { assets: [] }).value, 1000);
});

test("refused scenes are asked about once more, with the reason", async () => {
  const m = model((beats, call) => beats.map(b => call === 1 && b.n === 2 ? choice({ n: 2, template: "callout", title: "Purchase now" }) : b.n === 2 ? choice({ n: 2, template: "callout", title: "1000 seeds" }) : choice({ n: b.n })));
  const { body, ai } = await storyboard(rough, sources, { assets: [] }, quiet, m);
  assert.deepEqual(m.asked[1].map(b => b.n), [2]);
  assert.match(m.asked[1][0].problem!, /not about/);
  assert.equal(body.clips[1].scene!.title, "1000 seeds");
  assert.deepEqual([ai!.retried, ai!.fallback.length, ai!.accepted], [1, 0, body.clips.length]);
});

test("a failed batch does not cost the later scenes theirs, and is reported scene by scene", async () => {
  const long = { ...rough, clips: [0, 1, 2].map(k => ({ ...rough.clips[0], id: `c${k + 1}` })) };
  const count = piecesOf(long).length;
  assert.ok(count > 10);
  const m = model((beats, call) => call === 1 ? new Error("stopped") : beats.map(b => choice({ n: b.n })));
  const { body, planner, ai } = await storyboard(long, sources, { assets: [] }, quiet, m);
  assert.deepEqual(ai!.fallback.map(f => f.scene), [1, 2, 3, 4, 5]);
  assert.equal(ai!.accepted, count - 5);
  assert.equal(ai!.failures.length, 1);
  assert.match(planner.note, /Rules chose scene 1, 2, 3, 4, 5/);
  assert.match(body.limitations[0], /Rules chose scene/);
  // Two failures in a row stop the asking, so an unusable model does not hold up the edit for an hour.
  const dead = model(() => new Error("stopped"));
  const none = await storyboard(long, sources, { assets: [] }, quiet, dead);
  assert.equal(none.planner.source, "fallback");
  assert.match(none.body.limitations[0], /Rules chose every scene, not a model/);
  assert.ok(none.ai!.calls === 2 && none.ai!.fallback.length === count);
});

test("a picture is shown once", async () => {
  const assets = [picture("b1", "leaf.jpg"), picture("b2", "pot.jpg")];
  const m = model(beats => beats.map(b => choice({ n: b.n, template: b.n % 2 ? "broll" : "talk", file: "leaf.jpg" })));
  const { body } = await storyboard(rough, sources, { assets }, quiet, m);
  const used = body.clips.flatMap(c => c.scene!.assets ?? []);
  assert.deepEqual(used.filter(id => id === "b1"), ["b1"]);
});

test("a long video keeps every second: beats and framing get coarser, and too many cuts are an error", () => {
  const lines = Array.from({ length: 200 }, (_, i) => cue("check the soil in every pot today", i * 3, 0.42));
  const long: any = { ...rough, clips: [{ ...rough.clips[0], end: 600, captions: lines }] };
  const pieces = piecesOf(long);
  assert.ok(pieces.length <= MAX_CLIPS && pieces.length > MAX_CLIPS / 3, `${pieces.length}`);
  assert.equal(pieces.at(-1)!.end, 600);
  pieces.forEach((c, i) => { if (i) assert.equal(c.start, pieces[i - 1].end); });
  assert.equal(pieces.reduce((n, c) => n + c.captions.length, 0), 200);

  const recording: any = { ...media, probe: { ...media.probe, duration: 600 } };
  const heard: any = { ...analysis, subject: { cx: 0.5, cy: 0.4, size: 0.1 }, transcript: { status: "done", detail: "", segments: lines.map(q => ({ start: q.start, end: q.end, text: q.text, words: q.words })) } };
  const plan = (units: any[]) => buildPlan({ projectId: "p", aspect: "9:16", sources: [{ media: recording, analysis: heard }], refs: [], segments: units, dropped: [], units, choice: fallbackChoice(units, {}), style: { pace: "fast" }, limitations: [] });
  const whole = plan([{ id: "s1", mediaId: "m", start: 0, end: 600, text: "" }]);
  assert.ok(whole.clips.length <= MAX_CLIPS);
  assert.equal(whole.clips.at(-1)!.end, 600);
  assert.equal(whole.clips.reduce((n, c) => n + c.end - c.start, 0).toFixed(1), "600.0");
  validatePlan(whole, "p", [recording]);
  assert.throws(() => plan(Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, mediaId: "m", start: i * 6, end: i * 6 + 5, text: "" }))), /100 separate cuts.*Nothing was dropped/);
});

test("the review reports blank panels, repeated pictures and scenes rules made, and leaves a rough cut alone", async () => {
  const { body } = await storyboard(rough, sources, { assets: [picture("b1", "leaf.jpg")] }, quiet, model(beats => beats.map(b => choice({ n: b.n }))));
  for (const i of [0, 2]) body.clips[i].scene = { template: "broll", layout: "split", assets: ["b1"], reason: "" };
  const m = { duration: 24 + (body.clips.at(-1)!.tail ?? 0), video: 24, audio: 24, black: [], frozen: [], panels: [{ clip: "c1", time: 0.4, detail: 40 }, { clip: "c3", time: 8.4, detail: 0.3 }] } as any;
  const codes = (plan: any, ai?: any) => critique(plan, m, sources, undefined, ai).map(f => `${f.scene}:${f.code}`);
  const found = codes(body, { calls: 1, asked: 6, accepted: 5, retried: 0, failures: [], fallback: [{ scene: 2, why: "x" }] });
  for (const want of ["3:blank-panel", "3:repeated-picture", "2:rule-made"]) assert.ok(found.includes(want), `${want} in ${found}`);
  assert.ok(!found.includes("1:blank-panel"));
  assert.ok(critique({ ...rough }, { ...m, duration: 24, panels: [] }, sources).every(f => ["length", "sync", "loudness", "clipping", "black", "frozen", "stray-clip", "shown-small"].includes(f.code)));
});

test("captions leave the middle of the frame to graphics that sit there, and long text gets smaller", () => {
  const scene = (template: any, layout: any) => ({ template, layout, reason: "" });
  assert.equal(captionPlace(scene("lowerthird", "full"), "middle"), "bottom");
  assert.equal(captionPlace(scene("steps", "card"), "top"), "bottom");
  assert.equal(captionPlace(scene("talk", "full"), "middle"), "middle");
  assert.equal(fit("Soil", 60, 900, 2), 60);
  assert.ok(fit("A".repeat(40), 60, 900, 1) < 40);
});

// Seen in the first live run on the owner's own project.
const { pictureOld } = await import("../../lib/edit/jobs");
const { refine } = await import("../../lib/edit/select");
const { makePlan } = await import("../../lib/edit/plan");
const { ollamaProvider } = await import("../../lib/ai/ollama");

test("an analysis from before faces and pauses were measured counts as out of date", () => {
  const old: any = { ...analysis }, looked = { ...analysis, pauses: [], subjectNote: "No face was found consistently." };
  assert.ok(pictureOld(old, media));
  assert.ok(pictureOld({ ...old, pauses: [] }, media), "no face and no reason why");
  assert.ok(pictureOld({ ...old, subject: { cx: 0.5, cy: 0.4, size: 0.1 } }, media), "pauses were not measured");
  assert.ok(!pictureOld(looked, media));
  assert.ok(!pictureOld(old, { ...media, role: "reference" }));
});

test("a wordless moment left beside a cut is removed, and the words around it are not", () => {
  // Nobody speaks until 0.7 s, then a take is abandoned and begun again.
  const take = "check the soil in every pot today please", again = cue(`${take} and ${take} and water it well`, 0.7);
  const a: any = { ...analysis, transcript: { status: "done", detail: "", segments: [again] } };
  const { units, dropped } = refine([{ id: "s1", mediaId: "m", start: 0, end: 12, text: again.text }], [{ media, analysis: a }]);
  assert.deepEqual(dropped.sort((x, y) => x.start - y.start).map(d => [d.start < 0.1, d.reason]), [[true, "silence"], [false, "false start"]]);
  assert.match(units.map(u => u.text).join(" "), /^check the soil in every pot today please and water it well$/);
  // Without words to go by, or without a cut, a short start is left alone.
  assert.equal(refine([{ id: "s1", mediaId: "m", start: 0, end: 4, text: "" }], [{ media, analysis }]).units[0].start, 0);
});

test("the model is not asked which parts to keep unless there is a length to reach, and a bad list costs no second call", async () => {
  const style = { captionPosition: "top", captionSize: "large", transition: "cut", zoom: "slow", rationale: "Calm pace" };
  const run = async (keep: string[], brief: object) => {
    const users: string[] = [];
    process.env.AI_PROVIDER = "ollama";
    const plan = await makePlan({ projectId: "p", aspect: "9:16", sources: [{ media, analysis: { ...analysis, pauses: LINES.slice(1).map((_, i) => [i * 4 + 3.4, i * 4 + 4] as [number, number]) } }], refs: [], brief },
      { name: "stand-in", complete: async (r: any) => { users.push(r.user); return { text: JSON.stringify({ keep, ...style }), inputTokens: 1, outputTokens: 1 }; } } as any);
    return { plan, users, seconds: plan.clips.reduce((n, c) => n + c.end - c.start, 0) };
  };
  const free = await run(["s99", "s99"], {}), whole = await run([], {});
  assert.equal(free.users.length, 1);
  assert.ok(!free.users[0].includes('"id":"s1"') && free.users[0].includes("Return keep as []"));
  assert.deepEqual([free.plan.planner.source, free.plan.ai!.failures.length, free.seconds], ["ollama", 0, whole.seconds]);
  const target = await run(["s99", "s1", "s1"], { targetSec: 22 });
  assert.equal(target.users.length, 1);
  assert.equal(target.plan.planner.source, "ollama");
  assert.match(target.plan.limitations[0], /choice of what to keep was not usable/);
  assert.equal(target.plan.captions.size, "large", "its style choices are still used");
});

test("the review sees a stray wordless clip and a speaker shown small, in a rough cut too", () => {
  const plan: any = { ...rough, clips: [{ ...rough.clips[0], id: "c1", end: 0.15, captions: [] }, { ...rough.clips[0], id: "c2", start: 0.2, framing: "fit" }] };
  const found = critique(plan, { duration: 23.95, video: 23.95, audio: 23.95, black: [], frozen: [] } as any, sources);
  assert.deepEqual(found.map(f => [f.scene, f.code, f.op?.op]), [[1, "stray-clip", "removeClips"], [2, "shown-small", undefined]]);
  const known = [{ media, analysis: { ...analysis, subject: { cx: 0.5, cy: 0.4, size: 0.1 } } }];
  assert.ok(!critique({ ...plan, clips: [plan.clips[1]] }, { duration: 23.8, video: 23.8, audio: 23.8, black: [], frozen: [] } as any, known).length, "the person asked for the whole picture");
});

test("a slow model is reported as slow, by name, and never as 'not running'", async () => {
  const { createServer } = await import("node:http");
  const server = createServer(() => {}); // accepts the request and never answers
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const at = (baseUrl: string, fetcher?: any) => ollamaProvider({ baseUrl, model: "big", timeoutSec: 1, numCtx: 2048 }, fetcher).complete({ model: "big", system: "", user: "", schemaName: "x", schema: {}, maxOutputTokens: 10 } as any);
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  await assert.rejects(at(url), /took longer than 1 seconds with big.*smaller one/);
  await assert.rejects(at(url, async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_HEADERS_TIMEOUT" } }); }), /took longer than/);
  server.closeAllConnections(); await new Promise(r => server.close(r));
  await assert.rejects(at(url), /not running/);
});
