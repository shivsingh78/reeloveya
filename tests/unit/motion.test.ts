/** Movement: the page that is filmed, the formula behind live playback and the camera filter must all say the same. */
import "../block-external.mjs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { env, tempData } from "./helpers";
const dir = tempData("motion"); env({}); process.env.REELOVEYA_DATA_DIR = dir;
const { cameraAt, CURVES, divide, ease, EASE_JS, moveAt, REVEALS, shownAt, smear } = await import("../../lib/edit/motion");
const { sceneHtml, stage } = await import("../../lib/edit/scene-markup");
const { clipFilter, shutter, zoomFilter } = await import("../../lib/edit/render");
const { heldAt } = await import("../../lib/edit/timeline");
const { lutFile, parseLut, inFilter } = await import("../../lib/edit/lut");
const { floorOf, quieter } = await import("../../lib/edit/soundtrack");
const { ffmpegPath } = await import("../../lib/render/probe");
const ff = (...a: string[]) => execFileSync(ffmpegPath(), ["-v", "error", "-y", ...a], { maxBuffer: 1 << 28 }), near = (a: number, b: number, by: number, why = "") => assert.ok(Math.abs(a - b) <= by, `${why}: ${a} for ${b}`);
const size = { width: 540, height: 960 };
let browser: Browser, page: Page;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") }); page = await browser.newPage({ viewport: size }); });
after(async () => { await browser?.close(); rmSync(dir, { recursive: true, force: true }); });

test("curves: as in CSS, the old zoom is one of them, and the page has the same formula", () => {
  near(ease([0.25, 0.1, 0.25, 1], 0.5), 0.8024, 0.0005, "CSS ease"); near(ease(CURVES.in, 0.5), 0.3154, 0.0005, "ease-in"); assert.ok(ease(CURVES.overshoot, 0.6) > 1.05, "overshoot goes beyond");
  const js = new Function(`${EASE_JS}return Z`)();
  for (let u = 0; u <= 1; u += 0.05) { near(ease(CURVES.smooth, u), u * u * (3 - 2 * u), 1e-6, "smooth"); near(ease(CURVES.linear, u), u, 1e-6, "linear"); for (const c of Object.values(CURVES)) near(js(...c, 0, 1)(u), ease(c, u), 1e-9, "page"); }
  near(js(...CURVES.in, 0.2, 0.8)(0.5), ease(CURVES.in, 0.5), 1e-9, "midway");
  for (const c of [CURVES.in, CURVES.inOut, CURVES.overshoot, [0.8, -0.4, 0.2, 1.3] as [number, number, number, number]]) for (const cut of [0.2, 0.55, 0.9]) {
    const [a, b] = divide(c, cut), v = ease(c, cut);
    for (const u of [0.1, 0.5, 0.8]) { near(v * ease(a, u), ease(c, cut * u), 0.002, "first half"); near(v + (1 - v) * ease(b, u), ease(c, cut + (1 - cut) * u), 0.002, "second half"); }
  }
});

