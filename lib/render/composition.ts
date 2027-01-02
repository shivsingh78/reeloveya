import { FILM_POLICY } from "./policy.ts";
import type { Beat } from "../timing.ts";
import type { ScriptContent, Settings } from "../types.ts";

export const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const FONTS = {
  noto: { pkg: "noto-sans-devanagari", label: "Noto Sans" },
  poppins: { pkg: "poppins", label: "Poppins" },
} as const;
export const fontFiles = (font: keyof typeof FONTS) => ["devanagari-500", "devanagari-800", "latin-500", "latin-800"].map(x => `${FONTS[font].pkg}-${x}-normal.woff2`);
const words = (s: string, cls: string) => s.split(/\s+/).map(w => `<span class="${cls}">${esc(w)}</span>`).join(" ");

export interface Media {
  visuals?: ({ kind: "image" | "video"; src: string } | undefined)[]; // per beat
  audio?: { src: string; start: number; duration: number }[];
  logo?: string; total: number;
}

/** Builds a self-contained 1080x1920 HyperFrames composition. All user text is escaped; file names are ours. */
export function compositionHtml(c: ScriptContent, settings: Settings, list: Beat[], media: Media): string {
  const font = FONTS[settings.font] ? settings.font : "noto";
  const face = (w: number, set: string, range: string) =>
    `@font-face{font-family:'RV';font-weight:${w};src:url('fonts/${FONTS[font].pkg}-${set}-${w}-normal.woff2') format('woff2');unicode-range:${range}}`;
  const accent = /^#[0-9a-f]{6}$/i.test(settings.accent) ? settings.accent : "#8b7cf6";
  const captions = settings.captions;
  const backgrounds = list.map((b, i) => {
    const v = media.visuals?.[i];
    if (!v) return "";
    const attrs = `id="m${i}" class="clip bg" data-start="${b.start}" data-duration="${b.duration}" data-track-index="0" src="${esc(v.src)}"`;
    return v.kind === "video" ? `<video ${attrs} muted playsinline></video>` : `<img ${attrs} alt="">`;
  }).join("\n");
  // Titles that number themselves ("1. ...") replace the automatic scene numbers.
  const numbered = list.some(b => b.kind === "scene" && /^\d+\./.test(b.title));
  const clips = list.map((b, i) => {
    const kicker = b.kind === "cta" ? esc(settings.handle) : b.kind === "hook" || numbered ? "" : String(i).padStart(2, "0");
    return `<section id="b${i}" class="clip beat ${b.kind}${media.visuals?.[i] ? " over" : ""}" data-start="${b.start}" data-duration="${b.duration}" data-track-index="1">
  <div class="glow"></div>
  <div class="box">${kicker ? `<div class="kicker">${kicker}</div>` : ""}
    <h1${b.title.length > 60 ? ' class="long"' : ""}>${words(b.title, "w")}</h1><div class="rule"></div>
    ${b.narration && captions !== "off" ? `<p>${words(b.narration, "n")}</p>` : ""}
  </div></section>`;
  }).join("\n");
  const anim = list.map((b, i) => `
  tl.fromTo("#b${i} .glow",{scale:.7,opacity:0},{scale:1.15,opacity:1,duration:${b.duration},ease:"none"},${b.start});
  ${media.visuals?.[i]?.kind === "image" ? `tl.fromTo("#m${i}",{scale:1},{scale:1.09,duration:${b.duration},ease:"none"},${b.start});` : ""}
  ${b.kind === "hook" || (numbered && b.kind === "scene") ? "" : `tl.fromTo("#b${i} .kicker",{x:-60,opacity:0},{x:0,opacity:1,duration:.3},${b.start});`}
  // The opening line is visible on the first frame: it slides but does not fade.
  tl.fromTo("#b${i} h1 .w",{y:${i ? 70 : 24},opacity:${i ? 0 : 1}},{y:0,opacity:1,duration:.35,stagger:${Math.min(0.08, (b.duration * 0.3) / b.title.split(/\s+/).length).toFixed(3)},ease:"back.out(1.6)"},${b.start});
  ${i < list.length - 1 ? `tl.to("#b${i} .box",{opacity:0,duration:.18},${(b.start + b.duration - 0.18).toFixed(2)});` : ""}
  tl.fromTo("#b${i} .rule",{scaleX:0},{scaleX:1,duration:.5,ease:"power3.out"},${b.start + 0.15});
  ${b.narration && captions === "reveal" ? `tl.fromTo("#b${i} .n",{opacity:.2},{opacity:1,duration:.12,stagger:${(((b.speech ?? b.duration * 0.75) * 0.9) / b.narration.split(/\s+/).length).toFixed(3)}},${b.start + 0.05});` : ""}`).join("");
  const audio = (media.audio ?? []).map((a, i) => `<audio id="a${i}" src="${esc(a.src)}" data-start="${a.start}" data-duration="${a.duration}" data-track-index="${2 + i}" data-volume="1"></audio>`).join("\n");

  return `<!doctype html>
<html lang="${c.language === "hindi" ? "hi" : "en"}"><head><meta charset="utf-8">${FILM_POLICY}<meta name="viewport" content="width=1080, height=1920">
<style>
${[500, 800].map(w => face(w, "devanagari", "U+0900-097F,U+200C-200D,U+20B9,U+25CC") + face(w, "latin", "U+0000-00FF,U+2000-206F")).join("\n")}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1920px;overflow:hidden;background:#111114}
body{font-family:'RV',sans-serif;color:#f4f4f6}
#root{position:relative;width:1080px;height:1920px;overflow:hidden}
.bg{position:absolute;inset:0;width:1080px;height:1920px;object-fit:cover;z-index:0}
.beat{position:absolute;inset:0;background:#111114;overflow:hidden;z-index:1}
/* Text sits high on a dark top half, so artwork or footage stays clear below it. */
.beat.over{background:linear-gradient(rgba(10,10,14,.72) 0%,rgba(10,10,14,.6) 52%,rgba(10,10,14,0) 60%)}
.beat.over .box{top:250px}
.beat.over .glow{display:none}
.glow{position:absolute;width:1300px;height:1300px;left:-110px;top:120px;border-radius:50%;background:radial-gradient(circle,${accent}38 0%,transparent 62%)}
.box{position:absolute;left:90px;right:120px;top:460px}
.kicker{font-size:44px;font-weight:800;color:${accent};margin-bottom:36px}
h1{font-size:104px;line-height:1.28;font-weight:800;overflow-wrap:anywhere}
.hook h1{font-size:112px}
h1.long,.hook h1.long{font-size:80px}
.w,.n{display:inline-block}
.rule{height:12px;width:220px;background:${accent};border-radius:6px;margin:44px 0;transform-origin:left}
p{font-size:56px;line-height:1.6;font-weight:500;color:#d6d6de;overflow-wrap:anywhere}
.chrome{position:absolute;left:90px;right:90px;z-index:5;font-weight:500;font-size:34px;color:#b4b4c0;display:flex;justify-content:space-between;align-items:center}
#top{top:100px}#bottom{bottom:150px}
#logo{max-height:90px;max-width:320px;object-fit:contain}
#track{position:absolute;left:90px;right:90px;bottom:120px;height:8px;background:#2a2a32;border-radius:4px;z-index:5}
#bar{height:100%;background:${accent};border-radius:4px;transform-origin:left}
</style></head><body>
<div id="root" data-composition-id="main" data-width="1080" data-height="1920" data-start="0" data-duration="${media.total}">
${backgrounds}
${clips}
<div id="top" class="chrome">${media.logo ? `<img id="logo" src="${esc(media.logo)}" alt="">` : `<span>${esc(settings.brandName)}</span>`}</div>
<div id="bottom" class="chrome"><span>${esc(settings.handle)}</span><span>${media.audio?.length ? "" : "Silent prototype"}</span></div>
<div id="track"><div id="bar"></div></div>
${audio}
</div>
<script src="gsap.min.js"></script>
<script>
  window.__timelines = window.__timelines || {};
  const tl = gsap.timeline({ paused: true });${anim}
  tl.fromTo("#bar",{scaleX:0},{scaleX:1,duration:${media.total},ease:"none"},0);
  window.__timelines["main"] = tl;
</script></body></html>`;
}
