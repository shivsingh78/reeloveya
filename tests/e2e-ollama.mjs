/** Browser workflow with AI_PROVIDER=ollama in demo mode and zero budgets, ending in a real local render.
 *  MOCKED model by default. REAL_OLLAMA=1 uses the Ollama server on this computer (slow, needs about 3 GB free). */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = 3202, base = `http://127.0.0.1:${port}`;
const real = process.env.REAL_OLLAMA === "1";
const mock = real ? undefined : await startMockOllama();
console.log(real ? "REAL local inference" : "MOCKED model responses (no inference)");
const data = mkdtempSync(path.join(process.cwd(), ".e2e-data-"));
const shots = process.env.SHOTS || path.join(data, "shots");
mkdirSync(shots, { recursive: true });
const env = {
  ...process.env, REELOVEYA_DATA_DIR: data, DATABASE_URL: "", APP_MODE: "demo", APP_URL: base, AUTH_SECRET: "", MONTHLY_API_BUDGET_USD: "0", MAX_VIDEO_COST_USD: "0",
  AI_PROVIDER: "ollama", OLLAMA_BASE_URL: mock?.url ?? "http://127.0.0.1:11434", OLLAMA_MODEL: process.env.OLLAMA_MODEL || "qwen3:4b-instruct", OLLAMA_TIMEOUT_SEC: "290",
  APIFY_ENABLED: "false", OPENAI_ENABLED: "false", OPENAI_API_KEY: "", SARVAM_ENABLED: "false", PEXELS_ENABLED: "false",
  NODE_OPTIONS: `--import ${path.join(process.cwd(), "tests/block-external.mjs")}`,
};
const log = path.join(data, "server.log");
let server, browser, failures = 0;
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };
try {
  const fd = openSync(log, "a");
  server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env, stdio: ["ignore", fd, fd] });
  for (let i = 0; ; i++) { try { if ((await fetch(base + "/api/state")).ok) break; } catch {} if (i > 60) throw new Error("server did not start"); await new Promise(r => setTimeout(r, 500)); }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const btn = name => page.getByRole("button", { name, exact: true });
  const state = async () => (await fetch(base + "/api/state")).json();
  const until = async (fn, seconds = 30) => { const end = Date.now() + seconds * 1000; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await page.waitForTimeout(300); } return false; };
  const slow = real ? 600 : 30;

  await page.goto(base + "/settings");
  await page.getByText("Ollama (local AI)").waitFor();
  const p = (await state()).providers.find(x => x.id === "ollama");
  check(p.state === "configured", "status page shows Ollama available", p.detail);
  await page.screenshot({ path: `${shots}/settings-ollama.png`, fullPage: true });

  await page.goto(base + "/trends");
  await page.getByLabel("Topic", { exact: true }).fill("Weekday footfall");
  await page.getByLabel("Opening line or observation").fill("Is your cafe empty after lunch?");
  await btn("Analyze").click();
  await btn("Analyze with AI").first().click();
  check(await until(() => page.getByText("on this computer").first().isVisible(), slow), "trend analysis with duration and zero cost");

  for (const [language, seconds] of [["english", 15], ["hindi", 15], ["hinglish", 15]]) {
    await page.goto(base + "/studio");
    await page.getByLabel("Topic").fill(`Weekday offer, ${language}`);
    await page.getByLabel("Language").selectOption(language);
    await page.getByLabel("Duration").selectOption(String(seconds));
    await btn("Draft script").click();
    await page.waitForURL(/\/studio\/\w+/, { timeout: slow * 1000 });
    const s = (await state()).scripts[0];
    check(s.generation.source === "ollama" && s.generation.usd === 0 && s.status === "DRAFT", `${language} script`, `${(s.generation.ms / 1000).toFixed(1)} s, hook: ${s.content.hook}`);
  }
  const id = page.url().split("/").pop();
  await page.screenshot({ path: `${shots}/editor-ollama.png` });
  await btn("Rewrite with AI").first().click();
  check(await until(async () => (await state()).scripts[0].version === 2, slow), "scene rewrite makes a new version");
  const early = await fetch(`${base}/api/scripts/${id}/render`, { method: "POST" });
  check(early.status === 403, "render still needs approval", `(HTTP ${early.status})`);
  await btn("Submit for review").click(); await btn("Approve").click();
  await btn("Quick preview, 540p").click();
  await page.waitForURL(/projects/);
  check(await until(async () => (await state()).renders[0]?.status === "completed", 240), "local video rendered", (await state()).renders[0]?.error || "");
  check((await state()).costs.month === 0, "external spend is zero");
  await page.setViewportSize({ width: 375, height: 812 });
  for (const url of [`/studio/${id}`, "/settings", "/trends"]) {
    await page.goto(base + url);
    await page.locator("h1").waitFor();
    await page.waitForTimeout(400);
    check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `mobile ${url.split("/")[1]} fits`);
  }
  check(!readFileSync(log, "utf8").includes("BLOCKED"), "no outside requests attempted");
  check(errors.length === 0, "no page errors", errors.join("; "));
} catch (e) {
  check(false, "test run crashed", e.message.split("\n")[0]);
} finally {
  await browser?.close();
  if (server) await new Promise(r => { server.once("exit", r); server.kill(); });
  await mock?.close();
}
console.log(failures ? `${failures} FAILED, data kept in ${data}` : "ALL PASSED");
if (!failures) rmSync(data, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
