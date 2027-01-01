/** Acceptance test of the packed app on Windows itself, by Windows' own Node:
 *    node.exe desktop/test-windows.mjs <folder of the packed app> <empty folder for the test> [--real]
 *  Generated footage only, and no outside request. STAND-IN: the AI model; without --real also the Electron window (see
 *  test-stub.cjs), with the pages in Chrome. Real: main.cjs, the packed server and its programs, the database, rendering.
 *  With --real, Reeloveya.exe itself runs with its own window. Only for a test computer that lets it run. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startMockOllama } from "./mock-ollama.mjs";

const [appDir, out] = process.argv.slice(2, 4).map(p => path.resolve(p)), REAL = process.argv[4] === "--real", here = import.meta.dirname, res = path.join(appDir, "resources");
if (readdirSync(out).length) throw new Error("The test folder must be empty");
const home = path.join(out, "home"), work = path.join(out, "My work सामग्री"), shots = path.join(out, "shots"), footage = path.join(out, "footage");
for (const d of [home, shots, footage]) mkdirSync(d, { recursive: true });
const ffmpeg = path.join(res, "server/node_modules/ffmpeg-static/ffmpeg.exe"), nodeExe = path.join(res, "bin/node.exe"), python = path.join(res, "bin/python/python.exe");
let failures = 0;
const results = [], t0 = Date.now();
const check = (ok, name, extra = "") => { const line = `${ok ? "PASS" : "FAIL"}  ${name} ${extra}`; results.push(line); console.log(line); if (!ok) failures++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, s = 20) => { for (const end = Date.now() + s * 1000; Date.now() < end;) { try { if (await fn()) return true; } catch {} await wait(200); } return false; };
/** Running programs that belong to the packed app. */
const running = () => { const t = execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ? { $_.ExecutablePath } | % { $_.ProcessId.ToString() + '|' + $_.ExecutablePath }"], { encoding: "utf8" }); return t.split(/\r?\n/).map(l => l.split("|")).filter(([, p]) => p?.toLowerCase().startsWith(appDir.toLowerCase())).map(([pid, p]) => ({ pid: Number(pid), name: path.basename(p) })); };
const mock = await startMockOllama({ behave: b => (b.format?.properties?.ready ? { text: '{"ready":true}' } : {}) });
const sum = f => createHash("sha256").update(readFileSync(f)).digest("hex");
const listing = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(d => d.isFile()).map(d => { const f = path.join(d.parentPath, d.name), s = statSync(f); return `${f}|${s.size}|${s.mtimeMs}`; }).sort();

// ---- the window program, with the stand-in
function open() {
  const env = { ...process.env, REELOVEYA_TEST_ENV: JSON.stringify({ OLLAMA_BASE_URL: mock.url, OLLAMA_MODEL: "qwen3:4b-instruct", EDIT_MIN_FREE_MB: "300" }), REELOVEYA_RESOURCES: res, REELOVEYA_HOME: home, REELOVEYA_WORK: work, OPENAI_API_KEY: "must-not-get-through", DATABASE_URL: "postgres://must-not-get-through" };
  if (REAL) return openReal(env);
  const said = [], h = spawn(process.execPath, ["--require", path.join(here, "test-stub.cjs"), path.join(here, "main.cjs")], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  h.on("message", m => said.push(m));
  const last = type => said.findLast(m => m.type === type);
  return { h, said, last, page: async () => { assert.ok(await until(() => last("page"), 90), "the app opens a page"); return last("page"); }, ask: async (name, o = {}) => { const n = said.filter(m => m.type === "answer").length; h.send({ do: "ask", name, ...o }); await until(() => said.filter(m => m.type === "answer").length > n, 90); return last("answer"); }, quit: () => new Promise(r => { h.once("exit", r); h.send({ do: "quit" }); }) };
}
/** The program itself. The pages are reached through its own debugging port, opened for this start only. */
async function openReal(env) {
  const h = spawn(path.join(appDir, "Reeloveya.exe"), ["--reeloveya-test", "--remote-debugging-port=9333"], { env, stdio: "ignore" });
  let why = ""; h.on("error", e => { why = e.message; });
  let b;
  if (!await until(async () => { if (why) throw new Error(why); b = await chromium.connectOverCDP("http://127.0.0.1:9333"); return b.contexts()[0].pages().some(p => p.url().startsWith("http")); }, 90)) throw new Error(`Reeloveya.exe did not open its window ${why}`);
  const page = b.contexts()[0].pages().find(p => p.url().startsWith("http"));
  // As if the cross of the window were pressed.
  return { h, b, real: page, said: [], page: async () => ({ url: page.url() }), quit: () => new Promise(r => { h.once("exit", r); execFileSync("taskkill.exe", ["/PID", String(h.pid)], { stdio: "ignore" }); }) };
}
const service = () => JSON.parse(readFileSync(path.join(home, "running.json"), "utf8"));
const before = listing(appDir);
let browser, app;
try {
  // ---- programs
  const py = (...a) => { try { return execFileSync(python, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); } catch (e) { return `ERROR ${e.stderr}`; } };
  check(/^3\.13/.test(py("-c", "import sys;print(sys.version)")) && !/ERROR/.test(py("-c", "import faster_whisper,cv2,av,onnxruntime")), "the packed Python has its speech and picture packages");
  check(!py("-c", "import sys;print(sys.path)").toLowerCase().includes("python315"), "and does not look into another Python on this computer");
  const clip = path.join(footage, "talk.mp4"), long = path.join(footage, "long.mp4");
  const make = (f, s) => execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", `gradients=s=1280x720:r=30:d=${s}:c0=0x335577:c1=0x886644:speed=0.01`, "-f", "lavfi", "-i", `sine=frequency=330:duration=${s},volume=enable='between(mod(t\\,9)\\,3.4\\,5)':volume=0`, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", f]);
  make(clip, 10); make(long, 60);
  const original = sum(clip), wav = path.join(footage, "a.wav"), still = path.join(footage, "a.jpg");
  execFileSync(ffmpeg, ["-v", "error", "-y", "-i", clip, "-t", "3", "-ar", "16000", "-ac", "1", wav]); execFileSync(ffmpeg, ["-v", "error", "-y", "-i", clip, "-frames:v", "1", still]);
  const heard = py(path.join(res, "server/scripts/transcribe.py"), wav, path.join(out, "no-model"), "2");
  check(/ERROR/.test(heard) && !/ModuleNotFound|ImportError/.test(heard), "speech recognition starts, up to the model that is not there", heard.trim().split("\n").at(-1).slice(0, 90));
  check(/"faces": \[null\]/.test(py(path.join(res, "server/scripts/subject.py"), still)), "the search for faces runs");

  // ---- first start
  const t = Date.now();
  app = await open();
  const first = await app.page(), base = new URL(first.url).origin;
  check(first.url.endsWith("/setup"), "the first start opens the setup", `${((Date.now() - t) / 1000).toFixed(1)} s`);
  if (REAL) check(await app.real.evaluate(async () => typeof window.require === "undefined" && typeof window.process === "undefined" && Object.keys(window.reeloveya).length === 4 && !!(await window.reeloveya.info()).version), "the window is isolated, without Node, and answers its four questions");
  const prefs = REAL ? undefined : app.last("window").prefs;
  if (!REAL) check(prefs.contextIsolation && prefs.sandbox && !prefs.nodeIntegration, "the window is asked for with isolation and a sandbox, without Node");
  check((await fetch(`${base}/api/state`)).status === 401 && (await fetch(`${base}/api/desktop/session`, { method: "POST", headers: { "x-reeloveya-start": "guess" } })).status === 403, "another program on this computer is not let in");
  const owners = execFileSync("netstat.exe", ["-ano", "-p", "TCP"], { encoding: "utf8" }).split(/\r?\n/).filter(l => /LISTENING/.test(l) && l.trim().endsWith(` ${service().pid}`));
  check(owners.length > 0 && owners.every(l => l.includes("127.0.0.1:")), "the service can be reached from this computer only", `${owners.length} address`);

  browser = REAL ? undefined : await chromium.launch({ channel: "chrome" });
  const errors = [], foreign = [];
  let context = REAL ? app.b.contexts()[0] : await browser.newContext({ viewport: { width: 1366, height: 1000 } });
  context.on("request", r => { const u = new URL(r.url()); if (u.protocol.startsWith("http") && u.hostname !== "127.0.0.1") foreign.push(u.host); });
  const signIn = async () => { if (REAL) return; const c = app.last("page").cookies[0]; await context.clearCookies(); await context.addCookies([{ name: c.name, value: c.value, url: c.url, httpOnly: true, sameSite: "Strict" }]); };
  await signIn();
  let page = REAL ? app.real : await context.newPage();
  const btn = name => page.getByRole("button", { name, exact: true });
  const watch = () => { page.setDefaultTimeout(20_000); page.on("pageerror", e => errors.push(e.message)); };
  watch();
  if (!REAL) await page.goto(first.url);
  await page.locator('[data-check="faces"]').waitFor({ timeout: 90_000 });
  const rows = await page.locator("[data-check]").evaluateAll(l => l.map(e => [e.dataset.check, e.dataset.state]));
  check(rows.length === 7 && rows.every(([, s]) => s === "ok"), "setup looks at this computer", JSON.stringify(rows));
  check(await page.locator("[data-model]").count() === 3 && await page.getByText(/Download 1\.6 GB/).isVisible(), "speech models are offered with their size, none is fetched by itself");
  check(!existsSync(path.join(home, "models", "small")), "nothing was downloaded");
  check(await page.getByText("No AI is chosen, so rules plan the scenes.").isVisible(), "no AI is chosen until a person chooses one");
  await page.screenshot({ path: path.join(shots, "setup.png"), fullPage: true });
  await btn("Start editing").click(); await page.waitForURL(/\/editor$/);

  // ---- a video from recording to export
  await page.getByLabel("Project name").fill("Windows test"); await btn("Create project").click(); await page.waitForURL(/\/editor\/\w+/);
  const id = page.url().split("/").pop(), api = p => `${service().url}/api/edit/projects/${id}${p ?? ""}`, detail = async () => (await context.request.get(api())).json();
  await page.getByLabel("I have the right to use").check();
  await page.getByLabel(/MP4, MOV or WebM/).setInputFiles([clip]);
  check(await until(async () => (await detail()).media.length === 1, 30), "a recording is taken in");
  const made = Date.now();
  await btn("Edit my video").click();
  const preview = { isVisible: () => page.locator('video[aria-label="Edited preview"]').isVisible(), evaluate: fn => page.locator('video[aria-label="Edited preview"]').evaluate(fn) };
  const shown = await until(() => preview.isVisible(), 240), d0 = await detail();
  check(shown, "it is analysed, edited and rendered", `${((Date.now() - made) / 1000).toFixed(0)} s ${d0.jobs.find(j => j.error)?.error ?? ""}`);
  const playing = v => v.evaluate(async el => { el.muted = true; await el.play(); await new Promise(r => setTimeout(r, 900)); el.pause(); const played = el.currentTime; el.currentTime = el.duration * 0.6; await new Promise(r => el.addEventListener("seeked", r, { once: true })); return { played, at: el.currentTime / el.duration, width: el.videoWidth, height: el.videoHeight }; });
  const p = await playing(preview);
  check(p.played > 0.3 && Math.abs(p.at - 0.6) < 0.05 && p.width === 540 && p.height === 960, "the preview plays and seeks", JSON.stringify(p));
  await btn("Approve rough cut and build the edit").click();
  check(await until(async () => (await detail()).plans[0].stage === "edit" && !(await detail()).jobs.some(j => ["queued", "running"].includes(j.status)), 180), "the rough cut is approved and built into an edit");
  const head = async () => (await detail()).plans[0], v1 = (await head()).version;
  await page.getByLabel("Layers").getByRole("button", { name: /^Video/ }).click();
  await page.getByLabel("Words for the new title or graphic").fill("पहला Windows title"); await btn("Add title").click();
  check(await until(async () => (await head()).version > v1), "a title is added by hand");
  const jobsNow = (await detail()).jobs.length;
  await btn("Render Preview").click();
  check(await until(async () => { const j = (await detail()).jobs; return j.length > jobsNow && !j.some(x => ["queued", "running"].includes(x.status)); }, 180) && !(await detail()).jobs.some(j => j.status === "failed"), "and drawn into the next preview");
  await wait(1000); await page.screenshot({ path: path.join(shots, "editor.png"), fullPage: true });
  if (!REAL) check(app.said.some(m => m.type === "progress" && m.n === 2) && app.said.some(m => m.type === "notification" && m.title === "The preview is ready"), "the taskbar shows work, and a message says when it is done");
  await until(() => btn("Approve and export in HD").isEnabled(), 30);
  await btn("Approve and export in HD").click();
  const link = page.getByRole("link", { name: "Download 1080×1920 video" });
  check(await until(() => link.isVisible(), 240), "the approved version is exported");
  const got = path.join(out, "export.mp4");
  if (REAL) writeFileSync(got, await (await context.request.get(new URL(await link.getAttribute("href"), base).href)).body()); // its window would ask where to save
  else { const [dl] = await Promise.all([page.waitForEvent("download"), link.click()]); await dl.saveAs(got); }
  const seen = execFileSync(path.join(res, "server/node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe"), ["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "csv=p=0", got], { encoding: "utf8" }).replace(/\s+/g, " ");
  check(/1080,1920/.test(seen) && /audio/.test(seen), "in 1080×1920 with sound", `${(statSync(got).size / 1e6).toFixed(1)} MB`);

  // ---- a key, in Windows' own protection
  const put = await context.request.post(`${base}/api/ai`, { data: { action: "connect", provider: "anthropic", key: "sk-ant-made-up-0123456789abcdef" }, headers: { origin: base } });
  const files = [home, work].flatMap(d => readdirSync(d, { recursive: true, withFileTypes: true }).filter(f => f.isFile() && statSync(path.join(f.parentPath, f.name)).size < 5e7).map(f => path.join(f.parentPath, f.name)));
  check(put.ok() && !(await put.text()).includes("sk-ant-made-up"), "a (made-up) key is stored and never given back", put.ok() ? "" : await put.text());
  check(!files.some(f => { try { return /sk-ant-made-up/.test(readFileSync(f, "latin1")); } catch { return false; } }), "it is in no file and no log in readable form");
  await context.request.post(`${base}/api/ai`, { data: { action: "disconnect", provider: "anthropic" }, headers: { origin: base } });

  // ---- an AI app connects
  await page.goto(`${base}/settings/ai`); await btn("Switch on").click(); await btn("Create token").click(); await btn("Revoke token").waitFor();
  const shownCommand = await page.locator("pre").first().textContent();
  check(shownCommand.includes(nodeExe) && shownCommand.includes("mcp.mjs"), "the page names the packed program for AI apps");
  const mcp = spawn(nodeExe, [path.join(res, "server/mcp.mjs")], { env: { SystemRoot: process.env.SystemRoot, LOCALAPPDATA: process.env.LOCALAPPDATA, REELOVEYA_DESKTOP_NOTE: path.join(home, "running.json") }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let text = ""; mcp.stdout.on("data", b => (text += b));
  const rpc = async (rid, method, params) => { mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: rid, method, params })}\n`); await until(() => text.split("\n").some(l => l && JSON.parse(l).id === rid), 30); return JSON.parse(text.split("\n").find(l => l && JSON.parse(l).id === rid)); };
  await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test-client", version: "1" } });
  mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const tools = await rpc(2, "tools/list", {}), got1 = await rpc(3, "tools/call", { name: "get_timeline", arguments: { project_id: id } });
  check(tools.result?.tools?.length >= 8 && !got1.error, "an AI app reaches the running app through the packed bridge", `${tools.result?.tools?.length} tools, ${JSON.stringify(got1.result?.content?.[0]?.text ?? got1).slice(0, 90)}`);
  mcp.kill();

  // ---- an AI model (stand-in)
  const local = page.getByLabel("Ollama", { exact: true });
  const calls0 = mock.requests.length;
  check(calls0 === 0, "until here no model was asked anything");
  await local.getByRole("button", { name: "Check connection" }).click();
  await local.getByRole("button", { name: "Ask the model" }).click();
  check(await until(async () => mock.requests.length > calls0 && /answered a request/.test(await local.textContent()), 40), "a model on this computer is checked, and answers");

  // ---- many videos at once
  const shorter = path.join(footage, "second.mp4"), broken = path.join(footage, "broken.mp4");
  make(shorter, 6); writeFileSync(broken, "this is not a video");
  await page.goto(`${base}/editor/batches`);
  await page.getByLabel("Name", { exact: true }).fill("Windows batch"); await page.getByLabel("Spoken language").selectOption("en"); await btn("Create batch").click();
  await page.waitForURL(/batches\/\w{8}$/);
  const batch = page.url().split("/").pop(), view = async () => (await context.request.get(`${service().url}/api/edit/batches/${batch}`)).json();
  const card = name => page.locator(`[data-item="${name}"]`), is = (name, s, t = 180) => until(async () => s.includes(await card(name).getAttribute("data-status")), t);
  await page.getByLabel("I have the right to use these videos.").check();
  const tb = Date.now(); await page.getByLabel("Add videos").setInputFiles([clip, broken, shorter]);
  check(await until(async () => (await view()).items.length === 2) && await until(() => page.getByText(/broken\.mp4: /).first().isVisible(), 20), "a batch takes the videos and names the file that is none");
  check(await is("talk", ["review", "check"]) && await is("second", ["review", "check"]), "both are edited and rendered by themselves", `${((Date.now() - tb) / 1000).toFixed(0)} s`);
  check((await view()).items.every(i => !i.exported), "nothing is exported without approval");
  await page.screenshot({ path: path.join(shots, "batch.png"), fullPage: true });
  await card("talk").getByLabel("I have watched it, approve").check(); await btn("Approve and export 1").click();
  check(await is("talk", ["exported"]) && !(await view()).items.find(i => i.name === "second").exported, "only the approved one is exported");

  // ---- stopping work
  const startLong = async name => {
    await page.goto(`${service().url}/editor`); await page.getByLabel("Project name").fill(name); await btn("Create project").click(); await page.waitForURL(/\/editor\/\w+/);
    const second = page.url().split("/").pop();
    await page.getByLabel("I have the right to use").check(); await page.getByLabel(/MP4, MOV or WebM/).setInputFiles([long]);
    await until(async () => (await (await context.request.get(api().replace(id, second))).json()).media.length === 1, 30);
    await btn("Edit my video").click();
    return second;
  };
  await startLong("Long one");
  const busyNow = () => running().filter(x => /ffmpeg|chrome-headless|python/.test(x.name));
  check(await until(() => busyNow().length > 0, 60), "work on a longer recording begins");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  check(await until(() => busyNow().length === 0, 15), "Cancel ends its programs");

  // ---- the service dies, and the app recovers
  const old = service().pid;
  process.kill(old);
  check(await until(() => existsSync(path.join(home, "running.json")) && service().pid !== old, 60), "a service that dies is started again");
  if (REAL) await until(() => page.url().startsWith(service().url) && page.evaluate(() => document.readyState === "complete"), 30); else await until(() => app.last("page").cookies.length && app.said.filter(m => m.type === "page").length >= 2, 30);
  await signIn();
  check((await detail()).media?.length === 1, "and the work is there");

  // ---- quitting in the middle of work
  const interrupted = await startLong("Long two");
  const working = await until(() => busyNow().length > 0, 60);
  const q = Date.now(); await app.quit();
  await wait(700);
  check(working && running().length === 0, "quitting in the middle of work leaves no program behind", `${((Date.now() - q) / 1000).toFixed(1)} s, ${JSON.stringify(running())}`);
  check(!existsSync(path.join(home, "running.json")), "and no trace of a running app");

  // ---- the next start
  app = await open();
  const again = await app.page();
  if (REAL) { context = app.b.contexts()[0]; page = app.real; watch(); }
  check(again.url.endsWith("/editor"), "the next start opens the editor");
  await signIn();
  const kept = await detail();
  check(kept.plans?.length >= 2 && existsSync(path.join(work, "reeloveya.sqlite")), "projects and versions are kept in SQLite", `${kept.plans?.length} versions`);
  await page.goto(`${service().url}/editor/${id}`);
  check(await until(() => preview.isVisible(), 20) && (await playing(preview)).played > 0.3, "and the earlier preview still plays");
  const media = path.join(work, "edits", id, "media"), stored = existsSync(media) ? readdirSync(media).map(f => path.join(media, f)) : readdirSync(path.join(work, "edits", id), { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name));
  check(sum(clip) === original && stored.some(f => sum(f) === original), "the original is unchanged, in its place and in the work folder");

  const jobsOf = async p => (await (await context.request.get(api().replace(id, p))).json()).jobs;
  check(await until(async () => { const j = await jobsOf(interrupted); return j.some(x => x.attempts === 2) && j.every(x => x.status === "completed"); }, 120), "the interrupted work went on by itself and was finished");

  // ---- what a page may ask of the window
  if (!REAL) {
  check((await app.ask("pick-folder", { stranger: true, args: ["media"] })).error === "Not allowed" && (await app.ask("open-logs", { frame: "https://example.com/" })).error === "Not allowed", "strange pages and frames get no answer");
  check((await app.ask("pick-folder", { args: ["media"], folder: footage })).value === footage, "a folder is chosen in Windows' own dialog (stand-in)");
  await startLong("Long three"); await until(() => app.last("progress")?.n === 2, 20);
  check(/still being worked on/.test((await app.ask("choose-workspace", { folder: footage })).value?.error), "the work folder cannot be changed in the middle of it");
  check(await until(() => app.last("progress")?.n === -1, 120), "and can be when it is done");
  check(/app itself/.test((await app.ask("choose-workspace", { folder: path.join(appDir, "work") })).value.error) && /empty folder/.test((await app.ask("choose-workspace", { folder: footage })).value.error), "work cannot be put into the app's folder or among other files");
  const other = path.join(out, "other work"); mkdirSync(other);
  check(!(await app.ask("choose-workspace", { folder: other })).value.error && existsSync(path.join(other, "reeloveya.sqlite")) && existsSync(path.join(work, "reeloveya.sqlite")), "another work folder starts empty, the first stays");
  await app.ask("choose-workspace", { folder: work }); await signIn();
  check((await detail()).plans?.length === kept.plans.length, "and can be opened again");
  }

  // ---- the window program itself is killed
  app.h.kill(); app = undefined;
  check(await until(() => running().length === 0, 15), "if the window program is killed, its service ends too");
  const after = listing(appDir);
  check(before.length === after.length && before.every((l, i) => l === after[i]), "the app never wrote into its own folder", after.filter(l => !before.includes(l)).slice(0, 5).join(", ") || `${after.length} files`);
  check(!foreign.length && !errors.length, "no page failed, and none asked another address", [...foreign, ...errors].join("; ").slice(0, 300));
  const logText = readFileSync(path.join(home, "logs/reeloveya.log"), "utf8");
  check(!/must-not-get-through|sk-ant|rv_session/.test(logText), "the log holds no secret");
} catch (e) { check(false, "the test ran to its end", e.stack); }
finally {
  await browser?.close().catch(() => {}); if (app) await Promise.race([app.quit(), wait(15_000)]);
  results.push(`${failures ? `${failures} FAILED` : "ALL PASSED"} of ${results.length} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(results.at(-1)); writeFileSync(path.join(out, "results.txt"), `${new Date().toISOString()} ${appDir}\n${results.join("\n")}\n`);
}
process.exit(failures ? 1 : 0);
