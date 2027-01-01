/** The voice must run on through a split, and be in place after every kind of join. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mix, RATE, spansOf } from "../../lib/edit/soundtrack";
import { planDuration } from "../../lib/edit/timeline";
const clip = (start: number, end: number, o: object = {}): any => ({ id: "c", mediaId: "m", start, end, transition: { type: "cut", duration: 0 }, captions: [], ...o });
// Every sample tells which moment of the recording it is from.
const ramp = (s: any, from: number, count: number) => { const o = new Int16Array(count * 2); for (let i = 0; i < count; i++) o[2 * i] = o[2 * i + 1] = 1000 + Math.floor((Math.round(s.source * RATE) + from + i) / 96); return o; };
const track = (clips: any[]) => { const { spans, seconds } = spansOf(clips); return { spans, seconds, out: mix(spans, seconds, ramp) }; };

test("a split is not heard: the recording runs on without a missing or repeated sample", () => {
  const cuts = [2, 4.11, 6.373, 7.9, 11.14, 13.32, 15.8], { spans, out } = track(cuts.slice(1).map((e, i) => clip(cuts[i], e)));
  assert.equal(spans.length, 1);
  for (let i = 300; i < out.length / 2 - 700; i++) if (out[2 * i] !== 1000 + Math.floor((2 * RATE + i) / 96)) assert.fail(`sample ${i}`);
});
test("after many splits voice and picture stay within 45 ms, whatever the clip lengths", () => {
  const clips = Array.from({ length: 60 }, (_, i) => clip(i * 0.516, (i + 1) * 0.516)), { spans } = track(clips);
  let at = 0;
  for (const c of clips) { const s = spans.findLast(x => x.at <= at + 1e-6)!; assert.ok(Math.abs(s.source + at - s.at - c.start) < 0.046); at += Math.round((c.end - c.start) * 30) / 30; }
});
test("a cut, a crossfade, a fade and an end card keep the length and the place of the voice", () => {
  const clips = [clip(1, 3), clip(5, 7), clip(20, 22, { transition: { type: "crossfade", duration: 0.25 } }), clip(30, 32, { transition: { type: "fade", duration: 0.25 } }), clip(40, 41, { tail: 2 })];
  const { out, seconds } = track(clips);
  assert.ok(Math.abs(seconds - planDuration(clips)) < 1e-9 && out.length === Math.round(seconds * RATE) * 2);
  const at = (t: number) => out[Math.round(t * RATE) * 2], is = (t: number, source: number) => assert.ok(Math.abs(at(t) - 1000 - source * 500) <= 1, `${t}: ${at(t)}`);
  is(1, 2); is(3, 6); is(4.75, 21); is(6.75, 31); is(8.25, 40.5);
  assert.equal(at(9.5), 0, "nothing after the last word");
  // At a cut the level neither drops out nor jumps.
  for (let t = 1.98; t < 2.02; t += 0.0005) assert.ok(at(t) > 1950 && at(t) < 5000, `${t}: ${at(t)}`);
});