const picture = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>').toString("base64");
const clip = (id: string, start: number, end: number): any => ({ id, mediaId: "m", start, end, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [], scene: { template: "talk", layout: "full", reason: "" } });
/** Draws a layer over two clips, divided at 1 s, and reads it back at a moment. */
async function open(e: any) {
  const plan: any = { captions: { enabled: false, position: "bottom", size: "medium" } }, pictures = { b: { src: picture, width: 200, height: 100 } };
  const { html } = sceneHtml([{ clip: clip("c1", 0, 1), plan, assets: [], overlays: [{ element: e, from: 0, to: e.seconds }], pictures }, { clip: clip("c2", 1, 3), plan, assets: [], overlays: [{ element: e, from: -1, to: e.seconds - 1 }], pictures }], size);
  await page.goto("about:blank"); // a fresh page, or its second script cannot start
  await page.setContent(html.replace('<script src="gsap.min.js"></script>', () => `<script>${readFileSync("node_modules/gsap/dist/gsap.min.js", "utf8").replaceAll("</script", "<\\/script")}</script>`).replace(/@font-face\{[^}]*\}/g, ""));
  return (t: number) => page.evaluate(t => {
    (window as any).__timelines.main.seek(Math.max(t, 0.001), false); // as the canvas does
    const on = [...document.querySelectorAll<HTMLElement>("[data-layer]")].filter(x => getComputedStyle(x).visibility !== "hidden");
    if (on.length !== 1) return { on: on.length } as any;
    const b = on[0].querySelector("img")!.parentElement!.getBoundingClientRect();
    let opacity = 1, blur = "", clip = "none"; for (let n: HTMLElement | null = on[0].querySelector("img"); n && n.id !== "stage"; n = n.parentElement) { const s = getComputedStyle(n); opacity *= Number(s.opacity); if (s.filter.startsWith("blur")) blur = s.filter; if (s.clipPath !== "none") clip = s.clipPath; }
    return { on: 1, cx: b.left + b.width / 2, cy: b.top + b.height / 2, w: b.width, h: b.height, opacity, blur, clip, smear: on[0].querySelector("feGaussianBlur")?.getAttribute("stdDeviation") };
  }, t);
}
const base = { id: "e1", kind: "image", clip: "c1", at: 0, seconds: 2, x: 0.4, y: 0.5, width: 0.4, asset: "b" };
async function agree(e: any) {
  const see = await open(e), w0 = e.width * size.width, h0 = w0 / 2;
  // Forwards and back again: the order in which moments are asked for must not matter.
  for (const t of [0.001, 0.1, 0.3, 0.7, 0.967, 1, 1.2, 1.5, 1.8, 1.933, 1.2, 0.1, 0.001]) {
    const p = moveAt(e, t), q = shownAt(e, t), s = await see(t), a = (p.rotation * Math.PI) / 180, k = p.scale * q.scale, where = `${JSON.stringify(e.enter ?? e.exit ?? e.moves)} at ${t}`;
    assert.equal(s.on, 1, where);
    near(s.cx, (p.x + q.dx) * size.width, 0.3, `x ${where}`); near(s.cy, (p.y + q.dy) * size.height, 0.3, `y ${where}`);
    near(s.w, k * (w0 * Math.abs(Math.cos(a)) + h0 * Math.abs(Math.sin(a))), 0.5, `width ${where}`);
    near(s.opacity, Math.max(0, Math.min(1, p.opacity * q.opacity)), 0.01, `opacity ${where}`);
    if (q.inset && s.clip !== "none") near(Number(/inset\((?:-?[\d.]+%? )?(-?[\d.]+)%/.exec(s.clip)?.[1] ?? NaN), q.inset[q.inset[0] === q.inset[1] ? 0 : q.inset[0] > q.inset[1] ? 1 : 1] * 100, e.enter?.kind === "wipe" || e.exit?.kind === "wipe" ? 0.2 : 200, `uncovered ${where}`);
    if (q.circle !== undefined) near(Number(/circle\(([\d.]+)%/.exec(s.clip)?.[1]), Math.max(0, q.circle) * 75, 0.2, `circle ${where}`);
  }
}
test("every entrance and exit: the page agrees with the formula at 13 moments, also across a cut", { timeout: 60_000 }, async () => {
  for (const kind of Object.keys(REVEALS) as (keyof typeof REVEALS)[]) { await agree({ ...base, enter: { kind, seconds: 0.5 } }); await agree({ ...base, exit: { kind, seconds: 1.3, ease: "inOut" } }); }
  await agree({ ...base, enter: { kind: "left", seconds: 1.2, ease: [0.8, -0.4, 0.2, 1.3] }, exit: { kind: "bottom", seconds: 0.4 }, rotation: 20 });
});
test("positions with curves, turning and fading agree too", { timeout: 60_000 }, async () => {
  await agree({ ...base, moves: [{ at: 0.2, x: 0.2, y: 0.3, scale: 1 }, { at: 1.4, x: 0.8, y: 0.6, scale: 1.8, rotation: 90, opacity: 0.3, ease: "overshoot" }, { at: 1.9, x: 0.5, y: 0.5, scale: 0.5, rotation: -45, ease: "in" }] });
  await agree({ ...base, rotation: 30, opacity: 0.6, moves: [{ at: 0, x: 0.2, y: 0.3, scale: 1, ease: "out" }, { at: 0.5, x: 0.7, y: 0.3, scale: 2, ease: "smooth" }] });
  await agree({ ...base, moves: [{ at: 0.5, x: 0.2, y: 0.3, scale: 1 }, { at: 1.5, x: 0.7, y: 0.3, scale: 2 }] });
});
test("a smear is there while something moves and gone when it rests", async () => {
  const e: any = { ...base, blur: 0.5, moves: [{ at: 0.5, x: 0.4, y: 0.5, scale: 1 }, { at: 1.1, x: 0.9, y: 0.5, scale: 1, ease: "inOut" }] }, see = await open(e), k = stage(size).k;
  assert.equal((await see(0.3)).smear, "0 0"); assert.equal((await see(1.5)).smear, "0 0");
  const [x, y] = (await see(0.8)).smear.split(" ").map(Number), want = smear(e, 0.8, 0.5, 30);
  near(x * k, want[0] * size.width, 0.05, "sideways"); assert.equal(y, 0); assert.ok(x * k > 2, String(x * k));
});

test("the camera filter follows the same curve, and its smear lies around the same place", { timeout: 60_000 }, () => {
  const c: any = { ...clip("c1", 0, 2), keyframes: [{ at: 0.3, scale: 1, x: 0.2, y: 0.5 }, { at: 1, scale: 2, x: 0.2, y: 0.5, ease: "overshoot" }, { at: 1.6, scale: 1.3, x: 0.9, y: 0.5, ease: [0.7, 0, 0.3, 1] }] };
  // A white bar on black: where its edge lies tells scale and place.
  const edges = (k: any, blur?: any, still?: any) => { const raw = ff("-f", "lavfi", "-i", "color=black:s=400x400:r=30:d=2,drawbox=x=200:y=0:w=200:h=400:c=white:t=fill", "-vf", `${zoomFilter(k, 400, 400, 2, blur)},format=gray,crop=400:2:0:200`, ...(still ? ["-frames:v", "1"] : []), "-f", "rawvideo", "-"); return Array.from({ length: raw.length / 800 }, (_, f) => { let dark = 0; for (let x = 0; x < 400; x++) dark += (255 - raw[f * 800 + x]) / 255; return dark; }); };
  const edge = (t: number) => { const p = cameraAt(c.keyframes, t); return Math.max(0, Math.min(400, (200 - (400 - 400 / p.scale) * p.x) * p.scale)); }, plain = edges(c), soft = edges(c, { amount: 0.5 });
  assert.equal(plain.length, 60); assert.equal(soft.length, 60);
  for (let f = 0; f < 60; f++) { near(plain[f], edge(f / 30), 1.3, `frame ${f}`); near(soft[f], [-1, 0, 1, 2].reduce((n, d) => n + edge((f + d / 8) / 30), 0) / 4, 1.5, `smeared frame ${f}`); }
  for (const t of [0.5, 0.8, 1.3]) { const s = heldAt(c, t); near(edges(s, undefined, true)[0], edge(t), 1.3, `still ${t}`); s.keyframes = [shutter(0.5).from, shutter(0.5).to].map(d => ({ at: t + d / 30, ...cameraAt(c.keyframes, t + d / 30) })); near(edges(s, { amount: 0.5, still: true }, true)[0], soft[Math.round(t * 30)], 1.5, `smeared still ${t}`); }
});

test("colour tables: only numbers pass, part strength lies between, and odd paths work", () => {
  const cube = (f: (r: number, g: number, b: number) => number[], n = 5) => { const o = [`TITLE "x"`, `LUT_3D_SIZE ${n}`]; for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) o.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).join(" ")); return o.join("\r\n"); };
  for (const [text, why] of [["", /missing/], ["LUT_1D_SIZE 4\n0 0 0", /one-dimensional/], ["LUT_3D_SIZE 2\n0 0 0", /missing/], ["LUT_3D_SIZE 900", /2 to 65/], [cube(() => [0, 0, 0]) + "\n0 0 0", /too many/], ["LUT_3D_SIZE 2\n0 0 nan", /three numbers/], ["#EXTM3U\nfile:///etc/passwd", /do not belong/]] as const) assert.throws(() => parseLut(text), why);
  const odd = path.join(dir, "it's a: test साम"), file = path.join(odd, "a.cube"); mkdirSync(odd, { recursive: true });
  writeFileSync(file, cube((r, g, b) => [b, g, r]));
  const color = (strength: number) => [...ff("-f", "lavfi", "-i", "color=0xC83214:s=64x64:r=30:d=0.1,format=gbrp", "-vf", `lut3d=file=${inFilter(lutFile(file, `s${strength}`, strength, odd))}:interp=tetrahedral,format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-").subarray(0, 3)];
  color(1).forEach((v, i) => near(v, [20, 50, 200][i], 2, "swapped")); color(0.5).forEach((v, i) => near(v, [110, 50, 110][i], 2, "halfway"));
  assert.match(clipFilter(clip("c1", 0, 1), size, 0, "warm", { lut: file }).video, /colorbalance.*lut3d/);
});

test("noise reduction takes the hiss, keeps the voice and does not shift it", () => {
  // Bursts of a tone with harmonics over steady hiss.
  const make = (filter: string) => { const b = ff("-f", "lavfi", "-i", "aevalsrc='(0.25*sin(2*PI*220*t)+0.12*sin(2*PI*660*t))*lt(mod(t,1),0.6)+0.006*(random(0)*2-1)':s=48000:d=8", "-af", filter, ...(filter.includes("stereo") ? [] : ["-ac", "1"]), "-f", "s16le", "-"); return new Int16Array(new Uint8Array(b).buffer); };
  const level = (x: Int16Array, from: number, to: number) => { let e = 0; for (let i = Math.round(from * 48000); i < to * 48000; i++) e += x[i] ** 2; return 10 * Math.log10(e / ((to - from) * 48000) + 1e-9); };
  const raw = make("anull"), drop: number[] = [];
  for (const how of ["light", "strong"] as const) {
    const out = make(quieter(how, floorOf(make("aformat=channel_layouts=stereo"))!)); near(out.length, raw.length, 48, "length");
    drop.push(level(raw, 6.7, 6.95) - level(out, 6.7, 6.95)); near(level(out, 6.1, 6.5), level(raw, 6.1, 6.5), 1, `voice, ${how}`);
    const onset = (x: Int16Array) => { for (let i = 6 * 48000 - 2400; i < 6 * 48000 + 4800; i++) if (Math.abs(x[i]) > 3000) return i; return -1; };
    near(onset(out), onset(raw), 240, `onset, ${how}`);
  }
  assert.ok(drop[0] > 9 && drop[1] > 18, `hiss down by ${drop.map(d => d.toFixed(1))} dB`);
});
