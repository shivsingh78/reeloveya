/** The motion graphics: each is drawn by the renderer's own code, filmed in a real browser, and looked at. */
import "../block-external.mjs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
const { styled, GRAPHICS, GRAPHIC_IDS, graphicProblem, grouped, poster, readableOn } = await import("../../lib/edit/templates");
const { sceneHtml } = await import("../../lib/edit/scene-markup");

const size = { width: 540, height: 960 }, shots = process.env.SHOTS;
let browser: Browser, page: Page;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || path.join(homedir(), ".local/bin/google-chrome") }); page = await browser.newPage({ viewport: size }); });
after(async () => { await browser?.close(); });
const photo = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#7a9e7e"/><circle cx="150" cy="200" r="90" fill="#e8d5b5"/></svg>').toString("base64");
const clip = (id: string, start: number, end: number): any => ({ id, mediaId: "m", start, end, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [], scene: { template: "talk", layout: "full", reason: "" } });
const font = (set: string, w: number) => `@font-face{font-family:'RV';font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource/poppins/files/poppins-${set}-${w}-normal.woff2`).toString("base64")}) format('woff2');unicode-range:${set === "latin" ? "U+0000-00FF,U+2000-206F,U+2190-21FF" : "U+0900-097F,U+200C-200D,U+20B9,U+25CC"}}`;
const FONTS = [500, 700, 800].map(w => font("latin", w) + font("devanagari", w)).join("");

const element = (id: string, more: object = {}): any => { const t = GRAPHICS[id], { pictures, ...f } = t.sample; return { id: "e1", kind: "graphic", template: id, clip: "c1", at: 0, seconds: t.seconds, x: t.x ?? 0.5, y: t.y, width: t.width, fields: { ...f, ...(t.needs.includes("pictures") ? { pictures: ["p"] } : {}) }, ...more }; };
/** One graphic over two clips, divided at `cut`. Returns a way to look at it at a moment. */
async function open(e: any, cut = 1.3) {
  const plan: any = { captions: { enabled: false, position: "bottom", size: "medium" }, brand: "Reeloveya" }, pictures = { p: { src: photo, width: 300, height: 400 } };
  const overlay = (from: number) => [{ element: e, from, to: e.seconds + from }];
  const { html } = sceneHtml([{ clip: clip("c1", 0, cut), plan, assets: [], overlays: overlay(0), pictures }, { clip: clip("c2", cut, e.seconds + 1), plan, assets: [], overlays: overlay(-cut), pictures }], size);
  await page.goto("about:blank");
  await page.setContent(html.replace('<script src="gsap.min.js"></script>', () => `<script>${readFileSync("node_modules/gsap/dist/gsap.min.js", "utf8").replaceAll("</script", "<\\/script")}</script>`).replace(/@font-face\{[^}]*\}/g, "").replace("</style>", `${FONTS}html,body{background:#4d5263}</style>`));
  await page.evaluate(() => document.fonts.ready);
  return (t: number) => page.evaluate(t => {
    (window as any).__timelines.main.seek(Math.max(t, 0.001), false);
    const on = [...document.querySelectorAll<HTMLElement>(".seg.free")].filter(x => getComputedStyle(x).visibility !== "hidden");
    if (on.length !== 1) return { on: on.length } as any;
    // Everything that can be seen: where it is, and how it is drawn.
    const seen: string[] = [], words: [number, number, number, number, string][] = [];
    for (const n of on[0].querySelectorAll<HTMLElement>(".made *")) {
      let shown = 1; for (let x: HTMLElement | null = n; x && x !== on[0]; x = x.parentElement) shown *= Number(getComputedStyle(x).opacity);
      const r = n.getBoundingClientRect();
      if (shown >= 0.01) seen.push(`${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)},${shown.toFixed(2)},${getComputedStyle(n).strokeDashoffset}`);
      if (shown > 0.6 && !n.children.length && n.textContent!.trim() && !n.closest('[style*="overflow:hidden"],[style*="overflow: hidden"]')) words.push([r.left, r.top, r.right, r.bottom, n.textContent!]);
    }
    const made = on[0].querySelector(".made")!.getBoundingClientRect();
    return { on: 1, seen: seen.join(";"), words, made: [made.left, made.top, made.right, made.bottom] };
  }, t);
}

test("24 graphics, each with a sample that is allowed and that cannot carry markup into the page", () => {
  assert.ok(GRAPHIC_IDS.length >= 20, `${GRAPHIC_IDS.length}`);
  assert.equal(new Set(Object.values(GRAPHICS).map(t => t.name)).size, GRAPHIC_IDS.length);
  for (const id of GRAPHIC_IDS) {
    assert.equal(graphicProblem(id, element(id).fields), undefined, id);
    const hostile = '<img src=x onerror=alert(1)>"', e = element(id), f = e.fields;
    for (const k of ["title", "subtitle", "unit"]) if (f[k] !== undefined) f[k] = hostile;
    if (f.items) f.items = f.items.map((x: any) => ({ ...x, text: hostile }));
    const { html } = sceneHtml([{ clip: clip("c1", 0, 5), plan: { captions: { enabled: false } as any, brand: hostile }, assets: [], overlays: [{ element: e, from: 0, to: e.seconds }], pictures: { p: { src: photo, width: 3, height: 4 } } }], size);
    assert.ok(!html.includes("<img src=x") && !/<[a-z]+[^>]*\sonerror=/i.test(html), id);
    assert.ok(poster(id).length > 40 && !poster(id).includes("data-p="), `poster of ${id}`);
  }
  assert.match(graphicProblem("ring", {})!, /needs value/); assert.match(graphicProblem("place", { title: "a", value: 2 })!, /does not use value/); assert.match(graphicProblem("bars", { items: [{ text: "a" }, { text: "b" }] })!, /needs a value/);
  assert.match(graphicProblem("versus", { items: [{ text: "a" }] })!, /takes 2 items/); assert.match(graphicProblem("nothing", {})!, /no graphic/);
  assert.deepEqual([grouped(950), grouped(12500), grouped(12345678), grouped(-1000.5)], ["950", "12,500", "1,23,45,678", "-1,000.5"]);
  assert.equal(readableOn("#c8f04b"), "#14121f"); assert.equal(readableOn("#14121f"), "#ffffff");
});

