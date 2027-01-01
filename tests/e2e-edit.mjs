/** Browser workflow for the AI Video Editor on generated footage. MOCKED: the model and the transcriber. Rendering is real. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = 3203, base = `http://127.0.0.1:${port}`, root = process.cwd();
const data = mkdtempSync(path.join(root, ".e2e-data-"));
const shots = process.env.SHOTS || path.join(data, "shots");
mkdirSync(shots, { recursive: true });
const ff = args => execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", ...args]);
const clip = path.join(data, "talk.mp4"), big = path.join(data, "big.mov");
const source = (size, seconds) => ["-f", "lavfi", "-i", `testsrc2=s=${size}:r=30:d=${seconds}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds},volume=enable='between(t,2,4)':volume=0`, "-pix_fmt", "yuv420p", "-shortest"];
ff([...source("640x360", 6), "-c:v", "libx264", "-c:a", "aac", clip]);
// Over 12 MB: larger than the body a Next.js middleware would pass through.
ff([...source("1280x720", 6), "-vf", "noise=alls=60:allf=t", "-c:v", "mpeg4", "-q:v", "2", "-c:a", "aac", big]);
const fake = path.join(data, "fake-python");
writeFileSync(fake, `#!/bin/sh\necho '${JSON.stringify([{ start: 0.2, end: 1.8, text: "Number each invoice.", words: [{ word: "Number", start: 0.2, end: 0.7 }, { word: "each", start: 0.8, end: 1.1 }, { word: "invoice.", start: 1.2, end: 1.8 }] }])}'\n`);
chmodSync(fake, 0o755);
const mock = await startMockOllama();
const env = {
  ...process.env, REELOVEYA_DATA_DIR: data, DATABASE_URL: process.env.E2E_DATABASE_URL || "", APP_MODE: "demo", APP_URL: base, AUTH_SECRET: randomBytes(24).toString("hex"),
  MONTHLY_API_BUDGET_USD: "0", AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock.url, OLLAMA_MODEL: "qwen3:4b-instruct", TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in",
  APIFY_ENABLED: "false", OPENAI_ENABLED: "false", OPENAI_API_KEY: "", SARVAM_ENABLED: "false", PEXELS_ENABLED: "false",
  NODE_OPTIONS: `--import ${path.join(root, "tests/block-external.mjs")}`,
};
const password = "editor-test-1";
for (const [who, role] of [["a@test.local", "editor"], ["b@test.local", "approver"]])
  execFileSync("node_modules/.bin/tsx", ["scripts/user.ts", who, role], { env: { ...env, USER_PASSWORD: password, NODE_OPTIONS: "" } });
const log = path.join(data, "server.log");
let server, browser, failures = 0;
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };
const hash = f => createHash("sha256").update(readFileSync(f)).digest("hex");
try {
  const fd = openSync(log, "a");
  server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env, stdio: ["ignore", fd, fd] });
  for (let i = 0; ; i++) { try { await fetch(base + "/login"); break; } catch { if (i > 60) throw new Error("server did not start"); await new Promise(r => setTimeout(r, 500)); } }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const signIn = async email => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const r = await context.request.post(base + "/api/auth/login", { data: { email, password } });
    if (!r.ok()) throw new Error("sign-in failed " + r.status());
    return context;
  };
  const context = await signIn("a@test.local");
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const btn = name => page.getByRole("button", { name, exact: true });
  const until = async (fn, seconds = 60) => { const end = Date.now() + seconds * 1000; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await page.waitForTimeout(300); } return false; };

  await page.goto(base + "/editor");
  await page.getByLabel("Project name").fill("Invoice tips");
  await btn("Create project").click();
  await page.waitForURL(/\/editor\/\w+/);
  const id = page.url().split("/").pop(), api = `${base}/api/edit/projects/${id}`;
  const detail = async () => (await context.request.get(api)).json();
  const files = page.getByLabel(/MP4, MOV or WebM/);
  check(await files.isDisabled(), "upload waits for the rights confirmation");
  await page.getByLabel("I have the right to use").check();
  await files.setInputFiles([clip, big]);
  check(await until(async () => (await detail()).media.length === 2), "two files uploaded");
  const media = (await detail()).media;
  const large = media.find(m => m.name === "big.mov");
  check(statSync(big).size > 12e6 && large?.sizeBytes === statSync(big).size, "a large upload arrives complete", `(${(statSync(big).size / 1e6).toFixed(1)} MB)`);
  await page.getByText("Reference style", { exact: false }).first().click();
  await page.getByLabel("Describe the editing style").fill("Crossfades between clips, captions at the bottom");
  await page.getByLabel("Describe the editing style").press("Enter");
  await until(async () => (await detail()).references.length === 1);
  await until(() => page.getByLabel("Reference link").isEnabled());
  await page.waitForTimeout(500);
  await page.getByLabel("Reference link").fill("https://www.instagram.com/reel/AbC123/");
  await page.getByLabel("Reference link").press("Enter");
  check(await until(() => page.getByText("not downloaded").isVisible()), "a link is stored and marked unavailable");

  await page.getByLabel("About the business").fill("Invoicing tips for small firms");
  await btn("Edit my video").click();
  const preview = page.locator('video[aria-label="Edited preview"]');
  const tab = id => page.locator(`[data-tab="${id}"]`).click(), view = id => page.locator(`[data-view="${id}"]`).click();
  await page.locator('ol[aria-label="Timeline"]').waitFor({ timeout: 150000 }); await view("preview");
  check(await until(() => preview.isVisible(), 300), "one click gives an analysed, planned, rendered preview", (await detail()).jobs[0]?.error || "");
  check((await detail()).plans[0].planner.source === "ollama" && (await detail()).analyses.length === 2, "footage analysed and planned with the (mock) model");
  const flow = async () => (await context.request.get(`${api}/workflow`)).json();
  check(await until(async () => (await flow()).status === "awaiting_approval"), "waits for a person");

  const play = v => v.evaluate(async el => {
    el.muted = true;
    await el.play(); await new Promise(r => setTimeout(r, 700)); el.pause();
    const played = el.currentTime;
    el.currentTime = el.duration * 0.6;
    await new Promise(r => el.addEventListener("seeked", r, { once: true }));
    await el.requestFullscreen(); const full = !!document.fullscreenElement; await document.exitFullscreen();
    return { played, seeked: el.currentTime, duration: el.duration, width: el.videoWidth, height: el.videoHeight, controls: el.controls, full };
  });
  const p = await play(preview);
  check(p.played > 0.2 && p.width === 540 && p.height === 960, "preview plays", JSON.stringify(p));
  check(Math.abs(p.seeked - p.duration * 0.6) < 0.2 && p.full && p.controls, "preview seeks and goes fullscreen");
  await page.screenshot({ path: `${shots}/editor.png`, fullPage: true });

  await page.getByText("All scenes at a glance").click();
  const sheet = page.getByAltText(/^Stills of scenes 1/);
  check(await until(() => sheet.evaluate(i => i.complete && i.naturalWidth > 200)), "every scene is shown at a glance");
  await btn("Ask an AI to look").click();
  check(await until(() => page.getByText("Nothing is sent out. It needs a model that can see pictures", { exact: false }).isVisible()) && !mock.requests.some(r => r.messages?.[1].images), "what would be looked at, and where, is said first");
  await btn("Look").click();
  check(await until(() => page.getByText("The caption touches the chin.", { exact: false }).isVisible()) && mock.requests.at(-1).messages[1].images.length === 1, "the model's opinion is shown");

  const feedback = page.getByLabel("Feedback on this version");
  const versionReady = async n => until(async () => (await flow()).status === "awaiting_approval" && (await detail()).plans[0].version === n && (await detail()).jobs.some(j => j.kind === "preview" && j.planVersion === n && j.status === "completed"), 240);
  await feedback.fill("make captions bigger and warmer");
  await btn("Apply changes").click();
  check(await versionReady(2), "first revision rendered");
  await view("edit"); await page.getByRole("button", { name: /^Clip 1 / }).click(); await tab("properties");
  const zoom = page.getByLabel("Zoom", { exact: true });
  await zoom.selectOption(await zoom.inputValue() === "none" ? "punch" : "none");
  check(await until(async () => (await detail()).plans[0].version === 3), "a timeline change makes a third version");
  check((await detail()).jobs.every(j => j.planVersion !== 3), "nothing renders until it is asked for");
  await btn("Render Preview").click();
  check(await versionReady(3), "Render Preview renders the changed version");
  await view("preview"); await page.getByLabel("Compare with").selectOption("1");
  check(await until(() => page.locator('video[aria-label="Compared preview"]').isVisible()), "two versions side by side");
  await page.screenshot({ path: `${shots}/compare.png` });
  await page.getByLabel("Compare with").selectOption("");
  check((await context.request.post(`${api}/workflow`, { data: { action: "changes", feedback: "no zoom", version: 1 } })).status() === 409, "a stale version is refused");
  check((await context.request.post(`${api}/workflow`, { data: { action: "approve", version: 1 } })).status() === 409, "an older version cannot be approved by mistake");
  await view("transcript"); const words = page.getByLabel(/^Words at /).first();
  await words.fill("Number every invoice.");
  await btn("Save corrections").click();
  check(await versionReady(4) && (await detail()).plans[0].clips.some(c => c.captions.some(q => q.text === "Number every invoice.")), "a corrected transcript line makes a new rough cut");
  await page.screenshot({ path: `${shots}/rough.png`, fullPage: true });
  await btn("Review and approve").click(); await btn("Approve rough cut and build the edit").click();
  check(await versionReady(5) && (await detail()).plans[0].stage === "edit", "approving the rough cut composes the edit");
  await tab("scenes");
  check(await until(() => page.getByRole("heading", { name: /^Storyboard/ }).isVisible()), "the storyboard is shown");
  await page.getByLabel("Library", { exact: true }).getByRole("button", { name: /^Scene 1 / }).click();
  await page.getByLabel("Change scene 1").fill("add a visual");
  await btn("Apply").click();
  check(await versionReady(6), "one scene is changed from its storyboard card");
  check((await detail()).jobs.find(j => j.kind === "preview" && j.planVersion === 6).info.reusedClips > 0, "unchanged scenes are reused");
  await btn("Before and after: show the rough cut beside it").click();
  check(await until(() => page.locator('video[aria-label="Compared preview"]').isVisible()), "before and after side by side");
  await page.screenshot({ path: `${shots}/storyboard.png`, fullPage: true });
  await page.getByLabel("Compare with").selectOption("");
  await btn("Approve and export in HD").click();
  const download = page.getByRole("link", { name: "Download 1080×1920 video" });
  check(await until(() => download.isVisible(), 600), "approved version exported in HD");
  check((await context.request.get(base + await download.getAttribute("href"))).headers()["content-type"] === "video/mp4", "export downloads");
  await page.screenshot({ path: `${shots}/exported.png`, fullPage: true });

  const job = (await detail()).jobs.find(j => j.kind === "preview");
  const file = `${api}/jobs/${job.id}/file`;
  const range = await context.request.get(file, { headers: { range: "bytes=0-99" } });
  check(range.status() === 206 && (await range.body()).length === 100, "byte ranges are served");
  const again = await (await context.request.post(`${api}/previews`, { data: { planVersion: job.planVersion } })).json();
  check(again.id === job.id, "a repeated preview request returns the same job");

  const other = await signIn("b@test.local"), anon = await browser.newContext();
  for (const url of [api, `${api}/workflow`, file, `${api}/media/${large.id}`, `${api}/plans/1`, `${api}/jobs/${job.id}`]) {
    const mine = (await context.request.get(url)).status(), theirs = (await other.request.get(url)).status(), nobody = (await anon.request.get(url)).status();
    check(mine === 200 && theirs === 404 && nobody === 401, `private: ${url.replace(api, "project") }`, `(${mine}, ${theirs}, ${nobody})`);
  }
  check((await other.request.post(`${base}/api/edit/upload/${id}?name=x.mp4&role=raw&rights=yes`, { headers: { "x-reeloveya-upload": "1" }, data: Buffer.from("x") })).status() === 404, "another user cannot upload into it");
  check((await context.request.post(`${base}/api/edit/upload/${id}?name=x.mp4&role=raw&rights=yes`, { headers: { "x-reeloveya-upload": "1", origin: "https://evil.example" }, data: Buffer.from("x") })).status() === 403, "cross-origin upload blocked");
  check((await other.request.post(`${api}/workflow`, { data: { action: "start" } })).status() === 404, "another user cannot run its workflow");
  check(!JSON.stringify(await (await other.request.get(base + "/api/state")).json()).includes("Invoice tips\",\"aspect"), "projects are not in the shared state");

  const stored = (await detail()).media.find(m => m.name === "talk.mp4");
  check(stored.sha256 === hash(clip), "original is unchanged");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(400);
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, "mobile layout fits");
  check(!readFileSync(log, "utf8").includes("BLOCKED"), "no outside requests attempted");
  check(errors.length === 0, "no page errors", errors.join("; "));
} catch (e) {
  check(false, "test run crashed", e.message.split("\n")[0]);
} finally {
  await browser?.close();
  if (server) await new Promise(r => { server.once("exit", r); server.kill(); });
  await mock.close();
}
console.log(failures ? `${failures} FAILED, data kept in ${data}` : "ALL PASSED");
if (!failures) rmSync(data, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
