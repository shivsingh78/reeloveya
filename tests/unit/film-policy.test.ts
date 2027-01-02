/** A page that is filmed can reach nothing outside its own folder. Real renderer, real browser, a local server that counts. */
import "../block-external.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
const { captionHtml } = await import("../../lib/edit/captions");
const { FILM_POLICY } = await import("../../lib/render/policy");
const { hyperframes } = await import("../../lib/programs");
const { ffmpegPath, ffprobePath } = await import("../../lib/render/probe");

const asked: string[] = [];
const server = createServer((req, res) => { asked.push(req.url!); res.setHeader("access-control-allow-origin", "*"); res.end("x"); });
await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
const dir = mkdtempSync(path.join(tmpdir(), "film-policy-"));
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

async function film(name: string, guarded: boolean) {
  const web = path.join(dir, name), at = `http://127.0.0.1:${(server.address() as any).port}/${name}`;
  mkdirSync(web);
  copyFileSync("node_modules/gsap/dist/gsap.min.js", path.join(web, "gsap.min.js"));
  let html = captionHtml([{ text: "hello", kind: "caption" } as any], { width: 270, height: 480 }, { enabled: true, position: "bottom", size: "medium" })
    .replace("</body>", `<script>fetch("${at}/fetch").catch(()=>{});new Image().src="${at}/image";navigator.sendBeacon("${at}/beacon","x");</script></body>`);
  assert.ok(html.includes(FILM_POLICY));
  if (!guarded) html = html.replace(FILM_POLICY, "");
  writeFileSync(path.join(web, "index.html"), html);
  await promisify(execFile)(...hyperframes(["render", web, "-o", path.join(web, "out"), "--format", "png-sequence", "--fps", "24", "--workers", "1"]), { timeout: 120000, maxBuffer: 1 << 25,
    env: { ...process.env, HYPERFRAMES_FFMPEG_PATH: ffmpegPath(), HYPERFRAMES_FFPROBE_PATH: ffprobePath(), DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1" } });
  assert.ok(readdirSync(path.join(web, "out")).some(f => f.endsWith(".png")), "frames were still made");
  return asked.filter(u => u.startsWith(`/${name}/`));
}

test("without the policy a filmed page reaches a local server; with it nothing gets out", async () => {
  assert.ok((await film("open", false)).length > 0, "the check can see a request");
  assert.deepEqual(await film("guarded", true), []);
});
