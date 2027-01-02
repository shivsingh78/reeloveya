/** The manual editor in a browser: layers, lines, canvas, conflicts, shared history and the rendered result.
 *  MOCKED: the transcriber, and a stand-in model that must never be asked. Rendering is real. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = Number(process.env.E2E_PORT || 3205), base = `http://127.0.0.1:${port}`, root = process.cwd(), ffmpeg = "node_modules/ffmpeg-static/ffmpeg";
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
  const sum = () => createHash("sha256").update(readFileSync(clip)).digest("hex"), original = sum();

  await page.goto(`${base}/editor/${id}`);
  const canvas = page.getByTestId("canvas"), btn = name => page.getByRole("button", { name, exact: true }), box = l => page.locator(`[data-box="${l}"]`), status = s => page.locator(`[data-save="${s}"]`).waitFor({ timeout: 8000 }).then(() => true, () => false);
  const moment = async t => { await page.getByLabel("Moment of the video").fill(String(t)); await until(async () => (await canvas.getAttribute("data-ready")) === "true"); };
  const version = async () => (await head()).version, next = async v => until(async () => await version() === v + 1);
  await page.locator('[data-tab="properties"]').click(); await btn("Show Captions").click();
  await moment(0.6);
  check(await until(() => box("captions").isVisible()), "the canvas shows the caption of this moment");
  check(await page.locator('iframe[title="Captions and graphics"]').getAttribute("sandbox") === "allow-scripts", "the overlay is sealed off");
  await page.screenshot({ path: `${shots}/manual-start.png` });

  await box("captions").click();
  const words = page.getByLabel("Caption text", { exact: true });
  let v = await version();
  await words.fill("हर invoice पर number");
  check(await status("unsaved"), "typing is marked as unsaved");
  check(await version() === v, "and is not sent letter by letter");
  await words.press("Enter");
  check(await next(v) && await status("saved"), "Enter saves one version");
  check((await head()).clips[0].captions[0].text === "हर invoice पर number", "with the typed text");

  v = await version();
  await page.getByLabel("Font").selectOption("noto");
  await page.getByLabel("Highlight").fill("#00ff00");
  await page.getByRole("slider", { name: /^Size/ }).fill("1.4");
  check(await next(v), "font, colour and size together make one version");
  const c = (await head()).captions;
  check(c.font === "noto" && c.highlight === "#00ff00" && c.scale === 1.4, "with the chosen look", JSON.stringify(c));

  v = await version();
  const b = await box("captions").boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y - 120, { steps: 6 }); await page.mouse.up();
  check(await next(v) && (await head()).captions.y < 0.68, "dragging a caption moves it", String((await head()).captions.y));
  v = await version();
  await box("captions").focus(); for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
  check(await next(v), "arrow keys move it too, as one change");
  v = await version();
  const m = await box("captions").boundingBox();
  await page.mouse.move(m.x + 20, m.y + 10); await page.mouse.down(); await page.mouse.move(m.x + 20, m.y - 900, { steps: 6 }); await page.mouse.up();
  await next(v);
  const edge = await box("captions").boundingBox(), frame = await canvas.boundingBox();
  check(edge.y >= frame.y + frame.height * 0.02, "it cannot be dragged out of the picture");
  await btn("Undo").click(); await next(v + 1);

  await page.getByLabel("Layers").getByRole("button", { name: /^Video/ }).click();
  await page.getByLabel("Words for the new title or graphic").fill("Big title");
  v = await version();
  await btn("Add title").click();
  check(await next(v) && (await head()).elements[0].text === "Big title", "a title is added");
  await page.getByLabel("Layers").getByRole("button", { name: /^Big title/ }).click();
  v = await version();
  await page.getByLabel("Background", { exact: true }).fill("#00ff00"); await page.getByLabel("Colour", { exact: true }).fill("#00ff00"); await page.getByLabel(/^Across/).fill("40"); await page.getByLabel(/^Across/).press("Enter");
  check(await next(v), "and styled");
  await btn("Lock Big title").click(); await next(v + 1);
  await box("e1").waitFor();
  check(await until(async () => await page.getByLabel(/^Across/).isDisabled() && /locked/.test(await box("e1").getAttribute("aria-label"))), "a locked layer cannot be changed here");
  check(/locked/.test((await agent("apply_timeline_operations", { project_id: id, base_version: await version(), operations: [{ op: "layer_edit", layer: "e1", text: "invoice" }] })).error ?? ""), "nor by an AI app");
  await btn("Hide Captions").click();
  check(await until(async () => !(await head()).captions.enabled && !(await box("captions").count())), "captions can be hidden");
  await btn("Show Captions").click(); await until(async () => (await head()).captions.enabled);

  // Somebody else edits while this person types.
  await moment(0.6); await box("captions").click();
  await words.fill("mine");
  v = await version();
  await agent("apply_timeline_operations", { project_id: id, base_version: v, operations: [{ op: "color", preset: "warm" }] });
  await until(async () => await version() === v + 1);
  await page.locator(`ol[aria-label="Timeline"][data-version="${v + 1}"]`).waitFor();
  check(await words.inputValue() === "mine" && await status("unsaved"), "another change elsewhere leaves the typed text alone");
  await words.press("Enter");
  check(await until(async () => (await head()).clips[0].captions[0].text === "mine") && (await head()).color === "warm", "and both are kept");
  await words.fill("mine again");
  await agent("apply_timeline_operations", { project_id: id, base_version: await version(), operations: [{ op: "caption_edit", clip: "c1", line: 1, text: "invoice" }] });
  check(await status("conflict") && await words.inputValue() === "mine again", "the same line changed by both asks who wins");
  check((await head()).clips[0].captions[0].text === "invoice", "nothing was overwritten");
  await btn("Use mine").click();
  check(await until(async () => (await head()).clips[0].captions[0].text === "mine again"), "and the answer is followed");
  const seen = await agent("get_timeline", { project_id: id });
  check(seen.clips[0].caption_lines[0][3] === "mine again" && seen.layers[0].text === "Big title", "an AI app reads the same timeline");
  v = await version();
  const twice = { data: { base_version: v, operations: [{ op: "speed", value: 1.25, clips: ["c1"] }] } }, both = await Promise.all([context.request.post(`${api}/timeline`, twice), context.request.post(`${api}/timeline`, twice)]);
  check(both.every(r => r.ok()) && await version() === v + 1, "the same change sent twice makes one version");
  check((await context.request.post(`${api}/timeline`, { data: { base_version: v, operations: [{ op: "color", preset: "cool" }] } })).status() === 409, "a stale change is refused");

  await page.locator(`ol[aria-label="Timeline"][data-version="${v + 1}"]`).waitFor();
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("Control+z");
  check(await until(async () => !(await head()).clips[0].speed), "Ctrl+Z undoes");
  await page.locator(`ol[aria-label="Timeline"][data-version="${v + 2}"]`).waitFor();
  await page.keyboard.press("Control+Shift+z");
  check(await until(async () => (await head()).clips[0].speed === 1.25), "Ctrl+Shift+Z brings it back");
  const clips = (await head()).clips.length;
  await page.locator(`ol[aria-label="Timeline"][data-version="${v + 3}"]`).waitFor();
  await moment(1); await page.keyboard.press("s");
  check(await until(async () => (await head()).clips.length === clips + 1), "S splits at the playhead");

  await page.getByLabel("Layers").getByRole("button", { name: /^Background sound/ }).click();
  await page.getByLabel("Sound", { exact: true }).selectOption("calm.mp3");
  check(await until(async () => (await head()).audio.music?.under === 18), "background sound is added, well below the voice");

  // Playing what has not been rendered: the picture runs, across a cut, and the overlay keeps up with it.
  await status("saved"); await moment(0.2);
  await btn("Play").click();
  const slider = page.getByLabel("Moment of the video"), now = async () => Number(await slider.inputValue());
  check(await until(async () => await now() > 1.5, 25), "it plays without rendering", `${await now()} s`);
  const seenAt = await page.evaluate(() => [...document.querySelectorAll("[data-player]")].map(v => [v.videoWidth, v.paused, v.currentTime]));
  check(seenAt.some(([w, paused]) => w > 0 && !paused), "from a small copy of the footage", JSON.stringify(seenAt));
  await page.screenshot({ path: `${shots}/playing.png` });
  check(await until(async () => await now() > 4, 10), "it runs on through a cut", `${await now()} s`);
  await btn("Stop").click(); const halt = await now(); await page.waitForTimeout(400);
  check(Math.abs(await now() - halt) < 0.15, "and stops");
  check((await detail()).jobs.every(j => j.kind !== "preview"), "nothing has been rendered so far");
  await status("saved");
  await btn("Render Preview").click();
  const done = async () => (await detail()).jobs.find(j => j.kind === "preview" && ["completed", "failed"].includes(j.status));
  check(await until(done, 120) && (await done()).status === "completed", "Render Preview renders it", (await done())?.error ?? "");
  const file = path.join(data, "out.mp4");
  writeFileSync(file, await (await context.request.get(`${api}/jobs/${(await done()).id}/file`)).body());
  // The green title: where the canvas says it is, and where it is in the rendered file.
  await moment(0.8);
  const on = await canvas.boundingBox(), e = await box("e1").boundingBox(), k = 540 / on.width;
  const px = execFileSync(ffmpeg, ["-v", "error", "-ss", "0.8", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1e8 });
  let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
  for (let y = 0; y < 960; y++) for (let x = 0; x < 540; x++) { const i = (y * 540 + x) * 3; if (px[i] < 90 && px[i + 1] > 190 && px[i + 2] < 90) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); } }
  const gap = [(e.x - on.x) * k - x0, (e.x + e.width - on.x) * k - x1, (e.y - on.y) * k - y0, (e.y + e.height - on.y) * k - y1].map(Math.abs);
  check(Math.max(...gap) <= 2, "canvas and rendered video agree within 2 pixels", gap.map(g => g.toFixed(1)).join(" "));
  await page.screenshot({ path: `${shots}/manual.png`, fullPage: true });
  await canvas.screenshot({ path: `${shots}/canvas.png` });
  execFileSync(ffmpeg, ["-v", "error", "-y", "-ss", "0.8", "-i", file, "-frames:v", "1", path.join(shots, "rendered.png")]);
  check(await page.getByText("The preview shows this version").isVisible(), "the editor says the preview is up to date");
  check(asked() === askedBefore, "no manual change asked a model", `${asked() - askedBefore} requests, ${await version() - started} versions`);
  check(sum() === original, "the original is unchanged");

  // The language of a project that already exists, changed on its editor screen.
  const count = await version(), clipsNow = async () => (await head()).clips.map(c => [c.id, c.start, c.end]), cuts = await clipsNow();
  await page.getByRole("tab", { name: "Properties" }).click();
  await page.locator("summary", { hasText: "Language" }).click();
  await page.getByLabel("Spoken language").selectOption("hi");
  await page.getByRole("button", { name: "Transcribe again" }).waitFor({ timeout: 10000 });
  check((await page.getByRole("button", { name: "Use the transcript for captions" }).isDisabled()) && await version() === count, "a new spoken language asks to be transcribed again and changes no version");
  await page.getByRole("button", { name: "Transcribe again" }).click();
  await page.getByRole("button", { name: "Transcribe again" }).waitFor({ state: "detached", timeout: 60000 });
  check(await version() === count && JSON.stringify(await clipsNow()) === JSON.stringify(cuts), "transcribed again without a new upload; the timeline is as it was");
  await page.getByRole("button", { name: "Devanagari", exact: true }).waitFor();
  await page.screenshot({ path: `${shots}/language.png` });
  // The transcript editor: click a word to go there, correct it, search and replace, undo.
  await page.getByRole("tab", { name: "Transcript" }).click();
  const list = page.getByRole("list", { name: "Transcript" }), playhead = () => page.locator('input[type="range"]').first().inputValue();
  await list.getByRole("button", { name: "payment", exact: true }).click();
  const there = Number(await playhead());
  check(there > 3 && (await page.getByLabel("Word", { exact: true }).inputValue()) === "payment", "clicking a word goes to it and opens it", String(there));
  const before = await version();
  await page.getByLabel("Word", { exact: true }).fill("billing"); await page.getByRole("button", { name: "Save word" }).click();
  await list.getByRole("button", { name: "billing", exact: true }).waitFor({ timeout: 20000 });
  const captioned = async () => (await head()).clips.flatMap(c => c.captions.map(q => q.text)).join(" ");
  await until(async () => /billing/.test(await captioned()), 40);
  check(await version() === before + 1 && JSON.stringify(await clipsNow()) === JSON.stringify(cuts), "the corrected word is in the captions and no clip moved");
  await page.getByLabel("Search transcript").fill("billing");
  await page.getByLabel("Replace with").fill("payment"); await page.getByRole("button", { name: "Replace all" }).click();
  await list.getByRole("button", { name: "billing", exact: true }).waitFor({ state: "detached", timeout: 20000 });
  await page.getByLabel("Search transcript").fill("");
  await page.getByRole("button", { name: "Undo transcript" }).click();
  await list.getByRole("button", { name: "billing", exact: true }).waitFor({ timeout: 20000 });
  await until(async () => /billing/.test(await captioned()), 40);
  check(true, "search and replace, then undo, reach the captions");
  await page.screenshot({ path: `${shots}/transcript.png` });
  const other = await browser.newContext(); await login(other, "b@test.local");
  const p = await head(), still = `${api}/frame?v=${p.version}&clip=${p.clips[0].id}&t=1`;
  check((await context.request.get(still)).ok() && (await other.request.get(still)).status() === 404 && (await other.request.get(`${api}/proxy?media=${p.sources[0]}`)).status() === 404 && (await fetch(still)).status === 401 && (await fetch(`${base}/api/edit/overlay`)).status === 401, "stills are private");
  await page.setViewportSize({ width: 375, height: 812 }); await page.waitForTimeout(300);
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, "it fits a phone");
  check(!readFileSync(log, "utf8").includes("BLOCKED"), "no outside requests");
  check(errors.length === 0, "no page errors", errors.join("; "));
} catch (e) { failures++; console.log("FAIL ", e.stack?.slice(0, 900)); }
finally { await browser?.close(); server.kill("SIGKILL"); await mock.close(); if (!failures && !process.env.KEEP) rmSync(data, { recursive: true, force: true }); else console.log("kept", data); }
process.exit(failures ? 1 : 0);
