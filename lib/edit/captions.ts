/** Captions are drawn by HyperFrames as transparent full-frame images, one per line, then overlaid by FFmpeg.
 *  This keeps the bundled fonts and Devanagari shaping, which FFmpeg's own subtitle filter cannot load. */
import { FILM_POLICY } from "../render/policy.ts";
import { hyperframes } from "../programs.ts";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { esc, fontFiles, FONTS } from "../render/composition.ts";
import { ffmpegPath, ffprobePath, run } from "../render/probe.ts";
import type { PlanBody } from "./types.ts";

/** One picture that can be on screen. `active` marks the word being said. */
export interface Art { kind: "line" | "brand" | "callout"; text: string; words?: string[]; active?: number }

export function captionHtml(items: Art[], size: { width: number; height: number }, style: PlanBody["captions"]) {
  const font = Math.round(size.width * (style.size === "large" ? 0.082 : 0.064));
  const at = style.position === "top" ? `top:${Math.round(size.height * 0.1)}px` : style.position === "middle" ? "top:50%;transform:translateY(-50%)" : `bottom:${Math.round(size.height * 0.16)}px`;
  const face = (w: number, set: string, range: string) => `@font-face{font-family:'RV';font-weight:${w};src:url('fonts/${FONTS.noto.pkg}-${set}-${w}-normal.woff2') format('woff2');unicode-range:${range}}`;
  const total = items.length / 24;
  // Callouts sit where the captions are not.
  const calloutAt = style.position === "top" ? "bottom:18%" : "top:11%";
  const inner = (a: Art) => a.words ? a.words.map((w, i) => `<b${i === a.active ? ' class="on"' : ""}>${esc(w)}</b>`).join(" ") : esc(a.text);
  return `<!doctype html><html><head><meta charset="utf-8">${FILM_POLICY}<meta name="viewport" content="width=${size.width}, height=${size.height}"><style>
${face(800, "devanagari", "U+0900-097F,U+200C-200D,U+20B9,U+25CC")}${face(800, "latin", "U+0000-00FF,U+2000-206F")}
*{margin:0;padding:0;box-sizing:border-box}html,body{width:${size.width}px;height:${size.height}px;overflow:hidden;background:transparent}
#root{position:relative;width:${size.width}px;height:${size.height}px;font-family:'RV',sans-serif;font-weight:800}
.line{position:absolute;left:6%;right:6%;${at};text-align:center;visibility:hidden}
.line span{display:inline;font-size:${font}px;line-height:1.55;color:#fff;background:rgba(12,12,16,.78);padding:.12em .36em;border-radius:.24em;box-decoration-break:clone;-webkit-box-decoration-break:clone;overflow-wrap:anywhere}
.line b{font-weight:800}.line b.on{color:#ffd54a}
.line.brand{left:5%;right:auto;top:4%;bottom:auto;transform:none}.line.brand span{font-size:${Math.round(font * 0.6)}px;background:rgba(12,12,16,.55)}
.line.callout{left:8%;right:8%;top:auto;bottom:auto;transform:none;${calloutAt}}.line.callout span{font-size:${Math.round(font * 1.35)}px;color:#141418;background:#ffd54a}
</style></head><body><div id="root" data-composition-id="main" data-width="${size.width}" data-height="${size.height}" data-start="0" data-duration="${total}">
${items.map((a, i) => `<div id="l${i}" class="line ${a.kind}"><span>${inner(a)}</span></div>`).join("\n")}
</div><script src="gsap.min.js"></script><script>
window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});
for(let i=0;i<${items.length};i++){tl.set("#l"+i,{visibility:"visible"},Math.max(0,(i-0.5)/24));tl.set("#l"+i,{visibility:"hidden"},(i+0.5)/24);}
tl.to({},{duration:0},${total});window.__timelines["main"]=tl;</script></body></html>`;
}

/** Returns one transparent PNG per item, in order. */
export async function renderCaptions(items: Art[], size: { width: number; height: number }, style: PlanBody["captions"], work: string): Promise<string[]> {
  if (!items.length) return [];
  const nm = path.join(process.cwd(), "node_modules"), dir = path.join(work, "captions"), out = path.join(dir, "out");
  mkdirSync(path.join(dir, "fonts"), { recursive: true });
  for (const f of fontFiles("noto")) copyFileSync(path.join(nm, "@fontsource", FONTS.noto.pkg, "files", f), path.join(dir, "fonts", f));
  copyFileSync(path.join(nm, "gsap/dist/gsap.min.js"), path.join(dir, "gsap.min.js"));
  writeFileSync(path.join(dir, "index.html"), captionHtml(items, size, style));
  await run(...hyperframes(["render", dir, "-o", out, "--format", "png-sequence", "--fps", "24", "--workers", "1"]), {
    timeout: config().render.timeoutSec * 1000, maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, HYPERFRAMES_FFMPEG_PATH: ffmpegPath(), HYPERFRAMES_FFPROBE_PATH: ffprobePath(), DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1" },
  });
  const frames = readdirSync(out).filter(f => f.endsWith(".png")).sort();
  if (frames.length < items.length) throw new Error(`Caption rendering produced ${frames.length} of ${items.length} images`);
  return items.map((_, i) => path.join(out, frames[i]));
}
