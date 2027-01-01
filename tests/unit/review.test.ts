/** The review of a finished video, on generated footage that is damaged on purpose. Real FFmpeg and, for caption places,
 *  a real browser; no model. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { env, tempData } from "./helpers";
const dir = tempData("review");
import { review } from "../../lib/edit/critic";
import { captionBox, contactSheets, cutWords, missing, placement, titles } from "../../lib/edit/quality";
import { FONTS } from "../../lib/render/composition";
import { sceneHtml } from "../../lib/edit/compose";
env({}); process.env.REELOVEYA_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));

const ff = (...args: string[]) => execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", ...args]), at = (n: string) => path.join(dir, n);
// A voice: a tone that rises and falls unevenly, like syllables, with a breath now and then.
const voice = "aevalsrc='0.35*sin(2*PI*220*t)*max(0.03,abs(sin(2*PI*1.7*t)*sin(2*PI*0.61*t+0.4)))*if(lt(mod(t,3.1),2.7),1,0.02)':s=48000:d=12";
ff("-f", "lavfi", "-i", "testsrc2=s=540x960:r=30:d=12", "-f", "lavfi", "-i", voice, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-b:a", "128k", at("raw.mp4"));
const media: any = { id: "m", projectId: "p", role: "raw", name: "talk.mp4", probe: { duration: 12, width: 540, height: 960, hasAudio: true } };
const text = "Water your plants every single morning before the sun gets hot and check the soil with one finger".split(" ");
const words = text.map((word, i) => ({ word, start: 0.2 + i * 0.6, end: 0.7 + i * 0.6 }));
const analysis: any = { id: "a", mediaId: "m", scenes: [], silences: [], pauses: [], subject: { cx: 0.5, cy: 0.3, size: 0.1 }, transcript: { status: "done", detail: "", segments: [{ start: 0.2, end: 11, text: text.join(" "), words }] } };
const sources: any = [{ media, analysis }];
const clip = (id: string, start: number, end: number, more: object = {}) => ({ id, mediaId: "m", start, end, framing: "crop", cropX: 0.5, zoom: "punch", transition: { type: "cut", duration: 0 }, captions: words.filter(w => w.start >= start && w.end <= end).map(w => ({ start: w.start, end: w.end, text: w.word, words: [w] })), ...more });
const plan = (clips: any[], more: object = {}): any => ({ projectId: "p", aspect: "9:16", sources: ["m"], clips, captions: { enabled: true, position: "bottom", size: "medium" }, audio: { keepOriginal: true }, stage: "edit", removed: [], limitations: [], provenance: { references: [], analyses: [] }, ...more });
// Two parts of the recording, cut between words: 0.13–4.33 and 6.13–10.33.
const two = plan([clip("c1", 0.13, 4.33), clip("c2", 6.13, 10.33)]);
const made = (name: string, { video = "null", audio = "anull" } = {}) => {
  ff("-i", at("raw.mp4"), "-filter_complex", `[0:v]split[a][b];[a]trim=0.13:4.33,setpts=PTS-STARTPTS[v0];[b]trim=6.13:10.33,setpts=PTS-STARTPTS[v1];[0:a]asplit[c][d];[c]atrim=0.13:4.33,asetpts=PTS-STARTPTS[a0];[d]atrim=6.13:10.33,asetpts=PTS-STARTPTS[a1];[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][s];[v]fps=30,${video}[vo];[s]volume=1.9,${audio}[ao]`, "-map", "[vo]", "-map", "[ao]", "-t", "8.4", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-b:a", "128k", at(name));
  return at(name);
};
const look = async (file: string, p = two) => (await review(file, p, sources, undefined, [media], () => at("raw.mp4"))).findings.filter(f => f.code !== "loudness");

test("a sound video has nothing to report, and each kind of damage is found where it is", { concurrency: false }, async () => {
  assert.deepEqual((await look(made("good.mp4"))).map(f => f.code), []);
  const hole = await look(made("hole.mp4", { audio: "volume=0:enable='between(t,5.0,5.3)'" }));
  assert.deepEqual(hole.map(f => [f.code, f.scene, f.severity]), [["dropout", 2, "blocking"]]);
  assert.ok(Math.abs(hole[0].time - 5) < 0.3, String(hole[0].time));
  const late = await look(made("late.mp4", { audio: "adelay=150:all=1" }));
  assert.ok(late.some(f => f.code === "out-of-step" && /1[3-7]0 ms after/.test(f.evidence)), JSON.stringify(late));
  const blank = await look(made("blank.mp4", { video: "drawbox=c=0x707070:t=fill:enable='between(n,60,64)',drawbox=c=white:t=fill:w=iw/2:enable='eq(n,180)'" }));
  assert.deepEqual(blank.map(f => [f.code, f.time]), [["blank-frame", 2], ["flash", 6]]);
  const quiet = await look(made("mute.mp4", { audio: "volume=0.003:enable='gt(t,4.2)'" }));
  assert.ok(quiet.some(f => f.code === "sound-lost" && f.scene === 2));
  // The same hole is right where the person turned this clip down.
  assert.ok(!(await look(at("mute.mp4"), plan([two.clips[0], { ...two.clips[1], volume: 0 }]))).some(f => /sound|dropout/.test(f.code)));
});

test("music under the voice does not hide a hole, and a recording made too loud is named", async () => {
  ff("-i", at("good.mp4"), "-f", "lavfi", "-i", "sine=frequency=440:duration=8.4", "-filter_complex", "[0:a]volume=0:enable='between(t,1.0,1.3)'[v];[1:a]volume=0.1[m];[v][m]amix=inputs=2:normalize=0[a]", "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", at("music.mp4"));
  assert.ok((await look(at("music.mp4"))).some(f => f.code === "dropout"));
  ff("-i", at("raw.mp4"), "-af", "volume=20dB,aformat=sample_fmts=s16", "-c:v", "copy", "-c:a", "pcm_s16le", at("loud.mov"));
  const { findings } = await review(at("good.mp4"), two, sources, undefined, [media], () => at("loud.mov"));
  assert.ok(findings.some(f => f.code === "recorded-distorted"));
});

test("a cut through a word is found and can be moved to its edge; a cut in a pause is not one", () => {
  const found = cutWords(plan([clip("c1", 0.1, 4.2), clip("c2", 6.5, 10.3)]), sources); // inside "single" and "gets"
  assert.deepEqual(found.map(f => [f.clip, f.code]), [["c1", "cut-word"], ["c2", "cut-word"]]);
  assert.ok(found[0].op?.op === "trimClip" && found[0].op.end > 4.3 && found[1].op?.op === "trimClip" && found[1].op.start > 6.7, "most of the first word is kept whole, the last bit of the second is dropped");
  assert.deepEqual(cutWords(two, sources), []);
  assert.deepEqual(cutWords(plan([clip("c1", 0.1, 4.2), clip("c2", 4.2, 10.3)]), sources), [], "a recording only divided there goes on");
  assert.deepEqual(cutWords(plan([clip("c1", 0.1, 4.2)]), [{ media, analysis: { ...analysis, pauses: [[4.1, 4.3]] } }] as any), []);
});

test("captions over graphics, titles or the app's own buttons, missing pictures and titles nobody said are reported", () => {
  const one = (more: object, c: object = {}) => plan([clip("c1", 0.1, 10, c)], more), codes = (p: any) => [...new Set(placement(p).map(f => f.code))];
  assert.deepEqual(codes(two), []);
  const caps = { enabled: true, position: "bottom", size: "medium" }, hook = { scene: { template: "hook", layout: "full", title: "Water first", reason: "" } };
  assert.deepEqual(codes(one({ captions: { ...caps, y: 0.9 } })), ["caption-edge"]);
  assert.deepEqual(codes(one({ captions: { ...caps, y: 0.12 } }, hook)), ["caption-over-graphic"]);
  assert.deepEqual(codes(one({ captions: { ...caps, y: 0.12 } }, { scene: { ...hook.scene, hidden: true } })), []);
  const title = { id: "e1", kind: "text", clip: "c1", at: 0, seconds: 5, x: 0.5, y: 0.75, width: 0.8, text: "Morning care" };
  assert.deepEqual(codes(one({ elements: [title] })), ["caption-covered"]);
  assert.deepEqual(codes(one({ elements: [{ ...title, y: 0.2 }] })), []);
  assert.deepEqual(missing(one({ elements: [{ ...title, kind: "image", asset: "gone" }], audio: { keepOriginal: true, music: { mediaId: "song", volume: 1, under: 18 } } }), [media]).map(f => f.code), ["missing-media", "missing-media"]);
  const said = (t: string) => titles(one({}, { scene: { ...hook.scene, title: t } }), sources).length;
  assert.deepEqual([said("Water first"), said("Invoice software")], [0, 1]);
  assert.equal(titles(plan([{ ...clip("c1", 0, 4), captions: [{ start: 0, end: 3, text: "सुबह पौधों को वॉटर देना" }], ...{ scene: { ...hook.scene, title: "Water" } } }]), [{ media, analysis: { ...analysis, transcript: { ...analysis.transcript, segments: [] } } }] as any).length, 0, "the same word in another script counts");
});

test("contact sheets show every scene once, in order, and long videos on several pictures", async () => {
  const many = plan(Array.from({ length: 28 }, (_, i) => clip(`c${i + 1}`, i * 0.3, (i + 1) * 0.3)));
  const sheets = await contactSheets(made("good2.mp4"), many, n => at(`sheet${n}.jpg`));
  assert.deepEqual(sheets.map(s => s.scenes.length), [12, 12, 4]);
  assert.deepEqual(sheets.flatMap(s => s.scenes), Array.from({ length: 28 }, (_, i) => i + 1));
  for (const n of [1, 2, 3]) assert.ok(statSync(at(`sheet${n}.jpg`)).size > 5000);
  const lots = await contactSheets(at("good2.mp4"), plan(Array.from({ length: 80 }, (_, i) => clip(`c${i + 1}`, i * 0.1, (i + 1) * 0.1))), n => at(`lot${n}.jpg`));
  assert.equal(lots.length, 4);
});

const chrome = process.env.CHROME_PATH || path.join(os.homedir(), ".local/bin/google-chrome");
test("the estimated place of a caption covers the drawn one and is not much larger", { skip: existsSync(chrome) ? false : "Chrome is not installed" }, async () => {
  const { chromium } = await import("playwright-core"), browser = await chromium.launch({ executablePath: chrome });
  const web = at("web"); mkdirSync(path.join(web, "fonts"), { recursive: true }); copyFileSync("node_modules/gsap/dist/gsap.min.js", path.join(web, "gsap.min.js"));
  for (const w of [500, 700, 800]) for (const set of ["latin", "devanagari"]) copyFileSync(`node_modules/@fontsource/${FONTS.poppins.pkg}/files/${FONTS.poppins.pkg}-${set}-${w}-normal.woff2`, path.join(web, "fonts", `${FONTS.poppins.pkg}-${set}-${w}-normal.woff2`));
  try {
    const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
    for (const line of ["Water it", "Check the soil with one finger every morning", "सुबह पौधों को पानी ज़रूर देना है", "Extraordinarily complicated refrigeration"]) for (const size of ["medium", "large"]) for (const align of [undefined, "left", "right"]) {
      const c = clip("c1", 0, 4, { captions: [{ start: 0, end: 4, text: line }] }), p = plan([c], { captions: { enabled: true, position: "bottom", size, animation: "none", align } });
      writeFileSync(path.join(web, "index.html"), sceneHtml([{ clip: c as any, plan: p, assets: [] }], { width: 540, height: 960 }).html);
      await page.goto(`file://${web}/index.html`); await page.evaluate(() => document.fonts.ready);
      const real = await page.evaluate(() => { const r = [...document.querySelector(".cap span")!.getClientRects()]; return { left: Math.min(...r.map(x => x.left)) / 540, right: Math.max(...r.map(x => x.right)) / 540, top: Math.min(...r.map(x => x.top)) / 960, bottom: Math.max(...r.map(x => x.bottom)) / 960 }; });
      const guess = captionBox(c as any, p, line), name = JSON.stringify({ line, size, align, real, guess });
      assert.ok(guess.left <= real.left + 0.03 && guess.right >= real.right - 0.03 && guess.bottom >= real.bottom - 0.02 && guess.top <= real.top + 0.02, `too small: ${name}`);
      assert.ok(guess.bottom - real.bottom < 0.075, `too tall: ${name}`);
    }
  } finally { await browser.close(); }
});