test("each one moves, comes to rest inside the frame with its words readable, and is the same across a cut and in any order", { timeout: 120_000 }, async () => {
  const moments = [0.001, 8, 18, 33, 38, 39, 48, 66].map(f => f < 1 ? f : f / 30); // frames of the video; the cut is at frame 39
  if (shots) mkdirSync(shots, { recursive: true });
  for (const id of GRAPHIC_IDS) {
    const e = element(id), rest = e.seconds - 0.05;
    let see = await open(e);
    const first: Record<number, string> = {};
    for (const t of [...moments, rest]) { const s = await see(t); assert.equal(s.on, 1, `${id} at ${t}`); first[t] = s.seen; }
    assert.ok(first[0.001] !== first[rest], `${id} does not move`);
    for (const t of [rest, moments[5], moments[1], moments[7], moments[0], moments[2]]) { assert.equal((await see(t)).seen, first[t], `${id} at ${t} depends on the order of asking`); }
    const s = await see(rest);
    assert.ok(s.made[0] >= -1 && s.made[1] >= -1 && s.made[2] <= size.width + 1 && s.made[3] <= size.height + 1, `${id} leaves the frame: ${s.made.map(Math.round)}`);
    for (const [l, t, r, b, text] of s.words) {
      assert.ok(l >= -1 && r <= size.width + 1 && t >= -1 && b <= size.height + 1, `${id}: "${text}" leaves the frame`);
      const over = (e.width * size.width) / 20; // a price tag may hang over its card by a letter
      assert.ok(l >= s.made[0] - over && r <= s.made[2] + over, `${id}: "${text}" is wider than the graphic: ${[l, r].map(Math.round)} in ${[s.made[0], s.made[2]].map(Math.round)}`);
    }
    if (shots) writeFileSync(path.join(shots, `${id}.png`), await page.screenshot());
    // The same graphic in one clip and divided in two shows the same at every moment.
    see = await open(e, e.seconds + 0.5);
    for (const t of moments) assert.equal((await see(t)).seen, first[t], `${id} at ${t} is different when a cut runs through it`);
  }
});

test("motion settings: nothing asked changes nothing; speed, spring and a staggered exit act on every graphic", { timeout: 120_000 }, async () => {
  const turns: any[] = [{ part: "a", from: { y: "2em", opacity: 0 }, to: { y: "0em", opacity: 1 }, at: 0.4, takes: 0.4 }];
  assert.equal(styled(turns, undefined, 3), turns);
  assert.deepEqual([styled(turns, { speed: 2 }, 3)[0].at, styled(turns, { speed: 2 }, 3)[0].takes, styled(turns, { intensity: 0.5 }, 3)[0].from.y], [0.2, 0.2, "1em"]);
  assert.equal(styled(turns, { spring: true }, 3).length, 3);
  for (const id of GRAPHIC_IDS) {
    const t = GRAPHICS[id], mid = Math.round(t.seconds * 0.7 * 30) / 30, end = (Math.round(t.seconds * 30) - 1) / 30;
    let see = await open(element(id), t.seconds + 0.5);
    const plain = (await see(mid)).seen, stayed = await see(end);
    see = await open(element(id, { motion: { exit: true } }), t.seconds + 0.5);
    const rest = await see(mid), gone = await see(end);
    assert.ok(stayed.seen.length > 0, id);
    assert.equal(rest.words.length, (await (await open(element(id), t.seconds + 0.5))(mid)).words.length, `${id}: an exit changes what is shown before it`);
    assert.ok(plain.length > 0 && gone.words.length === 0, `${id}: words are left at the end: ${gone.words.map((w: any) => w[4])}`);
    // Springing and faster: the same resting picture, and the same across a cut and out of order.
    const e = element(id, { motion: { spring: true, speed: 1.5, exit: true } });
    see = await open(e); const first: string[] = [];
    const moments = [8, 38, 39, 66].map(f => f / 30);
    for (const m of moments) first.push((await see(m)).seen);
    for (const i of [2, 0, 3, 1]) assert.equal((await see(moments[i])).seen, first[i], `${id} springing depends on the order of asking`);
    see = await open(e, e.seconds + 0.5);
    for (const [i, m] of moments.entries()) assert.equal((await see(m)).seen, first[i], `${id} springing differs across a cut`);
  }
});
