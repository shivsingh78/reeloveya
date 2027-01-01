/** AI Integrations page in a browser. Services are stand-ins and the key is made up; where Windows is there, its real
 *  protection keeps that key. Needs a build in NEXT_DIST_DIR (default .next-test). */
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const port = 3206, base = `http://127.0.0.1:${port}`, root = process.cwd(), data = mkdtempSync(path.join(root, ".e2e-data-")), videos = mkdtempSync(path.join(root, ".e2e-data-videos-"));
const shots = process.env.SHOTS || path.join(data, "shots"), KEY = "sk-ant-canary-0123456789", SLOW = "sk-ant-canary-slow-0123456789";
mkdirSync(shots, { recursive: true });
const env = { ...process.env, NEXT_DIST_DIR: process.env.NEXT_DIST_DIR || ".next-test", REELOVEYA_DATA_DIR: data, DATABASE_URL: "", APP_MODE: "live", APP_URL: base, AUTH_SECRET: "t".repeat(40),
  MONTHLY_API_BUDGET_USD: "", MAX_VIDEO_COST_USD: "", AI_PROVIDER: "", EDIT_ALLOW_PAID_AI: "", OPENAI_ENABLED: "", OPENAI_API_KEY: "", OPENAI_PRICES: "", ANTHROPIC_ENABLED: "", ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: "",
  OLLAMA_BASE_URL: "http://127.0.0.1:9", SARVAM_ENABLED: "false", PEXELS_ENABLED: "false", APIFY_ENABLED: "false", MCP_ENABLED: "", MCP_MEDIA_DIRS: "", TRANSCRIBE_PYTHON: "" };
