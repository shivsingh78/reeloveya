/** The checks on what the speech model returns, and how the decoder chooses a language and retries. No model. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { repairWords } from "../../lib/edit/transcript-check";
import { reliability } from "../../lib/edit/transcribe";

const w = (word: string, start: number, end: number) => ({ word, start, end });
const seg = (words: ReturnType<typeof w>[], logprob = -0.2) => ({ start: words[0].start, end: words.at(-1)!.end, text: words.map(x => x.word).join(" "), words, logprob });

test("zero-length, overlapping and out-of-range word times are evened out, and no word is added or lost", () => {
  const made = [seg([w("one", 1, 1.4), w("two", 1.4, 1.4), w("three", 1.4, 1.9), w("four", 1.8, 2.2), w("five", 2.2, 2.2), w("six", 2.2, 2.2), w("end", 9.9, 10.4)])];
  const { segments, warnings } = repairWords(made, 10);
  const words = segments.flatMap(s => s.words);
  assert.deepEqual(words.map(x => x.word), ["one", "two", "three", "four", "five", "six", "end"]);
  for (const [i, x] of words.entries()) assert.ok(x.end - x.start >= 0.04 && x.end <= 10 && (!i || x.start >= words[i - 1].end - 0.001), JSON.stringify(words));
  assert.equal(warnings[0].kind, "timing");
  assert.equal(made[0].words[1].end, 1.4, "the input is not changed");
  assert.deepEqual(repairWords([seg([w("a", 1.1800000000000002, 1.5000000000000002), w("b", 1.5, 2.4000000000000004)])], 10).warnings, [], "float noise is not a repair");
});

test("a crowd of squeezed words shares the time around it", () => {
  const { segments } = repairWords([seg([w("one", 1, 1.4), w("two", 1.4, 1.7), w("three", 1.7, 1.73), w("four", 1.73, 1.745), w("five", 1.745, 1.78), w("six", 1.78, 2.4)])], 10);
  const words = segments[0].words;
  for (const [i, x] of words.entries()) assert.ok(x.end - x.start >= 0.045 && (!i || x.start >= words[i - 1].end - 0.001), JSON.stringify(words));
  assert.ok(words[0].start === 1 && words.at(-1)!.end <= 2.4001, "nothing outside what these words already covered");
});

test("speech with no words, and doubtful passages, are named", () => {
  const t = reliability({ status: "done", detail: "2 speech segments", segments: [seg([w("start", 0.5, 4), w("here", 4, 9)]), seg([w("and", 20, 25), w("more", 25, 29)], -0.9)],
    warnings: [{ kind: "missing", start: 12, end: 20, note: "x" }] }, [[29, 30]], 30);
  assert.deepEqual(t.warnings!.map(x => [x.kind, x.start, x.end]), [["no-words", 9, 12], ["missing", 12, 20], ["unsure", 20, 29]]);
  assert.match(t.detail, /Not complete: check 0:09 to 0:12, 0:12 to 0:20/);
});

test("the decoder picks the language it reads surely, and offers other ways for a passage that failed", () => {
  const out = execFileSync("python3", ["-I", "-c", `
import sys, json
sys.path.insert(0, "scripts")
from types import SimpleNamespace as S
from decode import choose, attempts, confidence
said = {"en": [S(text="a b c", avg_logprob=-0.9)], "hi": [S(text="a b c", avg_logprob=-0.15)]}
tried = []
def sample(c): tried.append(c); return said[c]
picks = [choose([("en", 0.63), ("hi", 0.31)], sample), choose([("en", 0.97), ("hi", 0.02)], sample), len(tried)]
audio = [0.5] * (16000 * 12)
for i in range(16000 * 5, 16000 * 5 + 4000): audio[i] = 0.0
got = list(attempts(audio, 16000, 16000 * 11, "en", ["hi"]))
print(json.dumps({"picks": picks, "how": [g[0] for g in got], "wide": got[0][2], "half": got[1][2]}))
`], { encoding: "utf8" });
  const r = JSON.parse(out);
  assert.deepEqual(r.picks, ["hi", "en", 2], "a clear detection needs no second try");
  assert.deepEqual(r.how, ["with context", "in halves", "as hi"]);
  assert.deepEqual(r.wide, [[0, 16000 * 12]]);
  assert.ok(Math.abs(r.half[0][1] / 16000 - 5.1) < 0.3 && r.half[0][1] === r.half[1][0], "halved where it is quiet: " + JSON.stringify(r.half));
});
