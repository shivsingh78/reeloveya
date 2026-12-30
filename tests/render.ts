/** Real renders at every duration. Voice is a locally generated tone standing in for the TTS provider. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, cpSync } from "node:fs";
import path from "node:path";
import { env, tempData, LIVE } from "./unit/helpers";

const dir = tempData("render");
const { createScript, editScript, transition, resetVoiceSegment } = await import("../lib/scripts");
const { storeAsset } = await import("../lib/assets");
const { repo } = await import("../lib/store");
const { ffmpeg } = await import("../lib/render/probe");
const { produce } = await import("../lib/render/pipeline");

const make = async (name: string, args: string[]) => { const f = path.join(dir, name); await ffmpeg([...args, f]); return readFileSync(f); };
const meta = { source: "company" as const, license: "test fixture" };
let spoken = 0;
const tone = (seconds: number) => ({ name: "tone", async synthesize() { spoken++; return make(`tone${spoken}.wav`, ["-f", "lavfi", "-i", `sine=frequency=${300 + spoken * 20}:duration=${seconds}`]); } });
const results: string[] = [];
const keep = process.env.KEEP_DIR;

try {
  const clip = await storeAsset(await make("clip.mp4", ["-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30:duration=4", "-pix_fmt", "yuv420p"]), ".mp4", { ...meta, kind: "video", label: "clip" });
  const still = await storeAsset(await make("still.jpg", ["-f", "lavfi", "-i", "color=c=0x1d5c63:s=900x1600", "-frames:v", "1"]), ".jpg", { ...meta, kind: "image", label: "still" });
  const cases = [
    { duration: 15, language: "hinglish" as const, voice: true },
    { duration: 30, language: "hindi" as const, voice: true },
    { duration: 60, language: "english" as const, voice: false },
  ];
  for (const c of cases) {
    env(c.voice ? { ...LIVE, SARVAM_ENABLED: "true", SARVAM_API_KEY: "test" } : {}); process.env.REELOVEYA_DATA_DIR = dir;
    let s = await createScript({ topic: `Length ${c.duration}`, language: c.language, duration: c.duration, provider: "template" });
    s = await editScript(s.id, { ...s.content, hookAssetId: still.id, scenes: s.content.scenes.map((x, i) => (i === 0 ? { ...x, assetId: clip.id } : x)) });
    await transition(s.id, "submit", s.version); s = await transition(s.id, "approve", s.version);
    const id = `r${c.duration}`;
    await repo.update(db => { db.renders.push({ id, scriptId: s.id, version: s.version, topic: s.topic, status: "rendering", createdAt: new Date().toISOString(), content: s.content, quality: "final" }); });
    const db = await repo.read();
    const t = Date.now();
    const out = await produce(db.renders.find(r => r.id === id)!, db, c.voice ? { voice: tone(1.5) } : {});
    assert.ok(Math.abs(out.duration! - c.duration) <= 0.35, `duration ${out.duration}`);
    assert.equal(`${out.width}x${out.height}`, "1080x1920");
    assert.equal(out.hasAudio, c.voice);
    assert.equal(out.captionSync, c.voice ? "segment audio" : "estimated");
    results.push(`PASS ${c.duration}s ${c.language}: ${out.width}x${out.height}, ${out.duration}s, voice ${out.voice}, ${(out.sizeBytes! / 1e6).toFixed(1)} MB, rendered in ${Math.round((Date.now() - t) / 1000)}s`);
    if (keep) { mkdirSync(keep, { recursive: true }); cpSync(path.join(dir, "renders", out.file!), path.join(keep, out.file!)); }

    if (c.duration === 15) {
      // Cached segments are not regenerated or re-billed; "redo" regenerates exactly one.
      const before = spoken, billed = (await repo.read()).spend.length;
      await produce(db.renders.find(r => r.id === id)!, await repo.read(), { voice: tone(1.5) });
      assert.equal(spoken, before);
      assert.equal((await repo.read()).spend.length, billed);
      await resetVoiceSegment(s.id, 1);
      await produce(db.renders.find(r => r.id === id)!, await repo.read(), { voice: tone(1.5) });
      assert.equal(spoken, before + 1);
      // Long narration stretches the video instead of being cut off.
      await repo.update(d => { d.assets = d.assets.filter(a => a.kind !== "audio"); d.spend = []; });
      const long = await produce(db.renders.find(r => r.id === id)!, await repo.read(), { voice: tone(5) });
      assert.ok(long.duration! > 15 && long.note, "expected a longer video with a note");
      results.push(`PASS segment cache, single-segment redo, long narration extends to ${long.duration}s`);
    }
  }
  console.log(results.join("\n"));
  console.log("ALL PASSED");
} catch (e) {
  console.log(results.join("\n"));
  console.error("FAIL", e);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
