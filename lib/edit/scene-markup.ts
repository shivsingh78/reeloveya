/** The pictures, captions and graphics laid over the speaker, as one HTML page. The renderer films it and the editor
 *  shows it, so both are the same by construction. Runs in a browser too: no files, no settings, nothing from Node. */
import { esc, FONTS } from "../render/composition.ts";
import { FPS, frameCount, type Overlay } from "./timeline.ts";
import type { Clip, PlanBody, SceneSpec } from "./types.ts";

/** Split layout: share of the height taken by the panel. */
export const PANEL = 0.44;
/** How visible a listed line is before it is said. */
const WAITING = 0.45;
export const THEME = { panel: "#5C0813", cream: "#FBF1E4", accent: "#C41F1F", keyword: "#FF6257", gold: "#F5DD4B", ink: "#14100F" };

/** A size at which the text takes at most `lines` lines of this width, so nothing below it is ever written over. */
export function fit(text: string, base: number, width: number, lines: number): number {
  const longest = Math.max(1, ...text.split(/\s+/).map(w => [...w].length)), all = [...text].length;
  // 0.64 em is a wide average for the bold font. Part of each line is lost where a word does not fit.
  return Math.floor(Math.min(base, width / (longest * 0.64), lines === 1 ? width / (all * 0.64) : (width * lines * 0.8) / (all * 0.64)));
}

/** Where captions go in a scene. Graphics own the middle of the frame in these layouts, so captions leave it to them. */
export const captionPlace = (scene: SceneSpec | undefined, asked: PlanBody["captions"]["position"]) =>
  scene && (scene.layout === "card" || scene.template === "lowerthird") ? "bottom" : asked;

/** What is drawn of a scene: a hidden graphic leaves the speaker alone. */
export const drawn = (c: Pick<Clip, "scene">): SceneSpec | undefined => c.scene?.hidden ? { template: "talk", layout: "full", reason: "" } : c.scene;
/** Graphics that float over the speaker and can be moved. The others fill a panel. */
export const FLOATING: readonly string[] = ["hook", "strike", "callout", "lowerthird", "flow", "channels"];

/** The page is laid out in units of which a vertical video is 1080 wide. Other shapes get the height of a 1286 square,
 *  which keeps text at a readable size; `graphics` is the scale that fits the panels, designed for 1920, into that. */
export function stage(size: { width: number; height: number }) {
  const vertical = size.width / size.height < 0.7, k = vertical ? size.width / 1080 : size.height / 1286;
  const width = vertical ? 1080 : Math.round(size.width / k), height = vertical ? 1920 : 1286;
  return { k, width, height, vertical, graphics: vertical ? 1 : height / 1920 };
}
/** Where a line of captions begins, as a share of the height. */
export function captionTop(scene: SceneSpec | undefined, captions: PlanBody["captions"], vertical = true): number {
  if (captions.y !== undefined) return captions.y;
  const place = captionPlace(scene, captions.position);
  return place === "top" ? PANEL + 40 / 1920 : place === "middle" ? 920 / 1920 : vertical ? 1390 / 1920 : 0.78;
}
export const CAPTION_SIZE = { medium: 58, large: 74 } as const;
const FAMILY = { poppins: "'RV'", noto: "'RN'" } as const;

export interface Picture { src: string; width: number; height: number }
export interface Segment { clip: Clip; plan: Pick<PlanBody, "captions" | "cta" | "brand">; assets: string[]; still?: string; out?: string; overlays?: Overlay[]; pictures?: Record<string, Picture> }

