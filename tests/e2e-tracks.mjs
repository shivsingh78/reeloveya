/** Videos and sounds on their own tracks, in a browser: canvas, playing and the rendered file must show the same moment.
 *  MOCKED: the transcriber, and a stand-in model that must never be asked. Rendering is real. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = Number(process.env.E2E_PORT || 3210), base = `http://127.0.0.1:${port}`, root = process.cwd(), ffmpeg = "node_modules/ffmpeg-static/ffmpeg";
const data = mkdtempSync(path.join(root, ".e2e-data-")), videos = path.join(data, "videos"), shots = process.env.SHOTS || path.join(data, "shots");
for (const d of [videos, shots]) mkdirSync(d, { recursive: true });
const clip = path.join(videos, "talk.mp4"), picture = path.join(videos, "pot.png"), music = path.join(videos, "calm.mp3");
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "gradients=s=1280x720:r=30:d=10:c0=0x335577:c1=0x886644:speed=0.01", "-f", "lavfi", "-i", "sine=frequency=330:duration=10,volume=enable='between(t,3.4,5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=0xff00ff:s=400x200", "-frames:v", "1", picture]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=4", "-ac", "2", music]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=360x640:r=30:d=3", "-vf", "geq=lum='30+2*N':cb=128:cr=128", "-pix_fmt", "yuv420p", "-crf", "8", path.join(videos, "count.mp4")]); // brighter with every frame
const say = (from, text) => ({ start: from, end: from + text.split(" ").length * 0.4, text, words: text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 })) });
const fake = path.join(data, "fake-python");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo '${JSON.stringify([say(0.2, "Number every invoice you send."), say(5.2, "It stops most payment disputes this year.")])}';; esac\n`);
chmodSync(fake, 0o755);
const mock = await startMockOllama(), asked = () => mock.requests.filter(r => r.messages).length;
const env = {
  ...process.env, REELOVEYA_DATA_DIR: data, DATABASE_URL: "", APP_MODE: "demo", APP_URL: base, AUTH_SECRET: randomBytes(24).toString("hex"), MONTHLY_API_BUDGET_USD: "0", AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url, OLLAMA_MODEL: "qwen3:4b-instruct",
  TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", APIFY_ENABLED: "false", OPENAI_ENABLED: "false", OPENAI_API_KEY: "", SARVAM_ENABLED: "false", PEXELS_ENABLED: "false",
  MCP_ENABLED: "true", MCP_MEDIA_DIRS: videos, REELOVEYA_URL: base, NODE_OPTIONS: `--import ${path.join(root, "tests/block-external.mjs")}`,
};
const password = "editor-test-1", tsx = (args, more = {}) => execFileSync("node_modules/.bin/tsx", args, { env: { ...env, NODE_OPTIONS: "", ...more }, encoding: "utf8" });
for (const who of ["a@test.local", "b@test.local"]) tsx(["scripts/user.ts", who, "approver"], { USER_PASSWORD: password });
tsx(["scripts/mcp-token.ts", "a@test.local"]);
const token = readFileSync(path.join(data, "mcp-token"), "utf8").trim();
const log = path.join(data, "server.log"), fd = openSync(log, "a");
const server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env, stdio: ["ignore", fd, fd] });
let browser, failures = 0;
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };
const until = async (fn, seconds = 15) => { for (const end = Date.now() + seconds * 1000; Date.now() < end;) { try { if (await fn()) return true; } catch {} await new Promise(r => setTimeout(r, 100)); } return false; };
const agent = async (tool, args) => { const r = await fetch(`${base}/api/agent/${tool}`, { method: "POST", headers: { "Content-Type": "application/json", authorization: `Bearer ${token}`, "x-agent-name": "Test app" }, body: JSON.stringify(args) }); return { status: r.status, ...await r.json() }; };
try {
  await until(async () => (await fetch(base + "/login")).ok, 40);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } }), errors = [];
  const login = async (c, email) => { const r = await c.request.post(`${base}/api/auth/login`, { data: { email, password } }); if (!r.ok()) throw new Error(`login ${r.status()}`); };
  await login(context, "a@test.local");
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept());
  const made = await (await context.request.post(`${base}/api/edit/projects`, { data: { name: "Manual", aspect: "9:16" } })).json(), id = made.id ?? made.project?.id, api = `${base}/api/edit/projects/${id}`;
  for (const [file, role] of [[clip, "raw"], [picture, "broll"], [music, "music"]]) { const r = await context.request.post(`${base}/api/edit/upload/${id}?${new URLSearchParams({ name: path.basename(file), role, rights: "yes" })}`, { headers: { "x-reeloveya-upload": "1", "content-type": "application/octet-stream" }, data: readFileSync(file) }); if (!r.ok()) throw new Error(`${role}: ${await r.text()}`); }
  await context.request.post(`${api}/sharing`, { data: { text: true } });
  await agent("analyze_video", { project_id: id });
  const detail = async () => (await context.request.get(api)).json(), head = async () => (await detail()).plans[0];
  if (!await until(async () => (await head())?.stage === "edit", 60)) throw new Error("no timeline");
  const askedBefore = asked(), started = (await head()).version;
  await page.goto(`${base}/editor/${id}`);
  const canvas = page.getByTestId("canvas"), btn = (name, where = page) => where.getByRole("button", { name, exact: true }), lanes = page.getByRole("group", { name: "Timeline lanes" }), card = n => page.locator(`[data-media="${n}"]`);
  const version = async () => (await head()).version, near = (a, b, by = 0.05) => Math.abs(a - b) <= by, slider = page.getByLabel("Moment of the video"), scale = async () => Number(await lanes.getAttribute("data-scale"));
  const shown = v => page.locator(`ol[aria-label="Timeline"][data-version="${v}"]`).waitFor(), ready = () => until(async () => (await canvas.getAttribute("data-ready")) === "true");
  const change = async act => { const v = await version(); await act(); if (!await until(async () => await version() === v + 1, 8)) throw new Error(`no version: ${await page.getByRole("alert").allInnerTexts()}`); await shown(v + 1); };
  const moment = async t => { await slider.fill(String(t)); await page.waitForTimeout(120); await ready(); };
  const pull = async (what, dx) => change(async () => { await what.scrollIntoViewIfNeeded(); const b = await what.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y, { steps: 4 }); await page.mouse.move(x + dx, y, { steps: 4 }); await page.mouse.up(); });
  await canvas.waitFor(); await ready();
  const gray = png => { const b = execFileSync(ffmpeg, ["-v", "error", "-i", "-", "-vf", "scale=90:160:flags=area,format=gray", "-f", "rawvideo", "-"], { input: png }); return (x, y) => b[Math.round(y * 159) * 90 + Math.round(x * 89)]; };

  // ---- a video and a sound from the library
  await page.getByLabel("I have the right to use").check(); await page.getByTestId("import").setInputFiles(path.join(videos, "count.mp4"));
  await until(() => card("count.mp4").isVisible()); check(await btn("Add at playhead", card("count.mp4")).isVisible(), "a clip is imported into the library");
  await moment(2); await change(() => btn("Add at playhead", card("count.mp4")).click());
  let e = (await head()).elements[0];
  check(e.kind === "video" && e.clip === "c1" && near(e.at, (await head()).clips[0].start + 2) && e.width === 1 && e.under, "it goes on a track of its own at the playhead", JSON.stringify(e));
  check(await page.locator('[data-tab="properties"]').getAttribute("aria-selected") === "true" && await page.getByRole("heading", { name: "Video layer" }).count() > 0, "and its properties open");
  const before = await scale();
  await change(() => card("calm.mp3").dragTo(lanes, { targetPosition: { x: 124 + 4.5 * before, y: 60 } })); let s = (await head()).elements[1];
  const at = async id => { const p = await head(), e = p.elements.find(x => x.id === id); let t = 0; for (const c of p.clips) { if (c.id === e.clip) return t + (e.at - c.start); t += Math.round((c.end - c.start) * 30) / 30; } };
  check(s.kind === "sound" && near(await at("e2"), 4.5, 0.08) && s.duck === 12, "a sound dropped on the timeline begins there", `${await at("e2")} ${JSON.stringify(s)}`);

  // ---- its edges
  const k = await scale(), from0 = await at("e1");
  await btn("Snap").click(); await pull(page.locator('[data-grip="e1-start"]'), 0.5 * k); e = (await head()).elements[0];
  check(near(e.from, 0.5) && near(await at("e1"), from0 + 0.5) && near(e.seconds, 2.5), "pulling its beginning starts it later in its file, and the rest stays where it was", JSON.stringify([e.from, e.seconds, await at("e1")]));
  await pull(page.locator('[data-grip="e1-end"]'), -0.5 * k); await pull(page.locator('[data-grip="e1-end"]'), 3 * k);
  e = (await head()).elements[0]; check(near(e.seconds, 2.5, 0.01) && near(e.from + e.seconds, 3, 0.01), "it cannot be pulled beyond its file", JSON.stringify([e.from, e.seconds]));
  await pull(page.locator('[data-layer-bar="e2"] button'), -0.6 * k); check(near(await at("e2"), 3.9, 0.08), "a sound is moved in time", String(await at("e2")));

  // ---- the same moment on the canvas, in the finished file and while playing
  await page.locator('[data-layer-bar="e1"] button').click(); await change(() => page.getByRole("slider", { name: /^Width/ }).fill("0.5"));
  await btn("Render Preview").click(); const done = async () => (await detail()).jobs.find(j => j.kind === "preview" && ["completed", "failed"].includes(j.status));
  check(await until(done, 120) && (await done()).status === "completed", "the video is rendered", (await done())?.error ?? `${(await done())?.ms} ms`);
  const file = path.join(data, "preview.mp4"); writeFileSync(file, await (await context.request.get(`${api}/jobs/${(await done()).id}/file`)).body());
  const start = await at("e1"), cut = (await head()).clips[0].end - (await head()).clips[0].start, pairs = [];
  for (const t of [start + 0.2, start + 0.8, cut + 0.1, cut + 0.8]) {
    const frame = Math.round(t * 30); await moment(frame / 30);
    const a = gray(await canvas.screenshot())(0.5, 0.45), f = execFileSync(ffmpeg, ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${frame})`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"]), b = gray(f)(0.5, 0.45);
    pairs.push([a, b]);
  }
  check(pairs.every(([a, b]) => Math.abs(a - b) <= 6) && pairs[3][1] - pairs[0][1] > 60, "canvas and finished video show the same frame of the layer, on both sides of a cut", JSON.stringify(pairs));
  await page.screenshot({ path: `${shots}/tracks.png` });
  await slider.fill(String(start - 0.6)); await btn("Play").click(); const samples = [];
  await until(() => page.locator('[data-layer-player="e1"]').count(), 40);
  await until(async () => { const s = await page.evaluate(() => { const v = document.querySelector('[data-layer-player="e1"]'), a = document.querySelector('[data-layer-player="e2"]'), m = [...document.querySelectorAll("[data-player]")].find(x => x.parentElement.style.visibility === "visible"); return v && m && { on: v.parentElement.style.visibility === "visible", v: v.currentTime, a: a && !a.paused && a.currentTime, m: m.currentTime, src: m.src, t: performance.now() }; }); if (s) samples.push(s); return samples.length > 5 && samples.some(x => x.on) && !samples.at(-1)?.on; }, 15);
  const c2 = (await head()).clips[1], c1 = (await head()).clips[0], during = samples.filter(x => x.on).map(x => { const t = x.m <= c1.end + 0.03 ? x.m - c1.start : cut + x.m - c2.start; return Math.abs(x.v - (0.5 + t - start)); }).sort((a, b) => a - b);
  check(during.length > 5 && during[Math.floor(during.length * 0.8)] < 0.15, "while playing, the layer runs with the video", `${during.length} samples, typically ${during[Math.floor(during.length / 2)]?.toFixed(3)} s apart`);
  check(samples.some(x => x.a), "and the sound is heard with it");
  if (await btn("Stop").count()) await btn("Stop").click();

  // ---- dividing and removing
  await page.locator('[data-layer-bar="e1"] button').click(); await moment(start + 1); await canvas.hover(); await change(() => page.keyboard.press("s"));
  const parts = (await head()).elements.filter(x => x.kind === "video"); check(parts.length === 2 && near(parts[0].seconds + parts[1].seconds, 2.5, 0.01) && near(parts[1].from, 1.5), "S divides the chosen layer at the playhead", JSON.stringify(parts.map(x => [x.id, x.from, x.seconds])));
  await change(() => page.keyboard.press("Delete")); check((await head()).elements.filter(x => x.kind === "video").length === 1 && (await head()).clips.length === 2, "Delete removes the layer, not the scene");
  await change(() => btn("Undo").click()); check((await head()).elements.filter(x => x.kind === "video").length === 2, "and Undo brings it back");
  await change(() => page.getByRole("button", { name: "Lock calm.mp3" }).click()); check(await page.locator('[data-grip="e2-end"]').count() === 0, "a locked sound cannot be dragged");

  // ---- the same through an AI app, and privacy
  const v0 = await version(), r = await agent("apply_timeline_operations", { project_id: id, base_version: v0, operations: [{ op: "layer_add", kind: "video", clip: "c2", at: c2.start + 0.5, picture: "count.mp4", width: 0.3, seconds: 9 }] });
  check(r.status === 422 && /past the end of "count.mp4"/.test(r.error), "an AI app is told why a layer does not fit", JSON.stringify(r).slice(0, 220));
  const other = await browser.newContext(); await login(other, "b@test.local"); const clipId = (await detail()).media.find(m => m.name === "count.mp4").id;
  check((await context.request.get(`${api}/media/${clipId}/glimpse?of=still&t=1`)).ok() && (await other.request.get(`${api}/media/${clipId}/glimpse?of=still&t=1`)).status() === 404 && (await context.request.get(`${api}/media/${clipId}/glimpse?of=still&t=x`)).status() === 404, "stills of a layer are private");
  check(asked() === askedBefore && await version() > started, "no model was asked");
  check(!readFileSync(log, "utf8").includes("BLOCKED") && errors.length === 0, "no outside requests and no page errors", errors.join("; "));
} catch (e) { failures++; console.log("FAIL ", e.stack?.slice(0, 900)); await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: `${shots}/tracks-failed.png` }).catch(() => {}); }
finally { await browser?.close(); server.kill("SIGKILL"); await mock.close(); if (!failures && !process.env.KEEP) rmSync(data, { recursive: true, force: true }); else console.log("kept", data); }
process.exit(failures ? 1 : 0);
