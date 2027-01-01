import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const port = 3200, base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(path.join(process.cwd(), ".e2e-data-"));
const shots = process.env.SHOTS || path.join(data, "shots");
mkdirSync(shots, { recursive: true });
// Explicit values beat any .env file, so no real provider can be reached.
const serverEnv = {
  ...process.env, REELOVEYA_DATA_DIR: data, APP_MODE: "demo", AI_PROVIDER: "", APP_URL: base, DATABASE_URL: process.env.E2E_DATABASE_URL || "", AUTH_SECRET: "",
  APIFY_ENABLED: "false", APIFY_SYNTHETIC: "true", APIFY_API_TOKEN: "leak-canary-token", APIFY_MIN_INTERVAL_SEC: "0", APIFY_CACHE_HOURS: "0",
  OPENAI_ENABLED: "false", OPENAI_API_KEY: "", SARVAM_ENABLED: "false", SARVAM_API_KEY: "", PEXELS_ENABLED: "false", PEXELS_API_KEY: "", MONTHLY_API_BUDGET_USD: "0",
};
const log = openSync(path.join(data, "server.log"), "a");
let server, failures = 0;
const check = (ok, name, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!ok) failures++; };
async function start() {
  server = spawn("node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(port)], { env: serverEnv, stdio: ["ignore", "ignore", log] });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(base + "/api/state"); if (r.ok || r.status === 401) return; } catch {} await new Promise(r => setTimeout(r, 500)); }
  throw new Error("server did not start");
}
const stop = () => new Promise(r => { server.once("exit", r); server.kill(); });
const state = async () => (await fetch(base + "/api/state")).json();

await start();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  const consoleErrors = [];
  page.on("pageerror", e => consoleErrors.push(e.message));
  const btn = name => page.getByRole("button", { name, exact: true });
  const status = async id => (await state()).scripts.find(s => s.id === id).status;
  const until = async fn => { for (let i = 0; i < 200; i++) { if (await fn()) return true; await page.waitForTimeout(100); } return false; };

  // 1 + 2: URL validation, manual topic to analysis
  await page.goto(base + "/trends");
  await page.getByLabel("Instagram Reel or profile URL (optional)").fill("https://example.com/reel/abc");
  await page.getByLabel("Topic", { exact: true }).fill("Cafe marketing");
  await page.getByLabel("Opening line or observation").fill("Why is your cafe empty on weekdays?");
  await btn("Analyze").click();
  check(await page.getByText("Enter a valid Instagram").isVisible({ timeout: 0 }) || await until(() => page.getByText("Enter a valid Instagram").isVisible()), "1 invalid URL rejected");
  await page.getByLabel("Instagram Reel or profile URL (optional)").fill("https://www.instagram.com/reel/AbC123xyz/");
  for (const [k, v] of [["views", "20000"], ["likes", "1500"], ["comments", "90"], ["followers", "4000"]]) await page.getByLabel(k, { exact: true }).fill(v);
  await btn("Analyze").click();
  const card = page.locator("li", { hasText: "Cafe marketing" });
  check(await until(() => card.first().isVisible()), "1 valid URL accepted, 2 topic analysed");
  check(await card.first().getByText("question opener").isVisible(), "2 hook analysis shown");
  await page.screenshot({ path: `${shots}/trends.png` });

  // 3: create and edit
  await card.first().getByRole("button", { name: "Generate Script" }).click();
  await page.waitForURL(/\/studio\/\w+/);
  const id = page.url().split("/").pop();
  await page.getByLabel("Hook", { exact: true }).fill("Why is your cafe empty on Tuesdays?");
  await page.getByLabel("Duration").selectOption("10");
  await btn("Save changes").click();
  check(await until(async () => (await state()).scripts[0].version === 2), "3 script created and edited");

  // 4: render before approval
  const early = await fetch(`${base}/api/scripts/${id}/render`, { method: "POST" });
  check(early.status === 403, "4 render before approval rejected", `(HTTP ${early.status})`);
  const cross = await fetch(`${base}/api/scripts/${id}/submit`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: '{"version":2}' });
  check(cross.status === 403, "cross-origin write blocked");

  // 5: editing an approved script
  await btn("Submit for review").click(); await btn("Approve").click();
  check(await until(async () => await status(id) === "APPROVED"), "approve through UI");
  await page.getByLabel("Call to action").fill("Save this for your next shift.");
  await btn("Save changes").click();
  await until(async () => await status(id) === "DRAFT");
  const after = await fetch(`${base}/api/scripts/${id}/render`, { method: "POST" });
  check(await status(id) === "DRAFT" && after.status === 403, "5 edit voids approval");

  // 6: approved render, with a user-supplied narration tone
  const tone = path.join(data, "tone.wav");
  execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=10", tone]);
  await page.getByLabel("Upload narration").setInputFiles(tone);
  await until(async () => !!(await state()).scripts[0].content.narrationFile);
  await btn("Submit for review").click(); await btn("Approve").click();
  await page.screenshot({ path: `${shots}/studio.png`, fullPage: true });
  const t0 = Date.now();
  await btn("Generate video").click();
  await page.waitForURL(/projects/);
  let render;
  for (let i = 0; i < 150; i++) { render = (await state()).renders[0]; if (["completed", "failed"].includes(render?.status)) break; await page.waitForTimeout(1000); }
  check(render.status === "completed", "6 real video rendered", `${render.width}x${render.height} ${render.duration}s in ${Math.round((Date.now() - t0) / 1000)}s ${render.error || ""}`);

  // 7: preview and download
  const video = page.locator("video");
  await video.waitFor();
  const played = await video.evaluate(async v => { v.muted = true; await v.play(); await new Promise(r => setTimeout(r, 1500)); return { t: v.currentTime, w: v.videoWidth }; });
  check(played.t > 0.5 && played.w === 1080, "7 preview plays", JSON.stringify(played));
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download MP4" }).click()]);
  const saved = path.join(data, "downloaded.mp4");
  await dl.saveAs(saved);
  const probe = execFileSync("node_modules/ffprobe-static/bin/linux/x64/ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,codec_type,width,height:format=duration", "-of", "compact", saved]).toString().trim();
  check(statSync(saved).size === render.sizeBytes && probe.includes("h264") && probe.includes("aac"), "7 download verified by ffprobe", "\n      " + probe.replace(/\n/g, "\n      "));
  await page.screenshot({ path: `${shots}/projects.png` });

  // extra: authorised upload, settings, reject
  await page.goto(base + "/trends");
  await page.getByLabel("Topic", { exact: true }).fill("Uploaded clip");
  await page.getByLabel("Or upload your own video").setInputFiles(saved);
  await btn("Analyze").click();
  check(await until(() => page.getByText("Confirm you have the right").isVisible()), "upload needs rights confirmation");
  await page.getByLabel("I have the right to use this video").check();
  await btn("Analyze").click();
  check(await until(async () => (await state()).insights[0].origin === "upload"), "video upload stored", (await state()).insights[0].uploadInfo);
  await page.goto(base + "/settings");
  await page.getByLabel("Brand name", { exact: true }).fill("MadQuick Studio");
  await btn("Save brand kit").click();
  check(await until(async () => (await state()).settings.brandName === "MadQuick Studio"), "brand kit saved");
  await page.goto(base + "/studio");
  await page.getByLabel("Topic").fill("Reject me");
  await page.getByLabel("Language").selectOption("hindi");
  await btn("Draft script").click();
  await page.waitForURL(/\/studio\/\w+/);
  await btn("Submit for review").click(); await btn("Reject").click();
  check(await until(async () => (await state()).scripts[0].status === "REJECTED"), "reject through UI");

  // company assets: logo and a scene background
  const png = path.join(data, "brand.png");
  execFileSync("node_modules/ffmpeg-static/ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=teal:s=720x1280", "-frames:v", "1", png]);
  await page.goto(base + "/settings");
  await page.getByLabel("Asset file").setInputFiles(png);
  await page.getByLabel("The company may use this file").check();
  await btn("Upload asset").click();
  check(await until(async () => (await state()).assets.length === 1), "company asset uploaded");
  const assetId = (await state()).assets[0].id;
  await page.getByLabel("Logo (upload an image below)").selectOption(assetId);
  await page.getByLabel("Video font").selectOption("poppins");
  await btn("Save brand kit").click();
  check(await until(async () => (await state()).settings.logoAssetId === assetId), "logo and font saved");
  await page.goto(`${base}/studio/${id}`);
  await page.getByLabel("Scene 1 background").selectOption(assetId);
  await btn("Save changes").click();
  check(await until(async () => !!(await state()).scripts.find(s => s.id === id).content.scenes[0].assetId), "scene background saved and approval voided", await status(id));
  await btn("Submit for review").click(); await btn("Approve").click();
  await until(async () => await status(id) === "APPROVED");
  await btn("Quick preview, 540p").click();
  await page.waitForURL(/projects/);
  let small;
  for (let i = 0; i < 150; i++) { small = (await state()).renders[0]; if (["completed", "failed"].includes(small?.status)) break; await page.waitForTimeout(1000); }
  check(small.status === "completed" && small.width === 540 && small.hasAudio, "preview render with logo, asset and narration", `${small.width}x${small.height} ${small.error || ""}`);

  // Apify import (synthetic responses)
  await page.goto(base + "/trends");
  const importUrl = page.getByLabel("Public profile or Reel URL to import");
  const importNow = async url => { await importUrl.fill(url); await btn("Import").click(); };
  const job = async () => (await state()).imports[0];
  await importNow("https://www.instagram.com/slow_cafe/");
  check(await until(() => page.getByRole("button", { name: "Importing…" }).isVisible()), "import shows loading");
  check(await until(() => page.getByText("Imported.", { exact: true }).isVisible()), "profile import succeeds", (await job()).message);
  check(await page.getByText("Synthetic Apify test data").first().isVisible(), "synthetic data is labelled");
  await importNow("https://www.instagram.com/private_cafe/");
  check(await until(() => page.getByText("This account is private").isVisible()), "private account shows failure");
  await importNow("https://www.instagram.com/reel/THINabc123/");
  check(await until(() => page.getByText("Insufficient data.", { exact: true }).isVisible()), "insufficient data state");
  await importNow("https://example.com/x");
  check(await until(() => page.getByText("Enter a valid Instagram").first().isVisible()), "import rejects invalid URL");
  const own = page.getByLabel(/Your topic, inspired by/).first();
  await own.fill("Our weekday offer");
  await own.press("Enter");
  await page.waitForURL(/\/studio\/\w+/);
  check((await state()).scripts[0].topic === "Our weekday offer", "script uses the user's topic, not the source caption");
  check(!JSON.stringify(await state()).includes("leak-canary-token") && !(await page.content()).includes("leak-canary-token"), "token never reaches the client");
  await page.goto(base + "/");
  check(await until(() => page.getByText("Synthetic import").first().isVisible()), "dashboard lists imported profile");
  await page.screenshot({ path: `${shots}/overview-imported.png`, fullPage: true });

  // 8: layout on desktop and mobile
  for (const [label, size] of [["desktop", { width: 1366, height: 900 }], ["mobile", { width: 375, height: 812 }]]) {
    await page.setViewportSize(size);
    for (const [name, url] of [["overview", "/"], ["trends", "/trends"], ["studio", "/studio"], ["editor", `/studio/${id}`], ["projects", "/projects"], ["settings", "/settings"]]) {
      await page.goto(base + url);
      await page.locator("h1").waitFor();
      await page.waitForTimeout(250);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(over <= 0, `8 ${label} ${name} no horizontal overflow`, over > 0 ? `(${over}px)` : "");
      await page.screenshot({ path: `${shots}/${label}-${name}.png`, fullPage: true });
    }
  }
  check(consoleErrors.length === 0, "no uncaught page errors", consoleErrors.join("; "));

  // accounts and roles
  const password = "e2e-password-123";
  await stop(); // only one program may change the data
  for (const role of ["editor", "approver"]) execFileSync("node_modules/.bin/tsx", ["scripts/user.ts", `${role}@e2e.local`, role], { env: { ...serverEnv, USER_PASSWORD: password } });
  await start();
  check((await fetch(base + "/api/state")).status === 401, "API closed once accounts exist");
  check((await fetch(`${base}/api/renders/${render.id}/file`)).status === 401, "video is private");
  const signIn = async role => {
    await page.context().clearCookies();
    await page.goto(base + "/login");
    await page.getByLabel("Email").fill(`${role}@e2e.local`);
    await page.getByLabel("Password").fill(password);
    await btn("Sign in").click();
    await page.locator("h1", { hasText: "Overview" }).waitFor();
  };
  await page.goto(base + "/studio");
  check(await until(() => page.url().endsWith("/login")), "signed-out page redirects to sign in");
  await signIn("editor");
  await page.goto(base + "/studio");
  await page.getByLabel("Topic").fill("Roles check");
  await btn("Draft script").click();
  await page.waitForURL(/\/studio\/\w+/);
  const rid = page.url().split("/").pop();
  await btn("Submit for review").click();
  check(await until(() => btn("Approve").isDisabled()), "editor cannot approve in the UI");
  const forced = await page.evaluate(async id => (await fetch(`/api/scripts/${id}/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"version":1}' })).status, rid);
  check(forced === 403, "editor cannot approve through the API", `(HTTP ${forced})`);
  await signIn("approver");
  await page.goto(`${base}/studio/${rid}`);
  await btn("Approve").click();
  const session = (await page.context().cookies()).map(c => `${c.name}=${c.value}`).join("; ");
  const authed = async () => (await fetch(base + "/api/state", { headers: { cookie: session } })).json();
  check(await until(async () => (await authed()).scripts.find(s => s.id === rid).status === "APPROVED"), "approver approves", (await authed()).audit[0].actor);

  // 9: restart keeps data
  const before = await authed();
  await stop(); await start();
  const later = await authed();
  const file = await fetch(`${base}/api/renders/${render.id}/file`, { headers: { range: "bytes=0-99", cookie: session } });
  check(later.scripts.length === before.scripts.length && later.renders.length === before.renders.length && later.renders.every(r => r.status === "completed") && file.status === 206, "9 data, session and video survive a restart");
} catch (e) {
  check(false, "test run crashed", e.message);
} finally {
  await browser.close(); await stop();
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED", "screenshots:", shots);
process.exit(failures ? 1 : 0);
