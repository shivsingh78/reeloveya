/** The workspace in a browser: tracks dragged with the mouse, library, effects, formats and panels, and the rendered result.
 *  MOCKED: the transcriber, and a stand-in model that must never be asked. Rendering is real. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = Number(process.env.E2E_PORT || 3209), base = `http://127.0.0.1:${port}`, root = process.cwd(), ffmpeg = "node_modules/ffmpeg-static/ffmpeg";
const data = mkdtempSync(path.join(root, ".e2e-data-")), videos = path.join(data, "videos"), shots = process.env.SHOTS || path.join(data, "shots");
for (const d of [videos, shots]) mkdirSync(d, { recursive: true });
const clip = path.join(videos, "talk.mp4"), picture = path.join(videos, "pot.png"), music = path.join(videos, "calm.mp3");
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "gradients=s=1280x720:r=30:d=10:c0=0x335577:c1=0x886644:speed=0.01", "-f", "lavfi", "-i", "sine=frequency=330:duration=10,volume=enable='between(t,3.4,5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=0xff00ff:s=400x200", "-frames:v", "1", picture]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=4", "-ac", "2", music]);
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
  const canvas = page.getByTestId("canvas"), btn = (name, where = page) => where.getByRole("button", { name, exact: true }), tab = t => page.locator(`[data-tab="${t}"]`).click(), grip = g => page.locator(`[data-grip="${g}"]`), lanes = page.getByRole("group", { name: "Timeline lanes" });
  const version = async () => (await head()).version, shown = v => page.locator(`ol[aria-label="Timeline"][data-version="${v}"]`).waitFor();
  const scale = async () => Number(await lanes.getAttribute("data-scale")), slider = page.getByLabel("Moment of the video"), now = async () => Number(await slider.inputValue());
  const moment = async t => { await slider.fill(String(t)); await until(async () => (await canvas.getAttribute("data-ready")) === "true"); };
  /** Drags something sideways by pixels and waits for the one version it makes. */
  const drag = async (what, dx, { dy = 0, keep = false, settle = true } = {}) => {
    const v = await version(), b = await what.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 });
    if (keep) return v;
    await page.mouse.up();
    if (settle) { if (!await until(async () => await version() === v + 1, 8)) throw new Error(`no version after dragging: ${await page.getByRole("alert").allInnerTexts()}`); await shown(v + 1); }
    return v;
  };
  const near = (a, b, by = 0.03) => Math.abs(a - b) <= by;
  await canvas.waitFor(); await until(async () => (await canvas.getAttribute("data-ready")) === "true");

  // ---- one window
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1);
  check(fits, "the whole editor fits one window, without scrolling the page");
  const painted = () => page.evaluate(() => ["strip", "wave"].map(k => [...document.querySelectorAll(`canvas[data-art="${k}"]`)].filter(c => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; }).length));
  check(await until(async () => (await painted()).every(n => n >= 2), 20), "clips show stills and the sound of the footage", JSON.stringify(await painted()));
  await page.screenshot({ path: `${shots}/studio.png` });

  // ---- trimming, with the mouse
  const first = (await head()).clips[0], spoken = (await detail()).analyses[0].transcript.segments.flatMap(s => s.words.flatMap(w => [w.start, w.end]));
  let s = await scale();
  await drag(grip("c1-end"), (2.13 - first.end) * s);
  let c1 = (await head()).clips[0];
  check(c1.end < first.end - 0.5 && spoken.some(t => near(t, c1.end, 0.002)), "pulling the end of a clip shortens it and settles on a word", `${first.end} to ${c1.end}`);
  check(c1.start === first.start && (await head()).clips.length === 2, "and changes nothing else");
  const stageTop = (await canvas.boundingBox()).y;
  await drag(grip("c1-end"), 0.8 * await scale());
  check((await head()).clips[0].end > c1.end + 0.4, "pulling it out brings footage back");
  await btn("Snap").click(); c1 = (await head()).clips[0];
  await drag(grip("c1-start"), 0.47 * await scale());
  check(near((await head()).clips[0].start, c1.start + 0.47, 0.05), "without snapping it stays where it was let go", String((await head()).clips[0].start));
  await btn("Snap").click();
  let v = await drag(grip("c1-end"), -60, { keep: true });
  await page.keyboard.press("Escape"); await page.mouse.up(); await page.waitForTimeout(400);
  check(await version() === v, "Escape gives up a drag");

  check(near((await canvas.boundingBox()).y, stageTop, 1), "the workspace stays put while somebody edits");

  // ---- order
  const order = async () => (await head()).clips.map(c => c.id).join();
  const was = await order(), bar = id => page.locator(`ol[aria-label="Timeline"] button[aria-pressed]`).nth(id);
  await drag(bar(0), (await bar(1).boundingBox()).width + (await bar(0).boundingBox()).width * 0.6);
  check(await order() === was.split(",").reverse().join(), "a clip dragged past another takes its place", await order());
  await btn("Undo").click(); await until(async () => await order() === was);

  // ---- time scale and playhead
  const fit = await scale(), box = await lanes.boundingBox();
  await page.mouse.move(box.x + 500, box.y + 40); await page.keyboard.down("Control"); await page.mouse.wheel(0, -400); await page.keyboard.up("Control");
  check(await until(async () => await scale() > fit * 1.5, 3), "the timeline zooms at the pointer", `${fit} to ${await scale()} px/s`);
  await btn("Fit").click(); check(await until(async () => near(await scale(), fit, 0.5), 3), "and fits again");
  const ruler = await page.getByTestId("ruler").boundingBox();
  await page.mouse.move(ruler.x + fit * 1, ruler.y + 8); await page.mouse.down(); await page.mouse.move(ruler.x + fit * 2, ruler.y + 8, { steps: 5 }); await page.mouse.up();
  check(near(await now(), 2, 0.05), "dragging on the ruler moves through the video", String(await now()));
  await btn("One frame on").click(); check(near(await now() * 30, Math.round(await now() * 30), 0.01), "frame by frame");

  await btn("Show the captions track").click(); await until(async () => (await head()).captions.enabled); await shown(await version());
  // ---- captions, zoom keyframes, pictures and titles on their tracks
  const line = (await head()).clips[0].captions[0];
  await drag(grip("c1-line1-end"), -0.5 * fit);
  check((await head()).clips[0].captions[0].end < line.end - 0.2, "a caption is shortened on its track", `${line.end} to ${(await head()).clips[0].captions[0].end}`);
  await tab("effects"); await moment(1); v = await version(); await page.getByRole("button", { name: /^Punch in/ }).click();
  await until(async () => await version() === v + 1); await shown(v + 1);
  let keys = (await head()).clips[0].keyframes;
  check(keys?.length === 2 && keys[1].scale === 1.25 && near(keys[1].at - keys[0].at, 0.35, 0.01), "an effect is put at the playhead", JSON.stringify(keys));
  await drag(page.locator('[data-key="c1-2"]'), 0.6 * await scale());
  check((await head()).clips[0].keyframes[1].at > keys[1].at + 0.3, "and its keyframe moves in time");
  await tab("media"); await page.getByLabel("Search the library").fill("pot");
  check(await page.locator("[data-media]").count() === 1, "the library is searched");
  await page.getByLabel("Search the library").fill(""); await page.getByRole("group", { name: "Kind of file" }).getByRole("button", { name: /^Sound/ }).click();
  check(await page.locator('[data-media="calm.mp3"]').isVisible() && await page.locator("[data-media]").count() === 1, "and filtered");
  await page.getByRole("group", { name: "Kind of file" }).getByRole("button", { name: /^All/ }).click();
  v = await version(); await page.locator('[data-media="pot.png"]').dragTo(canvas, { targetPosition: { x: 80, y: 120 } });
  await until(async () => await version() === v + 1); const e = (await head()).elements?.[0], on = await canvas.boundingBox();
  check(e?.kind === "image" && near(e.x, 80 / on.width, 0.02) && near(e.y, 120 / on.height, 0.02), "a picture dropped on the video lands there", JSON.stringify(e));
  await shown(v + 1);
  await drag(grip("e1-end"), 1 * fit); check((await head()).elements[0].seconds > 3.5, "it is made to stay longer on its track");
  const at0 = (await head()).elements[0]; await drag(page.locator('[data-layer-bar="e1"]'), 0.6 * fit);
  const at1 = (await head()).elements[0]; check(at1.at !== at0.at || at1.clip !== at0.clip, "and moved in time", `${at0.clip} ${at0.at} to ${at1.clip} ${at1.at}`);
  await page.locator('[data-layer-bar="e1"] button').click(); await until(() => page.locator('[data-rotate="e1"]').isVisible());
  check(await page.locator('[data-tab="properties"]').getAttribute("aria-selected") === "true", "choosing something opens its properties");
  const knob = await page.locator('[data-rotate="e1"]').boundingBox(), frame = await page.locator('[data-box="e1"]').boundingBox(), cx = frame.x + frame.width / 2, cy = frame.y + frame.height / 2;
  v = await version(); await page.mouse.move(knob.x + 8, knob.y + 8); await page.mouse.down(); const r = Math.hypot(knob.x + 8 - cx, knob.y + 8 - cy), a0 = Math.atan2(knob.y + 8 - cy, knob.x + 8 - cx);
  for (let i = 1; i <= 6; i++) await page.mouse.move(cx + r * Math.cos(a0 + (i * Math.PI) / 24), cy + r * Math.sin(a0 + (i * Math.PI) / 24));
  await page.mouse.up(); await until(async () => await version() === v + 1);
  check((await head()).elements[0].rotation === 45, "it is turned by hand and settles on 45 degrees", String((await head()).elements[0].rotation));

  // ---- locks, sound, safe area
  await btn("Lock the video track").click(); await until(async () => (await head()).locks?.includes("video"));
  check(await until(async () => !(await grip("c1-end").count())) && await page.getByLabel("Format").isDisabled(), "a locked track cannot be dragged");
  await btn("Unlock the video track").click(); await until(async () => !(await head()).locks?.includes("video"));
  await btn("Mute the voice track").click(); check(await until(async () => (await head()).audio.volume === 0), "the voice is muted");
  await btn("Unmute the voice track").click(); check(await until(async () => ((await head()).audio.volume ?? 1) === 1), "and heard again");
  await btn("Safe area").click(); check(await page.getByTestId("guides").isVisible(), "the safe area can be shown");
  await page.screenshot({ path: `${shots}/studio-edit.png` });

  // ---- import
  await tab("media"); check(await btn("Choose files").isDisabled(), "nothing is imported before the rights are confirmed");
  await page.getByLabel("I have the right to use").check(); const second = path.join(videos, "leaf.png"); execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=0x00aa00:s=300x300", "-frames:v", "1", second]);
  await page.getByTestId("import").setInputFiles(second);
  check(await until(() => page.locator('[data-media="leaf.png"]').isVisible()), "a file is imported in the editor");

  // ---- another shape, really rendered
  v = await version(); await page.getByLabel("Format").selectOption("16:9"); await until(async () => await version() === v + 1); await shown(v + 1);
  const wide = await canvas.boundingBox(); check(near(wide.width / wide.height, 16 / 9, 0.02) && (await head()).aspect === "16:9", "the format changes for the whole video");
  await btn("Render Preview").click();
  const done = async () => (await detail()).jobs.find(j => j.kind === "preview" && !j.sharp && ["completed", "failed"].includes(j.status));
  check(await until(done, 120) && (await done()).info?.width === 960 && (await done()).info?.height === 540, "and is rendered in it", JSON.stringify((await done())?.error ?? [(await done())?.info?.width, (await done())?.info?.height]));
  await page.waitForTimeout(300); await page.screenshot({ path: `${shots}/studio-wide.png` });
  await btn("Review and approve").click(); check(await until(() => page.locator('video[aria-label="Edited preview"]').isVisible()), "one button leads to the preview and the approval");
  await page.getByLabel("Preview quality").selectOption("sharp"); await btn("Render Preview").click(); const big = async () => (await detail()).jobs.find(j => j.kind === "preview" && j.sharp && ["completed", "failed"].includes(j.status));
  check(await until(big, 120) && (await big()).info?.width === 1920, "a preview can be had in full size", (await big())?.error ?? `${(await big())?.ms} ms, quick one ${(await done()).ms} ms`);
  await page.screenshot({ path: `${shots}/studio-review.png` });

  // ---- panels
  const width = async () => (await page.getByRole("complementary", { name: "Library" }).boundingBox()).width, w0 = await width();
  const sash = await page.locator('[data-resize="left"]').boundingBox(); await page.mouse.move(sash.x + 2, sash.y + 200); await page.mouse.down(); await page.mouse.move(sash.x + 92, sash.y + 200, { steps: 5 }); await page.mouse.up();
  check(near(await width(), w0 + 90, 3), "panels are resized", `${w0} to ${await width()}`);
  await page.reload(); await canvas.waitFor(); check(await until(async () => near(await width(), w0 + 90, 3), 5), "and stay that way");

  // ---- several projects, and a change that was still waiting
  const more = await (await context.request.post(`${base}/api/edit/projects`, { data: { name: "Second one", aspect: "9:16" } })).json();
  await page.goto(`${base}/editor/${more.id}`); await page.getByRole("heading", { name: "Second one" }).waitFor(); await page.goto(`${base}/editor/${id}`); await canvas.waitFor();
  const openOnes = page.getByRole("navigation", { name: "Open projects" }); check(await openOnes.getByRole("link").count() === 3, "open projects are one click apart");
  await until(async () => (await canvas.getAttribute("data-ready")) === "true"); await page.locator('[data-layer-bar="e1"] button').click(); const x0 = (await head()).elements[0].x; await page.locator('[data-box="e1"]').focus(); await page.keyboard.press("ArrowRight"); await openOnes.getByRole("link", { name: "Second one" }).click();
  await page.getByRole("heading", { name: "Second one" }).waitFor(); check(await until(async () => (await head()).elements[0].x > x0), "leaving for another project loses no change");
  await page.goto(`${base}/editor/${id}`); await canvas.waitFor();

  // ---- who may see what, and no model
  const other = await browser.newContext(); await login(other, "b@test.local");
  const files = (await detail()).media, file = n => files.find(m => m.name === n).id, glimpse = (n, of) => `${api}/media/${file(n)}/glimpse?of=${of}`;
  check((await context.request.get(glimpse("talk.mp4", "wave"))).ok() && (await other.request.get(glimpse("talk.mp4", "wave"))).status() === 404 && (await fetch(glimpse("talk.mp4", "strip"))).status === 401 && (await context.request.get(glimpse("calm.mp3", "strip"))).status() === 404, "stills and sound drawings are private");
  check(asked() === askedBefore, "no model was asked", `${await version() - started} versions`);
  for (const [w, h] of [[1280, 720], [1366, 768]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(250); const c = await canvas.boundingBox(); check(c.height > 150 && await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth), `it works at ${w}x${h}`, `picture ${Math.round(c.width)}x${Math.round(c.height)}`); await page.screenshot({ path: `${shots}/studio-${w}.png` }); }
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(250);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing runs off a phone screen");
  check(!readFileSync(log, "utf8").includes("BLOCKED") && errors.length === 0, "no outside requests and no page errors", errors.join("; "));
} catch (e) { failures++; console.log("FAIL ", e.stack?.slice(0, 900)); await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: `${shots}/studio-failed.png` }).catch(() => {}); }
finally { await browser?.close(); server.kill("SIGKILL"); await mock.close(); if (!failures && !process.env.KEEP) rmSync(data, { recursive: true, force: true }); else console.log("kept", data); }
process.exit(failures ? 1 : 0);
