/** Movement in a browser: for every entrance, exit, curve, frame and camera move, the canvas and the finished file must show the same. */
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { startMockOllama } from "./mock-ollama.mjs";

const port = Number(process.env.E2E_PORT || 3210 + Number(process.env.PART || 1)), base = `http://127.0.0.1:${port}`, root = process.cwd(), ffmpeg = "node_modules/ffmpeg-static/ffmpeg";
const data = mkdtempSync(path.join(root, ".e2e-data-")), videos = path.join(data, "videos"), shots = process.env.SHOTS || path.join(data, "shots");
for (const d of [videos, shots]) mkdirSync(d, { recursive: true });
const clip = path.join(videos, "talk.mp4"), picture = path.join(videos, "pot.png"), music = path.join(videos, "calm.mp3");
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "gradients=s=1280x720:r=30:d=10:c0=0x335577:c1=0x886644:speed=0.01:seed=7,drawgrid=w=90:h=70:t=4:c=0x182028", "-f", "lavfi", "-i", "sine=frequency=330:duration=10,volume=enable='between(t,3.4,5)':volume=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=0xff00ff:s=400x200", "-frames:v", "1", picture]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=4", "-ac", "2", music]);
execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=360x640:r=30:d=3", "-vf", "geq=lum='30+2*N':cb=128:cr=128", "-pix_fmt", "yuv420p", "-crf", "8", path.join(videos, "count.mp4")]); // brighter with every frame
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 1500 } }), errors = [];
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
  await page.goto(`${base}/editor/${id}`);
  const canvas = page.getByTestId("canvas"), slider = page.getByLabel("Moment of the video"), btn = (name, where = page) => where.getByRole("button", { name, exact: true });
  const version = async () => (await head()).version, shown = v => page.locator(`ol[aria-label="Timeline"][data-version="${v}"]`).waitFor(), ready = () => until(async () => (await canvas.getAttribute("data-ready")) === "true");
  const apply = async operations => { const r = await agent("apply_timeline_operations", { project_id: id, base_version: await version(), operations }); if (r.error) throw new Error(`refused: ${r.error}`); await shown(await version()); };
  const change = async act => { const v = await version(); await act(); if (!await until(async () => await version() === v + 1, 8)) throw new Error(`no version: ${await page.getByRole("alert").allInnerTexts()}`); await shown(v + 1); };
  const W = 540, H = 960, pixels = png => execFileSync(ffmpeg, ["-v", "error", "-i", "-", "-vf", `scale=${W}:${H}:flags=area,format=rgb24`, "-f", "rawvideo", "-"], { input: png, maxBuffer: 1 << 26 });
  let file;
  const render = async () => { const v = await version(); await btn("Render Preview").click(); const job = async () => (await detail()).jobs.find(j => j.kind === "preview" && j.planVersion === v && ["completed", "failed"].includes(j.status)); if (!await until(job, 150)) throw new Error("not rendered"); const j = await job(); if (j.status === "failed") throw new Error(j.error); file = path.join(data, `v${v}.mp4`); writeFileSync(file, await (await context.request.get(`${api}/jobs/${j.id}/file`)).body()); return j.ms; };
  const pair = async frame => {
    await slider.fill(String(frame / 30)); await page.waitForTimeout(200); await ready(); await page.waitForTimeout(150);
    return [pixels(await canvas.screenshot()), execFileSync(ffmpeg, ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${frame}),format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"], { maxBuffer: 1 << 26 })];
  };
  /** Where the magenta picture is: edges where at least half of a row or column of it is covered, and how much of the frame it fills. */
  const find = b => { let area = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3, m = Math.min(b[i], b[i + 2]) - b[i + 1]; if (m > 10) area += Math.min(1, m / 255); if (m > 110) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } } return { box: [x0, y0, x1, y1], area }; };
  const same = ([a, b], by = 2, soft = false) => { const p = find(a), q = find(b), off = p.area < 200 && q.area < 200 ? 0 : Math.max(...(soft ? [0, 1].map(i => Math.abs(p.box[i] + p.box[i + 2] - q.box[i] - q.box[i + 2]) / 2) : p.box.map((v, i) => Math.abs(v - q.box[i])))), side = Math.max(20, 2 * (p.box[2] - p.box[0] + p.box[3] - p.box[1])); const faint = p.box[2] < p.box[0] || q.box[2] < q.box[0];
    return faint ? { off: 0, ok: Math.abs(p.area - q.area) < Math.max(150, 0.15 * q.area), p, q } : { off, ok: off <= by && Math.abs(p.area - q.area) < Math.max(side * by / 2 + 150, 0.06 * q.area), p, q }; };
  const c1 = (await head()).clips[0], length = c1.end - c1.start, at = t => t < length ? { clip: "c1", at: +(c1.start + t).toFixed(3) } : { clip: "c2", at: +((headNow.clips[1].start) + t - length).toFixed(3) };
  let headNow = await head(); const pic = (t, seconds, more) => ({ op: "layer_add", kind: "image", picture: path.basename(picture), ...at(t), seconds, x: 0.5, y: 0.5, width: 0.4, ...more });
  if (headNow.captions.enabled) await apply([{ op: "captions", enabled: false }]);

  const clear = async () => { const all = (await head()).elements ?? []; if (all.length) await apply(all.map(e => ({ op: "layer_remove", layer: e.id }))); headNow = await head(); };
  const part = process.env.PART, first = !part || part === "1", second = !part || part === "2", third = !part || part === "3"; // the parts do not depend on each other
  // ---- every entrance and exit, one after another
  const kinds = ["fade", "pop", "rise", "focus", "left", "right", "top", "bottom", "wipe", "wipeUp", "iris"];
  if (first) {
  await apply(kinds.map((kind, i) => pic(0.1 + i * 0.75, 0.7, i % 2 ? { exit: { kind, seconds: 0.5 } } : { enter: { kind, seconds: 0.5 } })));
  await render(); let worst = {};
  for (const [i, kind] of kinds.entries()) for (const t of i % 2 ? [0.1, 0.4, 0.5, 0.6] : [0.1, 0.2, 0.35, 0.6]) { const r = same(await pair(Math.round((0.1 + i * 0.75 + t) * 30)), 2, kind === "focus"); if (!r.ok || !worst[kind] || r.off > worst[kind].off) worst[kind] = worst[kind]?.ok === false ? worst[kind] : { off: r.off, ok: r.ok, t, ...(r.ok ? {} : { p: r.p, q: r.q }) }; }
  check(Object.values(worst).every(r => r.ok), "every entrance and exit: canvas and finished file agree within 2 pixels at four moments", JSON.stringify(Object.fromEntries(Object.entries(worst).map(([k, r]) => [k, r.ok ? r.off : r]))));

  }
  // ---- paths, turning, frames and smear; one runs over the cut
  if (second) {
  const path1 = [{ at: 0, x: 0.25, y: 0.3, scale: 1 }, { at: 1, x: 0.7, y: 0.6, scale: 1.6, rotation: 40, ease: "overshoot" }, { at: 1.9, x: 0.3, y: 0.7, scale: 0.7, rotation: -20, opacity: 0.9, ease: [0.7, 0, 0.2, 1] }];
  await apply([pic(0.2, 1, { mask: "circle", width: 0.5, enter: { kind: "pop", seconds: 0.4 } }), pic(1.3, 1, { mask: "round", width: 0.5, moves: [{ at: 0, x: 0.2, y: 0.5, scale: 1 }, { at: 0.9, x: 0.8, y: 0.5, scale: 1, ease: "inOut" }] }), pic(length - 1, 2, { moves: path1 }), pic(length + 1.3, 1, { motion_blur: 1, moves: [{ at: 0.1, x: 0.25, y: 0.5, scale: 1 }, { at: 0.6, x: 0.75, y: 0.5, scale: 1, ease: "inOut" }] })]);
  await render(); const offs = [];
  for (const t of [0.35, 0.8, 1.6, 1.9, length - 0.7, length - 0.3, length - 1 / 30, length, length + 0.5, length + 0.8, length + 1.35, length + 1.65, length + 2.2]) { const r = same(await pair(Math.round(t * 30)), 2, t > length + 1.3); /* a smeared edge is 40 pixels wide, so its middle counts */ offs.push([+t.toFixed(2), r.off, r.ok, ...(r.ok ? [] : [r.p, r.q])]); }
  check(offs.every(o => o[2]), "circles, round corners, turns, curves, smear and a path over a cut agree within 2 pixels", JSON.stringify(offs.map(o => o[2] ? o[1] : o)));

  // ---- the camera, with and without smear: the whole picture is compared, moved by up to 3 pixels to find the best fit
  const fit = ([a, b]) => { const luma = (p, x, y) => { const i = (y * W + x) * 3; return 0.3 * p[i] + 0.6 * p[i + 1] + 0.1 * p[i + 2]; }; let best = [1e9]; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { let d = 0, n = 0; for (let y = 10; y < H - 10; y += 3) for (let x = 10; x < W - 10; x += 3) { d += Math.abs(luma(a, x, y) - luma(b, x + dx, y + dy)); n++; } if (d / n < best[0] - 1e-9) best = [d / n, dx, dy]; } return { moved: Math.max(Math.abs(best[1]), Math.abs(best[2])), rest: +best[0].toFixed(2) }; };
  await clear();
  await apply([{ op: "zoom_keyframes", clip: "c1", keyframes: [{ at: c1.start + 0.3, scale: 1, x: 0.3, y: 0.4 }, { at: c1.start + 1, scale: 1.6, x: 0.3, y: 0.4, ease: "overshoot" }, { at: c1.start + 2, scale: 1.2, x: 0.7, y: 0.6 }] }]);
  const moments = [0.1, 0.5, 0.8, 1.2, 1.6, 2.4], sharp = await render(), plain = []; for (const t of moments) plain.push(fit(await pair(Math.round(t * 30))));
  check(plain.every(r => r.moved <= 2 && r.rest < 6), "a zoom along curves agrees", JSON.stringify(plain.map(r => [r.moved, r.rest])));
  await apply([{ op: "camera_blur", amount: 0.5 }]); const soft = await render(), smeared = []; for (const t of moments) smeared.push(fit(await pair(Math.round(t * 30))));
  check(smeared.every(r => r.moved <= 2 && r.rest < 6), "and with a smear", `${JSON.stringify(smeared.map(r => [r.moved, r.rest]))}; rendered in ${sharp} ms without and ${soft} ms with it`);

  }
  if (first) {
  // ---- a colour table, by hand
  await clear();
  const cube = ["LUT_3D_SIZE 2"]; for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) cube.push(`${b} ${g} ${r}`); // red and blue change places
  writeFileSync(path.join(videos, "swap.cube"), cube.join("\n")); writeFileSync(path.join(videos, "bad.cube"), "#EXTM3U\nhttp://example.test/x\n");
  await page.getByLabel("I have the right to use").check(); await page.getByLabel("Import as").selectOption("lut");
  await page.getByTestId("import").setInputFiles(path.join(videos, "bad.cube")); check(await until(async () => (await page.locator("body").innerText()).includes("not a colour table this editor can use")), "a file that is no colour table is refused, with the reason");
  await page.getByTestId("import").setInputFiles(path.join(videos, "swap.cube")); await until(() => page.locator('[data-media="swap.cube"]').isVisible());
  const was = (await pair(3))[0]; await change(() => btn("Use on the video", page.locator('[data-media="swap.cube"]')).click()); await render(); const [seen, filmed] = await pair(3), mid = (480 * W + 100) * 3;
  check(Math.abs(seen[mid] - was[mid + 2]) < 14 && Math.abs(seen[mid] - filmed[mid]) < 10 && Math.abs(seen[mid + 2] - filmed[mid + 2]) < 10, "a colour table changes the canvas and the file alike", JSON.stringify([[...was.subarray(mid, mid + 3)], [...seen.subarray(mid, mid + 3)], [...filmed.subarray(mid, mid + 3)]]));
  await page.locator('[data-tab="effects"]').click(); check(await page.getByRole("button", { name: /^swap Full/ }).getAttribute("aria-pressed") === "true", "and shows as chosen among the effects"); await change(() => page.getByRole("button", { name: /^None No table/ }).click());

  // ---- by hand: a window with the speaker, its entrance, shape and curve
  await slider.fill("0.5"); await change(() => page.getByRole("button", { name: /^Round window/ }).click()); let e = (await head()).elements.at(-1);
  check(e.kind === "video" && e.mask === "circle" && e.enter?.kind === "pop" && e.border === "#ffffff" && Math.abs(e.from - e.at) < 0.001, "the speaker is put into a round window, in step with the footage", JSON.stringify(e));
  await page.locator(`[data-layer-bar="${e.id}"] button`).first().click(); await change(() => page.getByLabel("Comes", { exact: true }).selectOption("iris")); await change(() => page.getByLabel("Shape").selectOption("round"));
  await slider.fill("1"); await change(() => btn("Add a position at this moment").click()); await change(() => page.getByLabel("How it gets there").selectOption("overshoot")); e = (await head()).elements.at(-1);
  check(e.enter.kind === "iris" && e.mask === "round" && e.moves[0].ease === "overshoot", "entrance, shape and curve are set in the properties", JSON.stringify(e));
  await slider.fill("2"); await ready(); await page.screenshot({ path: `${shots}/motion.png` });
  await change(() => btn("Undo").click()); check((await head()).elements.at(-1).moves[0].ease === undefined, "and undone");

  const r = await agent("apply_timeline_operations", { project_id: id, base_version: await version(), operations: [{ op: "layer_edit", layer: e.id, enter: { kind: "pop", seconds: 3 }, exit: { kind: "fade", seconds: 3 }, seconds: 2 }] });
  check(r.status === 422 && /too short for its entrance and exit/.test(r.error), "an AI app is told when an entrance does not fit", r.error);
  }
  if (third) {
  // ---- every motion graphic: the canvas against the finished file, eight at a time
  const { GRAPHICS } = await import("../lib/edit/templates.ts"), ids = Object.keys(GRAPHICS), far = []; let off = 0;
  // Blocks of 3 by 3 pixels: the canvas is a scaled screenshot, so letter edges differ in sharpness, but nothing may sit elsewhere.
  const differ = ([a, b], shift = 0) => { let n = 0, all = 0; for (let y = 0; y < H - 3; y += 3) for (let x = 0; x < W - 6; x += 3, all++) { let d = 0; for (let c = 0; c < 3; c++) { let p = 0, q = 0; for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) { p += a[((y + v) * W + x + u) * 3 + c]; q += b[((y + v) * W + x + u + shift) * 3 + c]; } d += Math.abs(p - q) / 9; } if (d > 90) n++; } return +((100 * n) / all).toFixed(2); };
  const person = async operations => { const r = await context.request.post(`${api}/timeline`, { headers: { Origin: base }, data: { base_version: await version(), operations } }); if (!r.ok()) throw new Error(`refused: ${await r.text()}`); await shown(await version()); };
  for (let from = 0; from < ids.length; from += 8) {
    await clear(); const some = ids.slice(from, from + 8);
    // As a person, in the editor: the samples hold figures that nobody in this footage says.
    await person(some.map((name, i) => { const t = GRAPHICS[name], { pictures: _, ...fields } = t.sample; return { op: "layer_add", kind: "graphic", template: name, ...at(0.1 + i * 1.05), seconds: 1, fields: { ...fields, ...(t.needs.includes("pictures") ? { pictures: ["pot.png"] } : {}) } }; }));
    await render();
    for (const [i, name] of some.entries()) for (const t of [0.3, 0.9]) { const both = await pair(Math.round((0.1 + i * 1.05 + t) * 30)), n = differ(both); far.push([name, n]); if (name === "rise" && t > 0.5) off = differ(both, 3); }
  }
  const worst = far.sort((a, b) => b[1] - a[1]).slice(0, 4);
  check(ids.length >= 20 && far.length === ids.length * 2 && worst[0][1] < 1 && off > 3, `all ${ids.length} graphics: canvas and finished file show the same at two moments`, `most different, in % of blocks: ${JSON.stringify(worst)}; the same picture moved by 3 pixels: ${off}`);
  // ---- by hand: from the gallery, then written over
  await clear(); await page.locator('[data-tab="effects"]').click(); await slider.fill("0.5");
  check(await page.locator("[data-graphic]").count() === ids.length, "the gallery offers every one of them");
  await change(() => page.locator('[data-graphic="ticks"]').click()); let e = (await head()).elements.at(-1);
  check(e.kind === "graphic" && e.template === "ticks" && e.fields.items.length === 3 && e.seconds === 4, "a graphic is added at the playhead with sample words", JSON.stringify(e));
  await page.locator(`[data-layer-bar="${e.id}"] button`).first().click();
  await change(async () => { const line = page.getByLabel("Line 1", { exact: true }); await line.fill("a phone number"); await line.press("Enter"); });
  await change(() => btn("Add a line").click()); await change(() => page.getByRole("textbox", { name: "Text", exact: true }).fill("Every order keeps").then(() => page.getByRole("textbox", { name: "Text", exact: true }).press("Enter")));
  e = (await head()).elements.at(-1); check(e.fields.items[0].text === "a phone number" && e.fields.items.length === 4 && e.fields.title === "Every order keeps", "its words are written over in the properties", JSON.stringify(e.fields));
  await slider.fill("3"); await ready(); await page.screenshot({ path: `${shots}/graphics.png` });
  const box = page.locator(`[data-box="${e.id}"]`), was = e.x;
  await box.focus(); await change(() => page.keyboard.press("ArrowLeft")); check((await head()).elements.at(-1).x < was, "and it is moved on the canvas", JSON.stringify((await head()).elements.at(-1)));
  // ---- how it moves, set by hand, and the finished file against the canvas while it springs in and leaves
  await change(() => page.getByLabel("Springs into place").check()); await change(() => page.getByLabel("Leaves again, part by part").check());
  e = (await head()).elements.at(-1); check(e.motion?.spring === true && e.motion.exit === true, "spring and exit are set in the properties", JSON.stringify(e.motion));
  await page.addStyleTag({ content: "[data-box],[data-handle],[data-rotate]{visibility:hidden}" }); // the canvas's own outlines are not part of the picture
  await render(); const moving = []; for (const t of [0.7, 0.95, 2.5, 4.15, 4.4]) { const both = await pair(Math.round(t * 30)); moving.push([t, differ(both)]); }
  check(moving.every(m => m[1] < 1), "canvas and finished file agree while it springs in, rests and leaves", JSON.stringify(moving));
  // ---- through an AI app
  const add = async o => agent("apply_timeline_operations", { project_id: id, base_version: await version(), operations: [{ op: "layer_add", kind: "graphic", ...at(5), ...o }] });
  let r = await add({ template: "odometer", fields: { value: 987654 } }); check(r.status === 422 && /987654/.test(r.error), "an AI app cannot put an unsaid figure on screen", r.error);
  r = await add({ template: "ticks", fields: { title: "number every invoice" } }); check(r.status === 422 && /needs items/.test(r.error), "and is told what a graphic lacks", r.error);
  r = await add({ template: "marker", fields: { title: "Number every invoice", subtitle: "you send" }, accent: "#ff6b57" }); await shown(await version());
  const seen = (await agent("get_timeline", { project_id: id })).layers?.find(l => l.template === "marker");
  check(!r.error && seen?.fields.subtitle === "you send" && seen.accent === "#ff6b57", "words that are said are accepted and reported back", r.error ?? JSON.stringify(seen));
  }
  check(asked() === askedBefore && started < await version(), "no model was asked"); check(!readFileSync(log, "utf8").includes("BLOCKED") && errors.length === 0, "no outside requests and no page errors", errors.join("; "));
} catch (e) { failures++; console.log("FAIL ", e.stack?.slice(0, 900)); await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: `${shots}/motion-failed.png` }).catch(() => {}); }
finally { await browser?.close(); server.kill("SIGKILL"); await mock.close(); if (!failures && !process.env.KEEP) rmSync(data, { recursive: true, force: true }); else console.log("kept", data); }
process.exit(failures ? 1 : 0);
