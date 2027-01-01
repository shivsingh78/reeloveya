/** Clients, styles and remembered feedback in a browser. Needs a build in NEXT_DIST_DIR.
 *  MOCKED: the transcriber and the language model. Rendering is real. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = Number(process.env.E2E_PORT || 3207), base = `http://127.0.0.1:${port}`, root = process.cwd(), ffmpeg = "node_modules/ffmpeg-static/ffmpeg";
const data = mkdtempSync(path.join(root, ".e2e-data-")), videos = path.join(data, "videos"), shots = process.env.SHOTS || path.join(data, "shots");
for (const d of [videos, shots]) mkdirSync(d, { recursive: true });
const clip = path.join(videos, "talk.mp4"), picture = path.join(videos, "logo.png");
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "gradients=s=1280x720:r=30:d=10:c0=0x335577:c1=0x886644:speed=0.01", "-f", "lavfi", "-i", "sine=frequency=330:duration=10,volume=enable='between(t,3.4,5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=0xff00ff:s=400x200", "-frames:v", "1", picture]);
const say = (from, text) => ({ start: from, end: from + text.split(" ").length * 0.4, text, words: text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 })) });
const fake = path.join(data, "fake-python");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo '${JSON.stringify([say(0.2, "Number every invoice you send."), say(5.2, "It stops most payment disputes this year.")])}';; esac\n`);
chmodSync(fake, 0o755);
const mock = await startMockOllama();
const env = {
  ...process.env, REELOVEYA_DATA_DIR: data, DATABASE_URL: "", APP_MODE: "demo", APP_URL: base, AUTH_SECRET: randomBytes(24).toString("hex"), MONTHLY_API_BUDGET_USD: "0", AI_PROVIDER: "template", OLLAMA_BASE_URL: mock.url, OLLAMA_MODEL: "qwen3:4b-instruct",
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
  const errors = [], enter = async email => { const c = await browser.newContext({ viewport: { width: 1366, height: 1000 } }), r = await c.request.post(`${base}/api/auth/login`, { data: { email, password } }); if (!r.ok()) throw new Error(`login ${r.status()}`); return c; };
  const context = await enter("a@test.local"), page = await context.newPage(), btn = (name, where = page) => where.getByRole("button", { name, exact: typeof name === "string" });
  page.setDefaultTimeout(10000);
  page.on("pageerror", e => errors.push(e.message));
  const sees = text => page.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true, () => false), get = async url => (await context.request.get(base + url)).json();

  await page.goto(`${base}/editor`); await page.getByRole("link", { name: "Clients and styles" }).click();
  check(await sees("No clients yet"), "an empty list says what to do");
  for (const n of ["Green Leaf", "Other Shop"]) { await page.getByLabel("New client").fill(n); await btn("Add client").click(); await page.getByRole("heading", { name: `Style of ${n}` }).waitFor(); }
  await btn(/^Green Leaf/).click(); await page.getByRole("heading", { name: "Style of Green Leaf" }).waitFor();
  await page.getByLabel("Caption place").selectOption("top"); await page.getByLabel("Caption colour").fill("#ffee00"); await page.getByLabel("Picture colour").selectOption("warm");
  await page.getByLabel(/^Spellings in captions/).fill("no equals sign"); await btn("Save as version 1").click();
  check(await sees(/This line is not: no equals sign/), "a spelling written wrongly is explained");
  await page.getByLabel(/^Spellings in captions/).fill("invoice = Invoice"); await btn("Save as version 1").click();
  check(await sees("Saved as a new version.") && await sees("Style of Green Leaf, version 1"), "a style is saved as version 1");
  const [client] = await get("/api/edit/clients");

  const film = async name => {
    await page.goto(`${base}/editor`); await page.getByLabel("Project name").fill(name); await page.getByLabel("Client", { exact: true }).selectOption({ label: "Green Leaf" }); await btn("Create project").click();
    await page.waitForURL(u => /\/editor\/\w{8}$/.test(u.pathname)); const id = page.url().split("/").pop();
    const r = await context.request.post(`${base}/api/edit/upload/${id}?${new URLSearchParams({ name: "talk.mp4", role: "raw", rights: "yes" })}`, { headers: { "x-reeloveya-upload": "1", "content-type": "application/octet-stream" }, data: readFileSync(clip) });
    if (!r.ok()) throw new Error(await r.text());
    await agent("analyze_video", { project_id: id });
    if (!await until(async () => (await get(`/api/edit/projects/${id}`)).plans[0]?.stage === "edit", 60)) throw new Error("no timeline");
    return id;
  };
  const head = async id => (await get(`/api/edit/projects/${id}`)).plans[0];
  const one = await film("First reel"), p1 = await head(one);
  check(p1.captions.position === "top" && p1.captions.color === "#ffee00" && p1.color === "warm", "the first timeline has the client's look");
  await page.goto(`${base}/editor/${one}`);
  await page.locator('[data-tab="review"]').click();
  check(await sees("Style, version 1") && await sees(/Write “Invoice”, not “invoice”/), "the project shows the style in words");
  await page.screenshot({ path: `${shots}/memory-project.png`, fullPage: true });

  // Feedback that should last becomes a new version of the style; the same words for one video do not.
  const box = page.getByLabel("Feedback on this version"), apply = btn("Apply changes"), styles = async () => (await get(`/api/edit/clients/${client.id}`)).styles;
  await until(async () => (await get(`/api/edit/projects/${one}/workflow`)).status !== "working", 40);
  await page.locator('[data-tab="assistant"]').click(); await box.fill("captions bigger"); await apply.click();
  check(await until(async () => (await head(one)).captions.size === "large", 30), "feedback changes this video");
  check((await styles()).length === 1, "and by default only this video");
  if (!await until(async () => (await get(`/api/edit/projects/${one}/workflow`)).status === "awaiting_approval", 60)) throw new Error("no preview");
  await page.reload(); await box.fill("captions in the middle"); await page.getByLabel("Remember this for").selectOption("style"); await apply.click();
  check(await until(async () => (await styles())[0].rules.captions.position === "middle", 30), "kept for the client when asked, as a new version");
  check((await styles()).length === 2 && (await styles())[1].rules.captions.position === "top", "the version before it is still there");
  const two = await film("Second reel");
  check((await head(two)).captions.position === "middle", "the next video of this client follows it");

  await page.goto(`${base}/editor/clients?id=${client.id}`);
  await page.getByText("Version 1: ").click(); await btn("Use version 1 again").click();
  check(await sees("Version 1 is in use again.") && (await styles())[0].rules.captions.position === "top" && (await styles()).length === 3, "going back makes version 3 and loses nothing");
  check(await sees(/captions bigger/), "what was asked is in the notebook");
  await page.screenshot({ path: `${shots}/memory-client.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing runs off a phone screen");
  await page.screenshot({ path: `${shots}/memory-phone.png`, fullPage: true });

  const b = await enter("b@test.local");
  check((await b.request.get(`${base}/api/edit/clients/${client.id}`)).status() === 404 && (await (await b.request.get(`${base}/api/edit/clients`)).json()).length === 0, "another person finds no client");
  check((await (await browser.newContext()).request.get(`${base}/api/edit/clients`)).status() === 401, "nobody signed out does");
  const general = JSON.stringify(await (await b.request.get(`${base}/api/state`)).json());
  check(!/Green Leaf|First reel/.test(general) && /First reel/.test(JSON.stringify(await get("/api/state"))), "the overview names clients and projects to their owner only");
  await btn("Delete client").click(); await btn("Delete Green Leaf").click();
  check(await sees("Client deleted.") && !(await get(`/api/edit/projects/${two}`)).project.clientId, "deleting the client keeps its projects");
  check(!errors.length, "no errors in the page", errors.join("; "));
} catch (e) { failures++; console.error(e); } finally {
  await browser?.close();
  if (server.exitCode === null) await new Promise(r => { server.once("exit", r); server.kill(); });
  await mock.close();
}
console.log(failures ? `${failures} FAILED, kept ${data}` : "ALL PASSED");
if (!failures) rmSync(data, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