let server, browser, failures = 0;
const t0 = Date.now(), check = (ok, name, extra = "") => { console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${ok ? "PASS" : "FAIL"}  ${name} ${ok ? "" : extra}`); if (!ok) failures++; };
const files = d => readdirSync(d).flatMap(f => { const p = path.join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });

try {
  for (const [mail, role] of [["boss@test.local", "approver"], ["ed@test.local", "editor"]]) execFileSync("node_modules/.bin/tsx", ["scripts/user.ts", mail, role], { env: { ...env, USER_PASSWORD: "provider-test-1" }, stdio: "ignore" });
  const log = openSync(path.join(data, "server.log"), "a");
  const start = async () => {
    server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env: { ...env, NODE_OPTIONS: `--import ${path.join(root, "tests/mock-providers.mjs")}` }, stdio: ["ignore", log, log] });
    for (let i = 0; ; i++) { try { await fetch(`${base}/login`); break; } catch { if (i > 60) throw new Error("server did not start"); await new Promise(r => setTimeout(r, 300)); } }
  };
  await start();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const enter = async mail => { const p = await (await browser.newContext({ viewport: { width: 1366, height: 1000 } })).newPage(); p.setDefaultTimeout(15000); await p.goto(`${base}/login`); await p.getByLabel("Email").fill(mail); await p.getByLabel("Password").fill("provider-test-1"); await p.getByRole("button", { name: "Sign in", exact: true }).click(); await p.locator("h1", { hasText: "Overview" }).waitFor(); return p; };
  const page = await enter("boss@test.local"), errors = [], bodies = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", async r => { if (r.url().includes("/api/")) bodies.push(await r.text().catch(() => "")); });
  const card = page.getByRole("region", { name: "Anthropic" }), btn = (name, where = page) => where.getByRole("button", { name, exact: typeof name === "string" }), shows = async (where, text) => { try { await where.getByText(text).first().waitFor({ timeout: 15000 }); return true; } catch { return false; } };
  const ai = () => page.evaluate(async () => (await fetch("/api/ai")).json());

  await page.goto(`${base}/settings`); await page.getByRole("link", { name: "AI Integrations" }).click();
  await page.locator("h1", { hasText: "AI Integrations" }).waitFor();
  check(await shows(card, "Not connected"), "nothing is claimed before anything is set up");
  check(await shows(page, "No AI app has called yet"), "an AI app is not claimed to be connected");
  const first = await ai();
  check(first.limits.monthly === 0 && await shows(page, "paid requests are blocked"), "no budget blocks paid requests");

  if (!first.vault) { check(await shows(card, "never saved unprotected"), "without protection no key can be entered"); console.log("SKIP  the rest needs Windows or a keyring"); }
  else {
    const save = async k => { await card.getByLabel("Anthropic API key").fill(k); await btn("Save key", card).click(); await card.getByText(/^API key saved/).waitFor(); };
    await save("sk-ant-wrong-0123456789abcd");
    await btn("Check connection", card).click();
    check(await shows(page.getByRole("alert"), /monthly|rejected/i) , "a wrong key or missing budget is reported");
    await page.getByLabel("Most per month, all paid services (USD)").fill("2"); await btn("Save limits").click(); await shows(page, "of $2.00 used");
    await btn("Check connection", card).click();
    check(await shows(card, "Anthropic rejected the API key") && await shows(card, "Problem"), "a wrong key is a problem, in words");
    await btn("Disconnect", card).click(); await card.getByLabel("Anthropic API key").waitFor();
    await save(KEY);
    check(await shows(card, "Not checked"), "a saved key alone is only saved");
    await btn("Check connection", card).click();
    check(await shows(card, "Key accepted") && await shows(card, /No model has answered yet/), "an accepted key does not count as a working model");
    await btn(/^Ask the model/, card).click();
    check(await shows(card, "Working") && await shows(card, /claude-opus-5-6 answered a request/), "an answer does");
    check(((await ai()).recent[0]?.inputTokens) === 120, "tokens are recorded");
    await page.getByRole("radio", { name: /^Anthropic/ }).click(); await page.waitForFunction(async () => (await (await fetch("/api/ai")).json()).choice === "anthropic");
    await card.getByLabel("Model", { exact: true }).selectOption("claude-haiku-5-5"); await page.waitForFunction(async () => (await (await fetch("/api/ai")).json()).providers.find(p => p.id === "anthropic").model === "claude-haiku-5-5");
    check(true, "provider and model are chosen");
    await page.screenshot({ path: path.join(shots, "ai.png"), fullPage: true });

    const script = await page.evaluate(async () => { const r = await fetch("/api/scripts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic: "Cafe", language: "english", duration: 10 }) }); return [r.status, await r.text()]; });
    check((await ai()).recent[0].task === "script", "a script goes to the chosen service", JSON.stringify(script));
    const made = await page.evaluate(async () => (await (await fetch("/api/edit/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Private", aspect: "9:16" }) })).json()));
    await page.goto(`${base}/editor/${made.id}`);
    const consent = page.getByRole("checkbox", { name: /Let Reeloveya ask Anthropic/ });
    check(await consent.isVisible().catch(() => false) || await consent.waitFor().then(() => true, () => false), "a project asks before its words leave");
    check(!await consent.isChecked(), "and the answer is no until it is given");
    await consent.click(); await page.waitForFunction(async id => (await (await fetch(`/api/edit/projects/${id}`)).json()).project.cloud?.provider === "anthropic", made.id);
    check(true, "permission is kept with the project");

    // Only the operating system can open it again, also after a restart.
    const gone = new Promise(r => server.once("exit", () => r(true))); server.kill("SIGTERM");
    check(await Promise.race([gone, new Promise(r => setTimeout(() => r(false), 8000))]), "the server stops although an editor is open"); server.kill("SIGKILL"); await gone; await start();
    await page.goto(`${base}/settings/ai`); await btn("Check connection", card).click();
    check(await shows(card, "Key accepted") || await shows(card, "Working"), "the key still works after a restart");

    await btn("Disconnect", card).click(); await card.getByLabel("Anthropic API key").waitFor(); await save(SLOW);
    await btn(/^Ask the model/, card).click(); await btn("Stop", card).click();
    check(await shows(page.getByRole("alert"), "Stopped"), "waiting for a model can be stopped");
    let call; for (let i = 0; i < 40 && call?.kind !== "x"; i++) { call = (await ai()).recent[0]; if (/Cancelled/.test(call.error ?? "")) break; await page.waitForTimeout(150); }
    check(/Cancelled/.test(call.error ?? "") && call.usd > 0, "the request really ends, and its possible cost is counted", JSON.stringify(call));
    await btn("Disconnect", card).click(); await card.getByLabel("Anthropic API key").waitFor();
    check((await ai()).choice === "template" && !files(data).some(f => f.endsWith(".dpapi")), "disconnecting deletes the key and falls back to no AI");
  }

  const apps = page.getByRole("region", { name: "Your own AI app" });
  await btn("Switch on", apps).click(); await btn("Create token", apps).click(); await apps.getByText("This computer account has an access token").waitFor();
  await apps.getByLabel(/^Folders/).fill("/"); await btn("Save folders", apps).click();
  check(await shows(page.getByRole("alert"), "whole drive"), "a whole drive cannot be approved");
  await apps.getByLabel(/^Folders/).fill(videos); await btn("Save folders", apps).click(); await page.waitForFunction(async () => (await (await fetch("/api/ai")).json()).mcp.dirs.length === 1);
  const token = readFileSync(path.join(data, "mcp-token"), "utf8"), call = t => fetch(`${base}/api/agent/get_job_status`, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json", "x-agent-name": "Test App" }, body: "{}" });
  const answered = await call(token); await page.reload();
  check(answered.status !== 401 && answered.status !== 403 && await shows(apps, /Test App last called/), "an AI app that called is named", String(answered.status));
  await btn("Revoke token", apps).click(); await btn("Create token", apps).waitFor();
  check((await call(token)).status === 401, "a revoked token stops at once");

  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "it fits a phone");
  await page.screenshot({ path: path.join(shots, "ai-phone.png"), fullPage: true });
  const ed = await enter("ed@test.local"); await ed.goto(`${base}/settings/ai`); await ed.getByText("Only an approver can change").waitFor();
  const tried = await ed.evaluate(async () => Promise.all([["PATCH", { monthlyUsd: 99 }], ["POST", { action: "connect", provider: "anthropic", key: "sk-ant-canary-0123456789" }], ["POST", { action: "token" }]].map(async ([method, body]) => (await fetch("/api/ai", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status)));
  check(tried.every(s => s === 403), "an editor cannot change keys, limits or tokens", tried.join());
  check((await fetch(`${base}/api/ai`)).status === 401, "signed out, nothing is shown");
  const leaks = [...bodies, ...files(data).filter(f => !f.endsWith(".png")).map(f => readFileSync(f, "latin1"))].filter(t => /canary|sk-ant-wrong/.test(t));
  check(!leaks.length, "no key in any answer, file or log", String(leaks.length));
  check(!bodies.some(b => b.includes(token)), "nor the access token");
  check(!errors.length, "no page errors", errors.join("; "));
} catch (e) { failures++; console.log("FAIL ", String(e.stack).slice(0, 900)); } finally {
  await browser?.close(); server?.kill("SIGTERM"); rmSync(videos, { recursive: true, force: true });
  if (failures && existsSync(data)) console.log("kept", data); else rmSync(data, { recursive: true, force: true });
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
