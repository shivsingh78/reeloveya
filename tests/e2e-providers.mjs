/** Live-mode UI with OpenAI, Sarvam and Pexels switched on against fake responses. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, openSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const port = 3201, base = `http://127.0.0.1:${port}`;
const root = process.cwd();
const data = mkdtempSync(path.join(root, ".e2e-data-"));
const shots = process.env.SHOTS || path.join(data, "shots");
mkdirSync(shots, { recursive: true });
const ff = args => execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-y", ...args]);
ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=1.4", path.join(data, "voice.wav")]);
ff(["-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30:duration=4", "-pix_fmt", "yuv420p", path.join(data, "clip.mp4")]);
ff(["-f", "lavfi", "-i", "color=c=teal:s=200x356", "-frames:v", "1", path.join(data, "thumb.png")]);

const SECRETS = ["canary-openai", "canary-sarvam", "canary-pexels"];
// Every setting is explicit, so nothing from .env files can leak into the test.
const env = {
  ...process.env, NEXT_DIST_DIR: ".next-test", REELOVEYA_DATA_DIR: data, MOCK_MEDIA_DIR: data, DATABASE_URL: "",
  APP_MODE: "live", AI_PROVIDER: "", APP_URL: base, AUTH_SECRET: "t".repeat(40), MONTHLY_API_BUDGET_USD: "5", MAX_VIDEO_COST_USD: "1", USD_INR_RATE: "88",
  OPENAI_ENABLED: "true", OPENAI_API_KEY: SECRETS[0], OPENAI_PRICES: "", OPENAI_ANALYSIS_MODEL: "gpt-6-luna", OPENAI_SCRIPT_MODEL: "gpt-5.4-mini", OPENAI_FALLBACK_MODEL: "gpt-6.1-terra",
  SARVAM_ENABLED: "true", SARVAM_API_KEY: SECRETS[1], SARVAM_TTS_MODEL: "bulbul:v3", SARVAM_TTS_VOICE: "shubh",
  PEXELS_ENABLED: "true", PEXELS_API_KEY: SECRETS[2], APIFY_ENABLED: "false", APIFY_API_TOKEN: "", APIFY_AUTHORIZED_BY: "", MCP_ENABLED: "false",
};
const generated = ["tsconfig.json", "next-env.d.ts"].map(f => [f, readFileSync(f, "utf8")]);
let server, browser, failures = 0;
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };

try {
  execFileSync("node_modules/.bin/next", ["build"], { env, stdio: "ignore" });
  execFileSync("node_modules/.bin/tsx", ["scripts/user.ts", "boss@test.local", "approver"], { env: { ...env, USER_PASSWORD: "provider-test-1" } });
  const log = openSync(path.join(data, "server.log"), "a");
  const start = async extra => {
  server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env: { ...env, ...extra, NODE_OPTIONS: `--import ${path.join(root, "tests/mock-providers.mjs")}` }, stdio: ["ignore", log, log] });
  for (let i = 0; ; i++) { try { await fetch(base + "/api/state"); break; } catch { if (i > 60) throw new Error("server did not start"); await new Promise(r => setTimeout(r, 500)); } }
  };
  await start({});

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("https://images.pexels.com/**", r => r.fulfill({ contentType: "image/png", body: readFileSync(path.join(data, "thumb.png")) }));
  const btn = name => page.getByRole("button", { name, exact: true });
  const state = () => page.evaluate(async () => (await fetch("/api/state")).json());
  const until = async (fn, tries = 200) => { for (let i = 0; i < tries; i++) { if (await fn().catch(() => false)) return true; await page.waitForTimeout(150); } return false; };

  await page.goto(base + "/login");
  await page.getByLabel("Email").fill("boss@test.local");
  await page.getByLabel("Password").fill("provider-test-1");
  await btn("Sign in").click();
  await page.locator("h1", { hasText: "Overview" }).waitFor();
  const providers = (await state()).providers;
  check(["openai", "sarvam", "pexels"].every(id => providers.find(p => p.id === id).state === "configured"), "providers show as configured");

  await page.goto(base + "/trends");
  await page.getByLabel("Topic", { exact: true }).fill("Weekday footfall");
  await page.getByLabel("Opening line or observation").fill("Is your cafe empty after lunch?");
  await btn("Analyze").click();
  await btn("Analyze with AI").first().click();
  check(await until(() => page.getByText("AI analysis:").isVisible()), "AI analysis shown");

  await page.goto(base + "/studio");
  await page.getByLabel("Topic").fill("Weekday offer");
  await btn("Draft script").click();
  await page.waitForURL(/\/studio\/\w+/);
  const id = page.url().split("/").pop();
  const script = async () => (await state()).scripts.find(s => s.id === id);
  check((await script()).provider.includes("gpt-5.4-mini"), "AI wrote the script", (await script()).provider);
  await btn("Rewrite with AI").first().click();
  check(await until(async () => (await script()).version === 2), "scene rewrite makes version 2");

  await btn("Search Pexels").nth(1).click();
  const appeared = await page.getByAltText("Clip by Test Author").waitFor({ timeout: 15000 }).then(() => true, () => false);
  if (!appeared) console.log("alerts:", await page.getByRole("alert").allInnerTexts(), "stock text:", await page.getByText("Pexels").allInnerTexts());
  await page.getByAltText("Clip by Test Author").click();
  check(await until(() => page.getByRole("link", { name: "Source, Test Author" }).isVisible()), "stock clip downloaded with attribution");
  await btn("Save changes").click();
  check(await until(async () => !!(await script()).content.scenes[0].assetId), "clip saved to scene 1");
  await page.screenshot({ path: `${shots}/editor-live.png`, fullPage: true });
  await btn("Submit for review").click(); await btn("Approve").click();
  check(await until(async () => (await script()).status === "APPROVED"), "approved");

  const finished = async count => {
    let r;
    for (let i = 0; i < 200; i++) { const s = await state(); r = s.renders[0]; if (s.renders.length === count && ["completed", "failed"].includes(r.status)) break; await page.waitForTimeout(1000); }
    return r;
  };
  await btn("Generate video").click();
  await page.waitForURL(/projects/);
  const first = await finished(1);
  check(first.status === "completed" && first.voice === "sarvam" && first.hasAudio && first.captionSync === "segment audio", "video rendered with provider voice", `${first.duration}s ${first.error || ""}`);

  await page.goto(`${base}/studio/${id}`);
  const audioCount = () => page.evaluate(async () => (await (await fetch("/api/state")).json()).assets.filter(a => a.kind === "audio").length);
  const before = await audioCount();
  await btn("Redo voice").first().click();
  check(await until(async () => (await audioCount()) === before - 1), "one voice segment reset");
  await btn("Generate video").click();
  await page.waitForURL(/projects/);
  const second = await finished(2);
  check(second.status === "completed" && (await audioCount()) === before, "re-render regenerates that segment only");

  await page.goto(base + "/settings");
  await page.getByText("Spending this month").waitFor();
  const costs = (await state()).costs;
  check(costs.byProvider.openai > 0 && costs.byProvider.sarvam > 0, "costs recorded", JSON.stringify(costs.byProvider));
  await page.screenshot({ path: `${shots}/settings-live.png`, fullPage: true });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${base}/studio/${id}`);
  await btn("Search Pexels").first().click();
  await page.getByAltText("Clip by Test Author").waitFor();
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, "mobile editor with stock results fits");

  const seen = JSON.stringify(await state()) + (await page.content());
  check(!SECRETS.some(s => seen.includes(s)) && !SECRETS.some(s => readFileSync(path.join(data, "server.log"), "utf8").includes(s)), "keys never reach the browser or the log");
  // Live mode with the AI provider switched off: templates are offered by name, never passed off as AI.
  await new Promise(r => { server.once("exit", r); server.kill(); });
  await start({ OPENAI_ENABLED: "false" });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(base + "/trends");
  await btn("Generate template script").first().click();
  await page.waitForURL(/\/studio\/\w+/);
  check((await state()).scripts[0].provider.includes("no AI model"), "AI off: Trends creates a labelled template script");
  await page.goto(base + "/studio");
  check(await page.getByLabel("Written by").inputValue() === "template", "AI off: Studio defaults to the template");
  check(errors.length === 0, "no page errors", errors.join("; "));
} catch (e) {
  check(false, "test run crashed", e.message);
} finally {
  await browser?.close();
  if (server) await new Promise(r => { server.once("exit", r); server.kill(); });
  generated.forEach(([f, text]) => writeFileSync(f, text)); // next build points these at the test dist folder
  rmSync(".next-test", { recursive: true, force: true });
}
console.log(failures ? `${failures} FAILED, data kept in ${data}` : "ALL PASSED");
if (!failures) rmSync(data, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
