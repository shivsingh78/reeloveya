/** Hindi and Hinglish speech: chunk decoding, sentence splitting, shortening a single take, and what gets discarded.
 *  The sentences are made up. No speech model runs: the decode policy is exercised with stand-in results. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fitTarget, restarts, sentences } from "../../lib/edit/select";
import { applyOps } from "../../lib/edit/revise";
import { reliability } from "../../lib/edit/transcribe";

const python = (code: string) => execFileSync("python3", ["-B", "-c", `import sys; sys.path.insert(0, "scripts")\nfrom types import SimpleNamespace as S\nfrom decode import decode, looped\ndef seg(t, p=-0.5): return S(text=t, avg_logprob=p)\n${code}`]).toString().trim();

test("Hindi, English and Hinglish pass; loops and low-confidence noise do not", () => {
  const out = python(`good = ["आज हम अपने नए product के बारे में बात करेंगे और आपको price भी बताएंगे", "We will send one message to every eligible customer today.", "बहुत बहुत धन्यवाद, image भी है, price भी है"]
bad = ["यह message क्रिएट क्रिएट क्रिएट क्रिएट क्रिएट", "तो यूँँँँँँँँँँँँ", "अगर " * 40]
print([looped([seg(t)]) for t in good], [looped([seg(t)]) for t in bad], looped([seg("ठीक है", -2.5)]))`);
  assert.equal(out, "[False, False, False] [True, True, True] True");
});

test("a looping chunk is retried with repeats blocked, and dropped if that loops too", () => {
  const out = python(`loop = [seg("अगर " * 40)]
fine = [seg("अगर आपको याद हो")]
calls = []
def second(a, **kw): calls.append(kw); return fine if kw else loop
def never(a, **kw): return loop
def first(a, **kw): calls.append(kw); return fine
print(decode(second, None)[1], decode(never, None), decode(first, None)[1], calls)`);
  assert.equal(out, "False ([], True) False [{}, {'no_repeat_ngram_size': 3}, {}]");
});

// One take with no punctuation and almost no gap between words; only the measured pauses mark the phrases.
const phrases = ["आज हम अपना नया system दिखाएंगे", "एक message सब customers को जाएगा", "साथ में image और price भी", "आप यहीं से purchase कर सकते हैं"];
const words = phrases.join(" ").split(" ").map((word, i) => ({ word, start: i * 0.5, end: i * 0.5 + 0.49 }));
const marks = phrases.slice(0, -1).map((_, i) => phrases.slice(0, i + 1).join(" ").split(" ").length * 0.5);
const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], pauses: marks.map(t => [t - 0.1, t + 0.1]), transcript: { status: "done", detail: "", segments: [{ start: 0, end: words.length * 0.5, text: phrases.join(" "), words }] } };
const sources: any = [{ media: { id: "m", probe: { duration: words.length * 0.5, width: 1920, height: 1080 } }, analysis }];
const whole = { id: "c1", mediaId: "m", start: 0, end: words.length * 0.5, text: "" };

test("unpunctuated Hindi is divided into phrases at measured pauses", () => {
  assert.deepEqual(sentences(whole, analysis).map(u => u.text), phrases);
  assert.equal(sentences(whole, { ...analysis, pauses: [] }).length, 1);
});

test("a single continuous take can be shortened by whole phrases", () => {
  const target = whole.end / 2;
  assert.ok(fitTarget(sentences(whole, analysis).map((u, i) => ({ ...u, id: `${i}` })), sources, "", target).length < 4);
  const body: any = { aspect: "9:16", sources: ["m"], removed: [], captions: { enabled: false }, clips: [{ id: "c1", mediaId: "m", start: 0, end: whole.end, framing: "fit", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [] }] };
  const out = applyOps(body, [{ op: "targetDuration", seconds: target }], sources).body;
  const kept = out.clips.reduce((n, c) => n + c.end - c.start, 0);
  assert.ok(kept < whole.end && kept <= target * 1.1, `${kept}`);
  for (const c of out.clips) for (const edge of [c.start, c.end]) assert.ok([0, whole.end, ...marks].some(t => Math.abs(t - edge) < 0.01), `cut at ${edge} is not a phrase edge`);
  assert.ok(out.removed.length > 0);
  assert.equal(body.clips.length, 1);
});

test("the handful of words from a failed decode is still discarded, with the same threshold", () => {
  const few: any = { status: "done", model: "small", version: 2, detail: "", segments: [{ start: 1, end: 8, text: "a b", words: words.slice(0, 10) }] };
  const out = reliability(few, [], 50);
  assert.equal(out.status, "unreliable");
  assert.equal(out.version, 2);
});

test("a take that is begun again loses the first attempt; parallel phrasing is kept", () => {
  const said = (text: string) => text.split(" ").map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const twice = said("so today I am going to show you a new so today I am going to show you my garden");
  const [cut, ...more] = restarts(twice);
  assert.equal(more.length, 0);
  assert.equal(cut[0], 0);
  assert.equal(twice.filter(w => w.start >= cut[1]).map(w => w.word).join(" "), "so today I am going to show you my garden");
  // A changed word in the second attempt is still the same take.
  assert.equal(restarts(said("अभी मैंने अपने फ़ोन से एक खास फोटो ली अभी मैंने अपने फ़ोन से एक फोटो ली है")).length, 1);
  for (const fine of ["the photo is going out too, the price is going out too, the discount is going out too", "साथ में इमेज भी जा रही है, प्राइस भी जा रहा है, डिसकाउंट भी जा रहा है,", "if you want to grow your shop if you want to save your time", "we water the plants and we feed the plants every week", "आप यहाँ से खरीद सकते हैं आप यहाँ से पूछ सकते हैं"]) assert.deepEqual(restarts(said(fine)), [], fine);
});
