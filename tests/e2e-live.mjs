/** The live editor as a person and an AI app see it: a browser, two MCP bridges and a server that is stopped half-way.
 *  MOCKED: the transcriber. No model. Rendering is real. The bridges are spoken to in raw protocol, old and new. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const port = Number(process.env.E2E_PORT || 3204), base = `http://127.0.0.1:${port}`, root = process.cwd();
const data = mkdtempSync(path.join(root, ".e2e-data-")), videos = path.join(data, "videos"), shots = process.env.SHOTS || path.join(data, "shots");
for (const d of [videos, shots]) mkdirSync(d, { recursive: true });
const clip = path.join(videos, "talk.mp4");
execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=10", "-f", "lavfi", "-i", "sine=frequency=330:duration=10,volume=enable='between(t,3.4,5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
const say = (from, text) => ({ start: from, end: from + text.split(" ").length * 0.4, text, words: text.split(" ").map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 })) });
const fake = path.join(data, "fake-python");
writeFileSync(fake, `#!/bin/sh\ncase "$1" in *subject.py) echo '{}';; *) echo '${JSON.stringify([say(0.2, "Number every invoice you send."), say(5.2, "It stops most payment disputes this year.")])}';; esac\n`);
chmodSync(fake, 0o755);
const env = {
  ...process.env, REELOVEYA_DATA_DIR: data, DATABASE_URL: "", APP_MODE: "demo", APP_URL: base, AUTH_SECRET: randomBytes(24).toString("hex"), MONTHLY_API_BUDGET_USD: "0", AI_PROVIDER: "",
  TRANSCRIBE_PYTHON: fake, TRANSCRIBE_MODEL: "stand-in", APIFY_ENABLED: "false", OPENAI_ENABLED: "false", OPENAI_API_KEY: "", SARVAM_ENABLED: "false", PEXELS_ENABLED: "false",
  MCP_ENABLED: "true", MCP_MEDIA_DIRS: videos, REELOVEYA_URL: base, NODE_OPTIONS: `--import ${path.join(root, "tests/block-external.mjs")}`,
};
const password = "editor-test-1", tsx = (args, more = {}) => execFileSync("node_modules/.bin/tsx", args, { env: { ...env, NODE_OPTIONS: "", ...more }, encoding: "utf8" });
tsx(["scripts/user.ts", "a@test.local", "editor"], { USER_PASSWORD: password });
const log = path.join(data, "server.log");
let server, browser, failures = 0;
const bridges = [];
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };
const start = async () => {
  const fd = openSync(log, "a");
  server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env, stdio: ["ignore", fd, fd] });
  for (let i = 0; ; i++) { try { await fetch(base + "/login"); return; } catch { if (i > 120) throw new Error("server did not start"); await new Promise(r => setTimeout(r, 250)); } }
};
const stop = () => new Promise(r => { server.once("exit", r); server.kill("SIGKILL"); });

/** One AI app. `era` 2025 opens with a handshake; 2026 sends its identity with every request. */
async function connect(era) {
  const child = spawn("node_modules/.bin/tsx", ["scripts/mcp.ts"], { cwd: root, env, stdio: ["pipe", "pipe", "ignore"] }), waiting = new Map(), stray = [];
  bridges.push(child);
  createInterface({ input: child.stdout }).on("line", l => { let m; try { m = JSON.parse(l); } catch { stray.push(l); return; } waiting.get(m.id)?.(m); waiting.delete(m.id); });
  let n = 0;
  const info = { name: `test-${era}`, version: "1" };
  const _meta = era === 2026 ? { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": info, "io.modelcontextprotocol/clientCapabilities": {} } : undefined;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++n, t = setTimeout(() => reject(new Error(`${method} was not answered`)), 60_000);
    waiting.set(id, m => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: _meta ? { ...params, _meta } : params }) + "\n");
  });
  const hello = era === 2026 ? await send("server/discover") : await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: info });
  if (era !== 2026) child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const call = async (name, args) => {
    const m = await send("tools/call", { name, arguments: args }), text = m.result?.content?.[0]?.text ?? m.error?.message ?? "";
    return m.result && !m.result.isError ? JSON.parse(text) : { refused: text };
  };
  return { hello, send, call, stray };
}
try {
  await start();
  // Made while the app is running, as the instructions say.
  const said = tsx(["scripts/mcp-token.ts", "a@test.local"]), token = readFileSync(path.join(data, "mcp-token"), "utf8");
  check(!said.includes(token) && /Token saved/.test(said), "the token is saved and not shown");
  const old = await connect(2025), modern = await connect(2026);
  check(old.hello.result?.protocolVersion === "2025-06-18" && !!modern.hello.result, "the bridge serves a 2025 and a 2026 client", JSON.stringify(modern.hello.error ?? ""));
  for (const c of [old, modern]) {
    const tools = (await c.send("tools/list")).result?.tools?.map(t => t.name).sort().join();
    check(tools === "analyze_video,apply_timeline_operations,cancel_job,get_job_status,get_timeline,get_video_analysis,import_video,render_preview", "exactly the eight tools", tools);
  }
  check(/not in an approved folder/.test((await old.call("import_video", { path: "/etc/passwd", has_rights: true })).refused), "a file outside the approved folders is refused");
  const made = await old.call("import_video", { path: clip, has_rights: true, name: "Live test" }), project_id = made.project_id;
  check(!!project_id && made.sharing_allowed === false, "a video is imported into a new project", made.refused ?? "");

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.request.post(base + "/api/auth/login", { data: { email: "a@test.local", password } });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(made.editor);
  await page.evaluate(() => { window.sameTab = true; });
  const see = async (locator, seconds = 10) => { try { await locator.first().waitFor({ state: "visible", timeout: seconds * 1000 }); return true; } catch { return false; } };
  const version = n => page.locator(`ol[aria-label="Timeline"][data-version="${n}"]`), btn = name => page.getByRole("button", { name, exact: true });
  const view = id => page.locator(`[data-view="${id}"]`).click();
  check(await see(page.getByText("Live", { exact: true })), "the editor says it is connected");

  const job = async (c, id, seconds = 200) => { const end = Date.now() + seconds * 1000; let j; do { j = await c.call("get_job_status", { job_id: id, wait_seconds: 20 }); } while (Date.now() < end && ["queued", "running"].includes(j.status)); return j; };
  const analysis = await old.call("analyze_video", { project_id });
  check((await job(old, analysis.job_id)).status === "completed", "analysis runs without permission to share: it stays here");
  check(await see(version(1)), "the first timeline appears in the open editor");
  check(/not allowed AI apps/.test((await old.call("get_timeline", { project_id })).refused), "but nothing can be read before the owner allows it");
  await page.getByText("What AI may see").click();
  await page.getByLabel(/Share the transcript/).check();
  await btn("Save access").click();
  check(await see(page.getByText(/Allowed since/)), "the owner allows it in the editor");
  const words = await old.call("get_video_analysis", { project_id });
  check(words.footage?.[0].words[0][2] === "Number", "the words arrive with their times");
  let t = await old.call("get_timeline", { project_id });
  check(t.version === 1 && t.clips.length > 0, "the timeline can be read");

  const at = Date.now();
  const edit = await old.call("apply_timeline_operations", { project_id, base_version: 1, operations: [
    { op: "cut", from: 0.55, to: 0.95 }, { op: "captions", enabled: true, size: "large" }, { op: "zoom_keyframes", clip: "@5.5", keyframes: [{ at: 5.5, scale: 1 }, { at: 7, scale: 1.5 }] },
    { op: "graphic", clip: "@5.5", template: "callout", title: "payment disputes" }, { op: "end_card", title: "Number every invoice" }] });
  check(edit.version === 2, "cuts, captions, zoom, a graphic and an end card in one call", edit.refused ?? "");
  check(await see(version(2)), "the timeline changes in the open editor", `(${Date.now() - at} ms from the call)`);
  check(await see(page.getByRole("img", { name: /^Zoom on .*1.5x at 7.0 s/ })) && await see(page.getByTitle("callout payment disputes")) && await see(page.getByTitle("Number every invoice", { exact: true })), "with its zoom, graphic and end card");
  check(await see(page.getByText(/Version 2, by test-2025/)), "and says who changed it");
  await page.screenshot({ path: `${shots}/live.png`, fullPage: true });
  check(/now at version 2, not 1/.test((await modern.call("apply_timeline_operations", { project_id, base_version: 1, operations: [{ op: "zoom", value: "slow" }] })).refused), "a second app with an old version is told, not obeyed");

  await btn("Undo").click();
  check(await see(version(3)), "undo by the person");
  t = await modern.call("get_timeline", { project_id });
  check(t.version === 3 && !t.captions.on && t.can_redo, "is what the AI app reads next");
  await modern.call("apply_timeline_operations", { project_id, base_version: 3, operations: [{ op: "redo" }] });
  check(await see(version(4)), "redo by the AI app shows in the editor");

  // The server goes away and comes back; a change is made before the page has noticed.
  await stop();
  check(await see(page.getByText("Reconnecting", { exact: true }), 45), "a lost connection is shown");
  check(/not running/.test((await old.call("get_timeline", { project_id })).refused), "the AI app is told how to start the app");
  await start();
  const later = await modern.call("apply_timeline_operations", { project_id, base_version: 4, operations: [{ op: "color", preset: "warm" }] });
  check(later.version === 5, "the store survived the kill", later.refused ?? "");
  check(await see(version(5), 20) && await see(page.getByText("Live", { exact: true }), 20), "the editor catches up by itself");

  if (await page.locator('[data-view="transcript"]').count()) await view("transcript");
  const line = page.getByLabel(/^Words at /).first();
  if (await line.count()) {
    await line.fill("Number every single invoice");
    await modern.call("apply_timeline_operations", { project_id, base_version: 5, operations: [{ op: "zoom", value: "punch", clips: ["c1"] }] });
    check(await see(page.getByText(/unsaved transcript corrections/)) && await line.inputValue() === "Number every single invoice", "typing is not lost when a new version arrives");
    await btn("Discard them and show it").click();
  } else await modern.call("apply_timeline_operations", { project_id, base_version: 5, operations: [{ op: "zoom", value: "punch", clips: ["c1"] }] });
  check(await see(version(6)), "and the new version is one click away");

  await view("preview");
  const first = await old.call("render_preview", { project_id });
  const stopped = await old.call("cancel_job", { job_id: first.job_id });
  check(stopped.status === "cancelled", "a preview can be cancelled");
  const second = await modern.call("render_preview", { project_id });
  const done = await job(modern, second.job_id);
  check(done.status === "completed" && done.version === 6, "and asked for again", done.error ?? done.refused ?? "");
  check(await see(page.locator('video[aria-label="Edited preview"]')), "the preview appears in the open editor");
  await old.call("apply_timeline_operations", { project_id, base_version: 6, operations: [{ op: "zoom", value: "none", clips: ["c1"] }] });
  check(await see(page.getByText(/This is the preview of version 6/)), "and is labelled when the timeline moves on");
  await page.screenshot({ path: `${shots}/live-preview.png`, fullPage: true });

  const status = (url, o) => fetch(base + url, o).then(r => r.status), post = headers => ({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ project_id }) });
  check(await status("/api/agent/get_timeline", post({ authorization: `Bearer ${token}`, origin: "http://evil.example" })) === 403, "a web page cannot use the token");
  check(await status("/api/agent/get_timeline", post({})) === 401 && await status(`/api/edit/projects/${project_id}/events`) === 401, "nothing without signing in");
  check(await status(`/api/edit/projects/${project_id}/sharing`, { ...post({ authorization: `Bearer ${token}` }), body: '{"text":true}' }) === 401, "the token cannot give itself permission");
  await page.getByLabel(/Share the transcript/).uncheck();
  await btn("Save access").click();
  await see(page.getByText("Nothing is shared now."));
  check(/not allowed/.test((await old.call("get_timeline", { project_id })).refused), "permission can be taken back");
  check(await page.evaluate(() => window.sameTab === true), "the page was never reloaded");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(300);
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, "mobile layout fits");
  check(old.stray.length + modern.stray.length === 0, "the bridge writes nothing but protocol");
  check(!readFileSync(log, "utf8").includes("BLOCKED") && !readFileSync(log, "utf8").includes(token), "no outside requests, and no token in the log");
  check(errors.length === 0, "no page errors", errors.join("; "));
} catch (e) {
  check(false, "test run crashed", e.message.split("\n")[0]);
} finally {
  await browser?.close();
  for (const b of bridges) b.kill();
  if (server?.exitCode === null && !server.killed) await stop();
}
console.log(failures ? `${failures} FAILED, data kept in ${data}` : "ALL PASSED");
if (!failures) rmSync(data, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
