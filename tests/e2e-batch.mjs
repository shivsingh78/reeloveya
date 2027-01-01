/** Many videos at once in a browser: adding, watching, correcting, approving. Needs a build in NEXT_DIST_DIR.
 *  MOCKED: the transcriber and the language model. Rendering is real. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = Number(process.env.E2E_PORT || 3208), base = `http://127.0.0.1:${port}`, root = process.cwd(), ffmpeg = "node_modules/ffmpeg-static/ffmpeg";
const data = mkdtempSync(path.join(root, ".e2e-data-")), videos = path.join(data, "videos"), shots = process.env.SHOTS || path.join(data, "shots");
for (const d of [videos, shots]) mkdirSync(d, { recursive: true });
const clip = path.join(videos, "talk.mp4");
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "gradients=s=1280x720:r=30:d=10:c0=0x335577:c1=0x886644:speed=0.01", "-f", "lavfi", "-i", "sine=frequency=330:duration=10,volume=enable='between(t,3.4,5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
const say = (from, text) => ({ start: from, end: from + text.split(" ").length * 0.4, text, words: text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 })) });
const fake = path.join(data, "fake-python");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo '${JSON.stringify([say(0.2, "Number every invoice you send."), say(5.2, "It stops most payment disputes this year.")])}';; esac\n`);
chmodSync(fake, 0o755);
const mock = await startMockOllama();
const env = {
  ...process.env, REELOVEYA_DATA_DIR: data, DATABASE_URL: "", APP_MODE: "demo", APP_URL: base, AUTH_SECRET: randomBytes(24).toString("hex"), MONTHLY_API_BUDGET_USD: "0", AI_PROVIDER: "template", OLLAMA_BASE_URL: mock.url, OLLAMA_MODEL: "qwen3:4b-instruct",
  TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", APIFY_ENABLED: "false", OPENAI_ENABLED: "false", OPENAI_API_KEY: "", SARVAM_ENABLED: "false", PEXELS_ENABLED: "false",
  EDIT_MIN_FREE_MB: "0", MCP_ENABLED: "true", MCP_MEDIA_DIRS: videos, REELOVEYA_URL: base, NODE_OPTIONS: `--import ${path.join(root, "tests/block-external.mjs")}`,
};
const password = "editor-test-1", tsx = (args, more = {}) => execFileSync("node_modules/.bin/tsx", args, { env: { ...env, NODE_OPTIONS: "", ...more }, encoding: "utf8" });
for (const who of ["a@test.local", "b@test.local"]) tsx(["scripts/user.ts", who, "approver"], { USER_PASSWORD: password });
const log = path.join(data, "server.log"), fd = openSync(log, "a");
const server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env, stdio: ["ignore", fd, fd] });
let browser, failures = 0;
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };
const until = async (fn, seconds = 15) => { for (const end = Date.now() + seconds * 1000; Date.now() < end;) { try { if (await fn()) return true; } catch {} await new Promise(r => setTimeout(r, 100)); } return false; };
try {
  await until(async () => (await fetch(base + "/login")).ok, 40);
  const second = path.join(videos, "second.mp4"), broken = path.join(videos, "broken.mp4");
  execFileSync(ffmpeg, ["-v", "error", "-y", "-i", clip, "-t", "6", "-c:v", "libx264", "-c:a", "aac", second]); writeFileSync(broken, "this is not a video");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const errors = [], enter = async email => { const c = await browser.newContext({ viewport: { width: 1366, height: 1000 } }), r = await c.request.post(`${base}/api/auth/login`, { data: { email, password } }); if (!r.ok()) throw new Error(`login ${r.status()}`); return c; };
  const context = await enter("a@test.local"), page = await context.newPage(), btn = (name, where = page) => where.getByRole("button", { name, exact: typeof name === "string" }), card = name => page.locator(`[data-item="${name}"]`);
  page.setDefaultTimeout(10000); page.on("pageerror", e => errors.push(e.message));
  const sees = text => page.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true, () => false), is = (name, s, t = 90) => until(async () => s.includes(await card(name).getAttribute("data-status")), t);

  await page.goto(`${base}/editor`); await page.getByRole("link", { name: "Many videos at once" }).click();
  check(await sees("No batches yet.") && await sees(/No AI is chosen/), "the page says what will plan the videos");
  await page.getByLabel("Name", { exact: true }).fill("Launch week"); await page.getByLabel("Spoken language").selectOption("en"); await btn("Create batch").click();
  await page.waitForURL(/batches\/\w{8}$/); const id = page.url().split("/").pop(), view = async () => (await context.request.get(`${base}/api/edit/batches/${id}`)).json();
  const input = page.getByLabel("Add videos");
  await input.setInputFiles([clip]);
  check(await sees(/Confirm you have the right/) && !(await view()).items.length, "nothing is taken without the right to use it");
  await page.getByLabel("I have the right to use these videos.").check(); await input.setInputFiles([clip, broken, second]);
  check(await sees(/broken\.mp4: /), "a file that is no video is named");
  check(await until(async () => (await view()).items.length === 2), "and does not stay in the batch");
  check((await (await context.request.get(`${base}/api/edit/projects`)).json()).length === 2, "nor as an empty project");
  check(await is("talk", ["working"]) || await is("talk", ["review", "check"], 1), "work begins by itself");
  await page.screenshot({ path: `${shots}/batch-working.png`, fullPage: true });
  check(await is("talk", ["review", "check"]) && await is("second", ["review", "check"]), "both videos are finished without a click");
  check(await sees("2 of 2 finished."), "progress counts them");
  const plays = await card("talk").locator("video").evaluate(async v => { v.muted = true; await v.play(); await new Promise(r => setTimeout(r, 1200)); return v.currentTime > 0.1 && v.videoHeight === 960; });
  check(plays, "the preview plays in the gallery");
  await card("talk").getByText("All scenes at a glance").click();
  check(await until(() => card("talk").getByAltText(/^Stills/).evaluate(i => i.complete && i.naturalWidth > 200), 10), "its scenes are shown at a glance");
  let v = await view();
  check(v.items.every(i => !i.exported) && await btn(/^Approve and export/).isDisabled(), "nothing is exported or approved by itself");
  await page.screenshot({ path: `${shots}/batch-gallery.png`, fullPage: true });

  await card("second").getByText("Correct this video").click(); await card("second").getByLabel("What should change in second").fill("captions bigger"); await btn("Change and render again", card("second")).click();
  check(await until(async () => (await view()).items.find(i => i.name === "second").version > v.items.find(i => i.name === "second").version) && await is("second", ["review", "check"]), "one video is corrected and rendered again");
  await card("talk").getByLabel("I have watched it, approve").check(); await btn("Approve and export 1").click();
  check(await is("talk", ["exported"]), "an approved video is exported");
  v = await view();
  check(!v.items.find(i => i.name === "second").exported, "the other one is not");
  const href = await card("talk").getByRole("link", { name: "Download HD video" }).getAttribute("href"), got = await (await context.request.get(base + href)).body(), out = path.join(data, "hd.mp4"); writeFileSync(out, got);
  let info = ""; try { execFileSync(ffmpeg, ["-hide_banner", "-i", out], { stdio: "pipe" }); } catch (e) { info = String(e.stderr); }
  check(/1080x1920/.test(info) && /Audio: aac/.test(info), "the download is 1080 by 1920 with sound");

  await btn(/^Exported 1/).click(); check(await card("second").count() === 0 && await card("talk").count() === 1, "the list can be narrowed"); await btn(/^All 2/).click();
  await page.setViewportSize({ width: 390, height: 844 });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing runs off a phone screen");
  const b = await enter("b@test.local");
  check((await b.request.get(`${base}/api/edit/batches/${id}`)).status() === 404 && (await b.request.get(base + href)).status() === 404 && (await b.request.get(base + href.replace(/file.*/, "sheet"))).status() === 404, "another person sees neither the batch nor its videos");
  check(!errors.length, "no errors in the page", errors.join("; "));
} catch (e) { failures++; console.error(e); } finally {
  await browser?.close();
  if (server.exitCode === null) await new Promise(r => { server.once("exit", r); server.kill(); });
  await mock.close();
}
console.log(failures ? `${failures} FAILED, kept ${data}` : "ALL PASSED");
if (!failures) rmSync(data, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
