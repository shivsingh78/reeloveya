/** Which pauses are cut. Made-up word times. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEEP, kindOfPause, pauseCuts } from "../../lib/edit/pauses";

const w = (word: string, start: number, end: number) => ({ word, start, end });
const kept = (cuts: [number, number][], from: number, to: number) => (to - from) - cuts.reduce((n, [s, e]) => n + (e - s), 0);

test("a hesitation is shortened; the pause after a sentence or before a figure survives", () => {
  assert.equal(kindOfPause(w("the", 0, 1), w("price", 2, 3)), "hesitation");
  assert.equal(kindOfPause(w("done.", 0, 1), w("Next", 2, 3)), "sentence");
  assert.equal(kindOfPause(w("is", 0, 1), w("500", 2, 3)), "deliberate");
  assert.equal(kindOfPause(w("ready?", 0, 1), w("Good", 2, 3)), "deliberate");
  for (const [before, after, keep] of [["the", "price", KEEP.hesitation], ["done.", "Next", KEEP.sentence], ["only", "500", KEEP.deliberate]] as const) {
    const cuts = pauseCuts([w(before, 0, 1), w(after, 2, 2.5)], [[1, 2]], [], 2.5);
    assert.ok(Math.abs(kept(cuts, 1, 2) - keep) < 1e-9, `${before} ${after}: ${kept(cuts, 1, 2)}`);
  }
});

test("a short dip is cut only mid-phrase and only when long enough, and no cut reaches into a word", () => {
  const words = [w("we", 0, 0.5), w("sell", 1, 1.5), w("rings.", 1.8, 2.3), w("Today", 2.7, 3)];
  const cuts = pauseCuts(words, [], [[0.45, 1.05], [1.5, 1.8], [2.3, 2.7]], 3);
  assert.equal(cuts.length, 1, "0.3 s is normal speech, and 0.4 s after a sentence stays whole");
  for (const [s, e] of cuts) assert.ok(words.every(x => e <= x.start + 1e-9 || s >= x.end - 1e-9));
  assert.deepEqual(pauseCuts([], [[1, 2]], [[3, 3.5]], 4).length, 1);
});