/** One picture list per segment, then markup and timeline for the whole run. Times are in output seconds. */
export function sceneHtml(segments: Segment[], size: { width: number; height: number }): { html: string; frames: number; parts: { fonts: string; css: string; body: string; js: string } } {
  const clips: string[] = [], js: string[] = [];
  let offset = 0, n = 0;
  const { k, width: U, height: V, vertical, graphics: g } = stage(size), plain = (n: number) => String(Math.round(n * 1000) / 1000);
  for (const { clip: c, plan, assets, still, overlays = [], pictures = {} } of segments) {
    const speed = c.speed ?? 1, seconds = frameCount(c) / FPS, speech = (c.end - c.start) / speed, t0 = offset;
    const at = (source: number) => t0 + Math.max(0, Math.min(speech, (source - c.start) / speed));
    const block = (from: number, to: number, cls: string, body: string, attrs = "") => {
      const id = `s${n++}`;
      clips.push(`<div id="${id}" class="seg ${cls}"${attrs}>${body}</div>`);
      js.push(`tl.set("#${id}",{visibility:"visible"},${from.toFixed(3)});tl.set("#${id}",{visibility:"hidden"},${(to - 0.001).toFixed(3)});`);
      return id;
    };
    const pop = (sel: string, when: number, from = "y:50,opacity:0") => js.push(`tl.fromTo("${sel}",{${from}},{x:0,y:0,scale:1,opacity:1,duration:0.28,ease:"power3.out",immediateRender:true},${when.toFixed(3)});`);
    // Free layers, in their order. Those marked `under` go beneath the graphics and captions.
    const free = (under: boolean) => {
      for (const o of overlays) if (!!o.element.under === under) {
        const e = o.element, from = Math.max(0, o.from), to = Math.min(seconds, o.to), pic = e.asset ? pictures[e.asset] : undefined;
        if (to - from < 0.01 || (e.kind === "image" && !pic)) continue;
        let inner = "";
        if (e.kind === "image") {
          const w = e.crop ?? { x: 0, y: 0, w: 1, h: 1 };
          inner = `<div style="position:relative;overflow:hidden;width:100%;aspect-ratio:${plain(w.w * pic!.width)}/${plain(w.h * pic!.height)}"><img alt="" src="${esc(pic!.src)}" style="position:absolute;width:${plain(100 / w.w)}%;height:${plain(100 / w.h)}%;left:${plain((-100 * w.x) / w.w)}%;top:${plain((-100 * w.y) / w.h)}%"></div>`;
        } else inner = `<div style="text-align:${e.align ?? "center"}"><span class="words" style="font-family:${FAMILY[e.font ?? "poppins"]};font-size:${plain((e.size ?? 0.07) * Math.min(U, V))}px;color:${e.color ?? "#ffffff"};${e.background ? `background:${e.background};` : "padding:0;text-shadow:0 3px 14px #000a;"}">${esc(e.text ?? "")}</span></div>`;
        const id = block(t0 + from, t0 + to, "free", `<div style="width:${plain(e.width * U)}px;transform:translate(-50%,-50%) rotate(${plain(e.rotation ?? 0)}deg);opacity:${plain(e.opacity ?? 1)}"><div class="grow">${inner}</div></div>`, ` data-layer="${esc(e.id)}" style="left:${plain(e.x * U)}px;top:${plain(e.y * V)}px"`);
        const path = e.moves?.length ? [{ at: -1, x: e.x, y: e.y, scale: 1 }, ...e.moves].slice(e.moves[0].at > 0 ? 0 : 1) : [];
        if (path[0]?.at === -1) path[0] = { ...path[0], at: 0 };
        // Each leg is cut to this clip, so a layer that runs over several clips moves through them without a jump.
        const on = (t: number) => { const i = path.findLastIndex(q => q.at <= t), a = path[Math.max(0, i)], b = path[Math.max(0, i) + 1]; if (i < 0 || !b) return a; const u = (t - a.at) / (b.at - a.at); return { at: t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, scale: a.scale + (b.scale - a.scale) * u }; };
        if (path.length) {
          const marks = [from - o.from, ...path.map(q => q.at).filter(t => t > from - o.from && t < to - o.from), to - o.from].map(on);
          marks.slice(1).forEach((q, i) => {
            const a = marks[i], when = (t0 + o.from + a.at).toFixed(3), time = Math.max(0.001, q.at - a.at).toFixed(3), first = i ? "immediateRender:false" : "immediateRender:true";
            js.push(`tl.fromTo("#${id}",{left:${plain(a.x * U)},top:${plain(a.y * V)}},{left:${plain(q.x * U)},top:${plain(q.y * V)},duration:${time},ease:"none",${first}},${when});tl.fromTo("#${id} .grow",{scale:${plain(a.scale)}},{scale:${plain(q.scale)},duration:${time},ease:"none",${first}},${when});`);
          });
        }
      }
    };
    free(true);
    const s = drawn(c);
    if (s && s.template !== "talk") {
      const id = `g${n}`, items = s.items ?? [], first = items[0] ? at(items[0].at) : t0 + 0.3;
      const panel = s.layout === "split" ? "panel cream" : s.layout === "card" ? "cover red" : s.template === "lowerthird" ? "low" : "over";
      const img = (i: number, cls = "") => assets[i] ? `<img class="${cls}" src="${esc(assets[i])}" alt="">` : "";
      const title = s.title ? esc(s.title) : "";
      const size = (text: string | undefined, base: number, width: number, lines = 2) => ` style="font-size:${fit(text ?? "", base, width, lines)}px"`;
      const listed = (width: number, base: number) => ` style="font-size:${Math.min(...items.map(it => fit(it.text, base, width, 2)))}px"`;
      let body = "";
      if (s.template === "hook") body = `<div class="pill big" id="${id}"${size(s.title, 60, 900)}>${title.replace("→", "<em>→</em>")}</div>`;
      else if (s.template === "strike") body = `<div class="pill big" id="${id}"${size(s.title, 60, 900, 1)}>${title}<i class="strike" id="${id}x"></i></div>`;
      else if (s.template === "flow" || s.template === "channels") body = `<div class="row">${items.map((it, i) => `<div class="pill" id="${id}i${i}">${esc(it.text)}</div>`).join("")}</div>`;
      // A real screenshot replaces the drawing; the drawing shows only the words chosen for this scene.
      else if ((s.template === "window" || s.template === "chat") && assets.length) body = `<div class="shot" id="${id}">${img(0)}</div>`;
      else if (s.template === "window") body = `<div class="win" id="${id}"><div class="bar"${size(s.title, 40, 620, 1)}>${title}</div><div class="rows">${items.slice(0, -1).map((it, i) => `<p id="${id}i${i}"><span${size(it.text, 36, 340)}>${esc(it.text)}</span><b></b></p>`).join("")}${items.length ? `<div class="btn" id="${id}b"${size(items.at(-1)!.text, 42, 560, 1)}>${esc(items.at(-1)!.text)}</div>` : ""}</div></div><div class="tag">Sample screen</div>`;
      else if (s.template === "counter") body = `<div class="num" id="${id}"${size(String(s.value ?? 0), 250, 980, 1)}>0</div><div class="sub"${size(s.title, 52, 940, 1)}>${title}</div><div class="dots"></div>`;
      else if (s.template === "checklist") body = `<div class="card" id="${id}">${img(0, "photo") || (title ? `<div class="bar"${size(s.title, 40, 620, 1)}>${title}</div>` : "")}<div class="ticks">${items.map((it, i) => `<div class="tick" id="${id}i${i}"${size(it.text, 40, 520, 1)}>${esc(it.text)}<span>✓</span></div>`).join("")}</div></div><div class="tag">Sample message</div>`;
      else if (s.template === "product") body = `<div class="card" id="${id}">${img(0, "photo")}<div class="bars"><b></b><b></b></div>${title ? `<div class="btn" id="${id}b"${size(s.title, 42, 560, 1)}>${title}</div>` : ""}</div><div class="tag">Sample message</div>`;
      else if (s.template === "chat") body = `<div class="bub in" id="${id}"><small>Customer</small>${esc(items[0]?.text ?? "")}</div>${items[1] ? `<div class="bub out" id="${id}b"><small>${esc(plan.brand ?? "Business")}</small>${esc(items[1].text)}</div>` : ""}<div class="tag">Sample chat</div>`;
      else if (s.template === "wordmark") body = `<div class="wm" id="${id}"${size(s.title, 150, 980, 1)}>${title}</div><div class="rule" id="${id}r"></div>`;
      else if (s.template === "previous") body = `<div class="prev" id="${id}">${still ? `<img src="${esc(still)}" alt="">` : ""}<div class="play">▶</div></div><div class="sub low"${size(s.title, 52, 940, 1)}>${title}</div>`;
      else if (s.template === "broll") body = assets.length > 1 ? `<div class="grid" id="${id}">${assets.slice(0, 6).map((_, i) => img(i)).join("")}</div>` : `<div class="shot" id="${id}">${img(0)}</div>`;
      else if (s.template === "callout") body = `<div class="word" id="${id}"${size(s.title, 92, 880)}>${title}</div>`;
      else if (s.template === "lowerthird") body = `<div class="lt" id="${id}"><b${size(s.title, 54, 800)}>${title}</b>${items[0] ? `<span>${esc(items[0].text)}</span>` : ""}</div>`;
      else if (s.template === "compare") body = `<div class="list">${title ? `<div class="head" id="${id}"${size(s.title, 58, 940)}>${title}</div>` : ""}<div class="two"${listed(360, 54)}>${items.slice(0, 2).map((it, i) => `<div class="col${i ? " new" : ""}" id="${id}i${i}">${esc(it.text)}</div>`).join("")}</div></div>`;
      else if (s.template === "steps") body = `<div class="list">${title ? `<div class="head" id="${id}"${size(s.title, 58, 940)}>${title}</div>` : ""}<div class="steps"${listed(640, 44)}>${items.map((it, i) => `<div class="step" id="${id}i${i}"><i>${i + 1}</i>${esc(it.text)}</div>`).join("")}</div></div>`;
      // A full-screen graphic sits in the middle of the frame; a picture fills it.
      if (s.layout === "card" && !body.includes('class="shot"')) body = `<div class="mid">${body}</div>`;
      const moved = FLOATING.includes(s.template) && (s.dx || s.dy || s.scale || s.opacity !== undefined);
      if (moved) body = `<div style="transform:translate(${plain(((s.dx ?? 0) * U) / g)}px,${plain(((s.dy ?? 0) * V) / g)}px) scale(${plain(s.scale ?? 1)});transform-origin:50% 0;opacity:${plain(s.opacity ?? 1)}">${body}</div>`;
      block(t0, t0 + speech, `g ${panel}`, body, ` data-layer="graphics"`);
      // Entrances, then whatever lands on a particular word. A panel covers part of the picture from its first frame, so
      // what it lists is there from the start, faint, and each line lights up when it is said.
      const light = (i: number, when: number) => js.push(`tl.fromTo("#${id}i${i}",{opacity:${WAITING},scale:0.97},{opacity:1,scale:1,duration:0.22,ease:"power2.out",immediateRender:true},${when.toFixed(3)});`);
      if (s.template === "compare" || s.template === "steps") { items.forEach((it, i) => light(i, at(it.at))); if (title) pop(`#${id}`, t0, "y:20,opacity:0"); }
      else if (s.template === "hook") pop(`#${id}`, t0, "y:-40,opacity:0");
      else if (s.template === "flow" || s.template === "channels") items.forEach((it, i) => pop(`#${id}i${i}`, at(it.at), "y:-40,opacity:0"));
      else pop(`#${id}`, t0);
      if (s.template === "strike") js.push(`tl.fromTo("#${id}x",{scaleX:0},{scaleX:1,duration:0.3,immediateRender:true},${first.toFixed(3)});`);
      if (s.template === "window" || s.template === "product") js.push(`tl.to("#${id}b",{scale:0.93,duration:0.1,yoyo:true,repeat:1},${Math.min(first + 0.5, t0 + speech - 0.3).toFixed(3)});`);
      if (s.template === "counter") js.push(`tl.fromTo("#${id}",{textContent:0},{textContent:${Number(s.value) || 0},duration:${Math.max(0.6, Math.min(1.5, first - t0 + 0.4)).toFixed(3)},snap:{textContent:1},ease:"power1.out"},${t0.toFixed(3)});`);
      if (s.template === "checklist") items.forEach((it, i) => light(i, at(it.at)));
      if (s.template === "window" && !assets.length) items.slice(0, -1).forEach((it, i) => light(i, at(it.at)));
      if (s.template === "chat") pop(`#${id}b`, Math.min(first + 0.35, t0 + speech - 0.4));
      if (s.template === "wordmark") js.push(`tl.fromTo("#${id}r",{scaleX:0},{scaleX:1,duration:0.5,immediateRender:true},${t0.toFixed(3)});`);
      if (s.template === "broll" || s.template === "previous") js.push(`tl.fromTo("#${id} img",{scale:1},{scale:1.08,duration:${speech.toFixed(3)},ease:"none"},${t0.toFixed(3)});`);
    }
    if (plan.captions.enabled) for (const q of c.captions) {
      const key = q.key?.toLowerCase();
      const text = q.text.split(/\s+/).map(w => key && w.toLowerCase().includes(key) ? `<em${plan.captions.highlight ? ` style="color:${plan.captions.highlight}"` : ""}>${esc(w)}</em>` : esc(w)).join(" ");
      const o = plan.captions, px = Math.round(CAPTION_SIZE[o.size] * (o.scale ?? 1));
      const own = [o.font === "noto" ? `font-family:${FAMILY.noto}` : "", o.color ? `color:${o.color}` : "", o.background ? `background:${o.background === "none" ? "none;text-shadow:0 3px 14px #000c" : o.background}` : "", o.scale ? `font-size:${px}px` : ""].filter(Boolean).join(";");
      const id = block(at(q.start), Math.max(at(q.start) + 0.1, at(q.end)), "cap", `<span${own ? ` style="${own}"` : ""}${o.size === "large" ? ' class="large"' : ""}>${text}</span>`,
        ` data-layer="captions" data-line="${c.captions.indexOf(q) + 1}" style="top:${Math.round(captionTop(s, o, vertical) * V)}px;left:${Math.round((o.x ?? 0.5) * U - 480)}px${o.align ? `;text-align:${o.align}` : ""}"`);
      if (o.animation !== "none") js.push(`tl.fromTo("#${id} span",{y:18},{y:0,duration:0.12,immediateRender:true},${at(q.start).toFixed(3)});`);
    }
    if (c.tail && plan.cta) {
      const id = `e${n}`;
      block(t0 + speech, t0 + seconds, "g cover end", `<div id="${id}a" class="cta">${esc(plan.cta.title)}</div>${plan.cta.subtitle ? `<div id="${id}b" class="cta-sub">${esc(plan.cta.subtitle)}</div>` : ""}`, ` data-layer="endcard"`);
      pop(`#${id}a`, t0 + speech + 0.05);
      if (plan.cta.subtitle) pop(`#${id}b`, t0 + speech + 0.25);
    }
    if (plan.brand && s?.layout === "full") block(t0, t0 + speech, "brand", `<span>${esc(plan.brand)}</span>`, ` data-layer="brand"`);
    free(false);
    offset += seconds;
  }
  const frames = Math.round(offset * FPS), total = frames / FPS;
  const face = (w: number, set: string, range: string) => `@font-face{font-family:'RV';font-weight:${w};src:url('fonts/${FONTS.poppins.pkg}-${set}-${w}-normal.woff2') format('woff2');unicode-range:${range}}`;
  const noto = (set: string, range: string) => `@font-face{font-family:'RN';font-weight:800;src:url('fonts/${FONTS.noto.pkg}-${set}-800-normal.woff2') format('woff2');unicode-range:${range}}`;
  const ph = Math.round(1920 * PANEL), assets3 = Math.max(...segments.map(s => s.assets.length)) > 3 ? 330 : 520;
  // In other shapes the panels keep their design, scaled to the height, and their colour runs to both edges.
  const side = Math.round((U - 1080 * g) / 2), full = Math.round(U / g), fill = (c: string) => `background:none;border-image:conic-gradient(${c} 0 0) fill 0//0 ${U}px`;
  const wide = `.g{transform:translateX(${side}px) scale(${g});transform-origin:0 0}.panel,.cover{overflow:visible}.cream{${fill(THEME.cream)}}.red{${fill(THEME.panel)}}.end{${fill("rgba(26,2,6,.84)")}}
.shot{left:${-Math.round((full - 1080) / 2)}px;width:${full}px}.shot img,.cover .shot img{width:${full}px}`;
  const fonts = `${[500, 700, 800].map(w => face(w, "latin", "U+0000-00FF,U+2000-206F,U+2190-21FF") + face(w, "devanagari", "U+0900-097F,U+200C-200D,U+20B9,U+25CC")).join("")}${noto("latin", "U+0000-00FF,U+2000-206F")}${noto("devanagari", "U+0900-097F,U+200C-200D,U+20B9,U+25CC")}`;
  const css = `*{margin:0;padding:0;box-sizing:border-box}html,body{width:${size.width}px;height:${size.height}px;overflow:hidden;background:transparent}
#root{position:relative;width:${size.width}px;height:${size.height}px;overflow:hidden}
#stage{position:absolute;left:0;top:0;width:${U}px;height:${V}px;transform:scale(${k});transform-origin:0 0;font-family:'RV',sans-serif;font-weight:700;color:${THEME.ink}}
.seg{position:absolute;visibility:hidden}.panel{left:0;top:0;width:1080px;height:${ph}px;overflow:hidden}.cover{left:0;top:0;width:1080px;height:1920px;overflow:hidden}
.low{left:0;top:0;width:1080px}.cream{background:${THEME.cream}}.red{background:${THEME.panel};color:#fff}.over{left:0;top:210px;width:1080px;text-align:center}
em{font-style:normal;color:${THEME.accent}}
.pill{display:inline-block;position:relative;background:#fff;border-radius:26px;padding:20px 34px;font-size:46px;box-shadow:0 10px 30px #0004}.pill.big{font-weight:800;max-width:980px;line-height:1.25}
.row{display:flex;justify-content:center;gap:22px;flex-wrap:wrap}.strike{position:absolute;left:24px;right:24px;top:50%;height:12px;border-radius:6px;background:#e02b2b;transform-origin:0 50%}
.win,.card{position:absolute;left:190px;top:110px;width:700px;background:#fff;border-radius:30px;overflow:hidden;box-shadow:0 18px 50px #5c081340}
.bar{height:96px;background:${THEME.panel};color:#fff;font-size:40px;line-height:96px;padding-left:36px}.rows{padding:20px 36px 36px}
.rows p{display:flex;justify-content:space-between;align-items:center;font-size:36px;padding:30px 0;border-bottom:2px solid #eadfce}.rows b,.bars b{display:block;width:260px;height:22px;border-radius:11px;background:#d9cbb8}
.btn{margin:30px 36px;height:100px;border-radius:20px;background:${THEME.accent};color:#fff;text-align:center;font-size:42px;line-height:100px}.rows .btn{margin:34px 0 0}
.photo{display:block;width:700px;height:330px;object-fit:cover}.ph{display:flex;align-items:center;justify-content:center;background:#e9dccb;color:#7a6a58;font-size:36px}
.bars{display:flex;gap:30px;padding:34px 36px 0}
.ticks{display:flex;flex-wrap:wrap;gap:18px;padding:30px 30px 34px;justify-content:center}.tick{background:${THEME.cream};border-radius:18px;padding:16px 26px;font-size:40px}.tick span{margin-left:14px;color:#11683f}
.tag{position:absolute;left:0;width:1080px;top:${ph - 62}px;text-align:center;font-size:28px;font-weight:500;opacity:.65}
.num{position:absolute;top:150px;width:1080px;text-align:center;font-size:250px;line-height:1.1;font-weight:800;color:${THEME.accent};font-variant-numeric:tabular-nums}
.sub{position:absolute;top:450px;width:1080px;text-align:center;font-size:52px}.sub.low{top:${ph - 120}px}
.dots{position:absolute;left:140px;top:580px;width:800px;height:170px;background:radial-gradient(circle,${THEME.accent} 6px,transparent 7px) 0 0/40px 34px}
.bub{position:absolute;border-radius:36px;padding:30px 44px;font-size:52px;line-height:1.3;width:720px;box-shadow:0 14px 40px #5c081326}.bub small{display:block;font-size:30px;font-weight:500}
.bub.in{left:110px;top:150px;background:#fff}.bub.out{left:250px;top:440px;background:#d9f5dc}
.wm{position:absolute;top:270px;width:1080px;text-align:center;font-size:150px;font-weight:800;line-height:1.2;color:${THEME.panel}}.rule{position:absolute;left:340px;top:520px;width:400px;height:8px;background:${THEME.accent}}
.prev{position:absolute;left:150px;top:130px;width:780px;height:520px;border-radius:30px;overflow:hidden;background:#222;box-shadow:0 18px 50px #0004}.prev img{width:100%;height:100%;object-fit:cover}
.play{position:absolute;left:320px;top:190px;width:140px;height:140px;border-radius:70px;background:#000a;color:#fff;font-size:60px;line-height:140px;text-align:center;padding-left:10px}
.shot{position:absolute;left:0;top:0;width:1080px;height:${ph}px;overflow:hidden}.shot img,.shot .ph{width:1080px;height:${ph}px;object-fit:cover}
.grid{position:absolute;left:60px;top:0;width:960px;height:${ph}px;display:flex;flex-wrap:wrap;gap:15px;align-content:center;justify-content:center}.grid img{width:310px;height:${assets3}px;object-fit:cover;border-radius:18px}
.cap{width:960px;text-align:center;line-height:1.6;color:#fff}
.cap span{display:inline;background:rgba(11,11,11,.8);border-radius:18px;padding:6px 26px;font-size:58px;box-decoration-break:clone;-webkit-box-decoration-break:clone}.cap span.large{font-size:74px}
.free .words{display:inline;font-weight:800;line-height:1.35;border-radius:.3em;padding:.08em .4em;box-decoration-break:clone;-webkit-box-decoration-break:clone;overflow-wrap:anywhere;white-space:pre-wrap}
.cap em{color:${THEME.keyword};text-decoration:underline;text-decoration-thickness:6px;text-underline-offset:12px}
.end{background:rgba(26,2,6,.84);color:#fff;text-align:center}.cta{position:absolute;top:760px;left:60px;width:960px;font-size:110px;font-weight:800;line-height:1.3;color:${THEME.gold}}.cta-sub{position:absolute;top:1120px;width:1080px;font-size:48px}
.word{display:inline-block;background:${THEME.gold};border-radius:28px;padding:18px 44px;font-size:92px;font-weight:800;max-width:980px;line-height:1.25;box-shadow:0 12px 34px #0005}
.lt{position:absolute;left:60px;top:950px;max-width:900px;background:#fff;border-left:16px solid ${THEME.accent};border-radius:18px;padding:22px 40px;text-align:left}.lt b{display:block;font-size:54px;font-weight:800}.lt span{display:block;font-size:36px;font-weight:500}
.list{position:absolute;left:0;top:0;width:1080px;height:${ph}px;padding:60px 60px 40px;display:flex;flex-direction:column;justify-content:center;gap:36px}.head{text-align:center;font-weight:800;line-height:1.2}
.two{display:flex;gap:30px}.col{overflow-wrap:anywhere}.col{flex:1;min-height:420px;display:flex;align-items:center;justify-content:center;text-align:center;border-radius:28px;background:#fff;color:${THEME.ink};line-height:1.25;padding:30px;box-shadow:0 14px 40px #0003}.col.new{background:${THEME.accent};color:#fff}
.steps{margin:0 60px;display:flex;flex-direction:column;gap:20px}.step{display:flex;align-items:center;gap:28px;background:#fff;color:${THEME.ink};border-radius:24px;padding:14px 28px;line-height:1.2;box-shadow:0 10px 30px #0002}.step i{font-style:normal;flex:none;width:72px;height:72px;border-radius:36px;background:${THEME.accent};color:#fff;text-align:center;line-height:72px}
.mid{position:absolute;left:0;top:${Math.round((1920 - ph) / 2) - 120}px;width:1080px;height:${ph}px}.mid .tag{color:#fff}.red .num,.red .wm{color:${THEME.gold}}
.cover .shot,.cover .shot img{height:1920px}
.brand{left:48px;top:70px}.brand span{background:rgba(11,11,11,.55);color:#fff;border-radius:14px;padding:8px 22px;font-size:34px}${vertical ? "" : wide}`;
  const body = `<div id="root" data-composition-id="main" data-width="${size.width}" data-height="${size.height}" data-start="0" data-duration="${total}"><div id="stage">
${clips.join("\n")}
</div></div>`, script = `window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});
${js.join("\n")}
tl.to({},{duration:0},${total});window.__timelines["main"]=tl;`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${size.width}, height=${size.height}"><style>${fonts}
${css}</style></head><body>
${body}<script src="gsap.min.js"></script><script>
${script}</script></body></html>`;
  return { html, frames, parts: { fonts, css, body, js: script } };
}

