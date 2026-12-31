/** Draws every scene template in a real browser and measures it: no text over other text, nothing outside its panel,
 *  and no panel that is empty after 0.4 s. Skipped where Chrome is not installed. */
import "../block-external.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { PANEL, sceneHtml } from "../../lib/edit/compose";
import { LAYOUTS, TEMPLATES } from "../../lib/edit/types";

const chrome = process.env.CHROME_PATH || path.join(os.homedir(), ".local/bin/google-chrome");
const TEXTS = {
  short: { title: "Soil check", items: ["Water", "Sunlight", "Soil", "Pot"] },
  long: { title: "Complete morning plant watering and soil care routine", items: ["Water every plant slowly now", "Move pots towards the sunlight", "Extraordinarily dry potting mix", "Refill the compost containers"] },
};
const SECONDS = 4;
const fonts = [500, 700, 800].flatMap(w => ["latin", "devanagari"].map(set => `poppins-${set}-${w}-normal.woff2`));

function cases() {
  const out: { name: string; clip: any; plan: any }[] = [];
  for (const template of TEMPLATES) for (const layout of LAYOUTS) for (const position of ["top", "middle", "bottom"] as const) for (const [length, text] of Object.entries(TEXTS)) {
    // Combinations no part of the app produces: these templates float over the speaker.
    if (["talk", "hook", "strike", "flow", "channels", "callout", "lowerthird"].includes(template) !== (layout === "full")) continue;
    const items = (template === "compare" ? text.items.slice(0, 2) : template === "lowerthird" ? text.items.slice(0, 1) : template === "chat" ? text.items.slice(0, 2) : text.items)
      .map((t, i, all) => ({ text: t, at: 1.5 + (2 * i) / all.length })); // nothing is said in the first 1.5 s
    out.push({
      name: `${template}/${layout}/${position}/${length}`,
      clip: { id: "c1", mediaId: "m", start: 0, end: SECONDS, framing: "crop", cropX: 0.5, zoom: "none", transition: { type: "cut", duration: 0 }, captions: [{ start: 0, end: SECONDS, text: "एक छोटी caption line" }],
        scene: { template, layout, title: text.title, items, value: 1_000_000, reason: "" } },
      plan: { captions: { enabled: true, position, size: length === "long" ? "large" : "medium" }, brand: "Green Leaf" },
    });
  }
  return out;
}

test("no template writes text over other text, leaves its panel, or shows an empty panel", { skip: existsSync(chrome) ? false : "Chrome is not installed" }, async () => {
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const all = cases(), page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const { html } = sceneHtml(all.map(c => ({ clip: c.clip, plan: c.plan, assets: [], out: "" })), { width: 1080, height: 1920 });
    let file = html.replace('<script src="gsap.min.js"></script>', () => `<script>${readFileSync("node_modules/gsap/dist/gsap.min.js", "utf8")}</script>`);
    for (const f of fonts) file = file.replaceAll(`fonts/${f}`, `data:font/woff2;base64,${readFileSync(path.join("node_modules/@fontsource/poppins/files", f)).toString("base64")}`);
    const local = path.join(mkdtempSync(path.join(os.tmpdir(), "rv-layout-")), "index.html");
    writeFileSync(local, file);
    await page.addInitScript("globalThis.__name = f => f"); // the test runner names functions with a helper the page lacks
    await page.goto(`file://${local}`);
    await page.evaluate(() => Promise.all([500, 700, 800].map(w => document.fonts.load(`${w} 40px RV`, "aक"))));
    const found = await page.evaluate(({ names, seconds, panel }) => {
      const timeline = (window as any).__timelines.main, problems: string[] = [];
      const visible = (e: Element) => { let o = 1; for (let n: Element | null = e; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.visibility === "hidden" || s.display === "none") return 0; o *= Number(s.opacity); } return o; };
      const seen = () => {
        const out: { text: string; r: DOMRect; opacity: number; cap: boolean }[] = [], walk = document.createTreeWalker(document.getElementById("stage")!, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const parent = n.parentElement!, opacity = n.textContent!.trim() ? visible(parent) : 0;
          if (!opacity) continue;
          const range = document.createRange(); range.selectNodeContents(n);
          // The glyphs themselves, without the space above and below a line.
          for (const q of range.getClientRects()) out.push({ text: n.textContent!.trim(), r: new DOMRect(q.x, q.y + q.height * 0.18, q.width, q.height * 0.64), opacity, cap: !!parent.closest(".cap") });
        }
        return out;
      };
      names.forEach((name, i) => {
        for (const at of [0.4, 2, seconds - 0.1]) {
          timeline.seek(i * seconds + at);
          const items = seen(), hits = new Set<string>();
          for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
            const p = items[a].r, q = items[b].r, w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
            if (w > 2 && h > 2) hits.add(`"${items[a].text}" over "${items[b].text}"`);
          }
          for (const x of items) if (x.r.left < -1 || x.r.right > 1081 || (name.includes("/split/") && !x.cap && x.r.bottom > 1920 * panel + 1)) hits.add(`"${x.text}" is cut off`);
          if (at === 0.4 && !name.startsWith("talk") && !name.startsWith("broll") && !name.startsWith("previous") && !items.some(x => !x.cap && x.text !== "Green Leaf" && !/^Sample|^0$/.test(x.text) && x.opacity >= 0.3) && !name.includes("/full/")) hits.add("empty panel");
          for (const h of hits) problems.push(`${name} at ${at} s: ${h}`);
        }
      });
      return problems;
    }, { names: all.map(c => c.name), seconds: SECONDS, panel: PANEL });
    if (process.env.SHOW_LAYOUT) console.log(`${all.length} cases, ${new Set(found.map(f => f.split(" at ")[0])).size} with problems\n${found.join("\n")}`);
    assert.deepEqual(found, []);
  } finally { await browser.close(); }
});
