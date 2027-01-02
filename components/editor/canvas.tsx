"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { FLOATING, sceneHtml, type Picture } from "@/lib/edit/scene-markup";
import { overlaysFor, place, SAFE, SIZES, type Placed } from "@/lib/edit/timeline";
import type { EditMedia, EditPlan, Element } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import type { Selection } from "./layers";

interface Kit { fonts: Record<string, string>; gsap: string }
interface Box { layer: string; line?: number; x: number; y: number; w: number; h: number }
let kit: Promise<Kit> | undefined;
const loadKit = () => kit ??= fetch("/api/edit/overlay").then(r => { if (!r.ok) throw new Error("The overlay could not be loaded"); return r.json(); }).catch(e => { kit = undefined; throw e; });

/** The page inside the sealed frame. It has no network, no cookies and no way to the editor except messages. */
const shell = (k: Kit, fonts: string) => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;font-src data:;style-src 'unsafe-inline';script-src 'unsafe-inline'">
<style>${fonts.replace(/url\('fonts\/([^']+)'\)/g, (_, f) => `url(data:font/woff2;base64,${k.fonts[f] ?? ""})`)}</style><style id="css"></style></head><body><div id="host"></div><script>${k.gsap.replaceAll("</script", "<\\/script")}</script><script>
let time=0,quiet=false;
const report=()=>{const out=[];for(const e of document.querySelectorAll("[data-layer]")){if(getComputedStyle(e).visibility==="hidden")continue;let a=1e9,b=1e9,c=-1e9,d=-1e9;
const parts=e.dataset.layer==="captions"?e.querySelectorAll("span"):e.dataset.layer[0]==="e"&&e.dataset.layer!=="endcard"?[e.querySelector(".words")||e.querySelector(".grow")]:e.matches(".over,.low")?e.querySelectorAll(".pill,.word,.lt"):[e];
for(const p of parts)for(const r of p.getClientRects()){if(!r.width)continue;a=Math.min(a,r.left);b=Math.min(b,r.top);c=Math.max(c,r.right);d=Math.max(d,r.bottom)}
if(c>a)out.push({layer:e.dataset.layer,line:Number(e.dataset.line)||undefined,x:a,y:b,w:c-a,h:d-b})}parent.postMessage({boxes:out},"*")};
const seek=()=>{const t=window.__timelines&&window.__timelines.main;if(t)t.seek(Math.max(time,.001),false);/* at 0 itself nothing has begun yet */if(!quiet)report()};
addEventListener("message",e=>{if(e.source!==parent)return;const m=e.data;if(m.time!==undefined)time=m.time;quiet=!!m.quiet;
if(m.body!==undefined){document.getElementById("css").textContent=m.css;document.getElementById("host").innerHTML=m.body;const s=document.createElement("script");s.textContent="{"+m.js+"}";document.body.append(s);s.remove();document.fonts.ready.then(seek);Promise.all([...document.images].map(i=>i.decode().catch(()=>{}))).then(seek)}seek()});
document.fonts.load("700 20px RV").then(()=>parent.postMessage({ready:1},"*"),()=>parent.postMessage({ready:1},"*"));
</script></body></html>`;

/** Uploaded pictures, small enough to hand into the frame as data. */
const pictures = new Map<string, Promise<string>>();
const asData = (url: string) => {
  if (!pictures.has(url)) pictures.set(url, (async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error();
    const blob = await r.blob(), bitmap = await createImageBitmap(blob), k = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height)), c = document.createElement("canvas");
    c.width = Math.round(bitmap.width * k); c.height = Math.round(bitmap.height * k);
    c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
    return blob.type === "image/png" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.88);
  })().catch(() => { pictures.delete(url); return ""; }));
  if (pictures.size > 120) pictures.delete(pictures.keys().next().value!); // stills of moments add up
  return pictures.get(url)!;
};

const NAMES: Record<string, string> = { captions: "Caption", graphics: "Graphic", brand: "Brand name", endcard: "End card" };
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n)), r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** One moment of the video: the speaker as a still from the renderer's filters, and over it the page the renderer films. */
export function Canvas({ url, plan, saved, media, at, selection, onSelect, stage, disabled, playing, video, clock, guides }: {
  url: string; plan: EditPlan; /** the stored version the still is taken from */ saved: EditPlan; media: Omit<EditMedia, "file">[]; at: { p: Placed; time: number }; selection: Selection; onSelect: (s: Selection) => void;
  stage: (o: Operation) => void; disabled: boolean; playing: boolean; /** shows where words stay readable, and the middle */ guides?: boolean; video?: React.ReactNode; /** moves the overlay between two updates of the page */ clock?: React.RefObject<((time: number) => void) | null>;
}) {
  const size = SIZES[plan.aspect], frame = useRef<HTMLIFrameElement>(null), box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState(""), [ready, setReady] = useState(false), [failed, setFailed] = useState(""), [boxes, setBoxes] = useState<Box[]>([]), [images, setImages] = useState<Record<string, string>>({}), [fit, setFit] = useState(1);
  const clip = at.p.c, local = Math.max(0, at.time - at.p.from), held = saved.clips.find(c => c.id === clip.id);
  const source = clip.start + local * (clip.speed ?? 1);

  const overlays = useMemo(() => overlaysFor(place(plan.clips), plan.elements)[at.p.i] ?? [], [plan, at.p.i]);
  const wanted = useMemo(() => [...new Set([...(clip.scene?.assets ?? []), ...overlays.flatMap(o => [...(o.element.asset ? [o.element.asset] : []), ...(o.element.fields?.pictures ?? [])])])].filter(id => media.some(m => m.id === id && !m.probe.duration)), [clip, overlays, media]);
  useEffect(() => { let on = true; void Promise.all(wanted.map(async id => [id, await asData(`${url}/media/${id}`)] as const)).then(x => on && setImages(i => x.some(([id, d]) => i[id] !== d) ? { ...i, ...Object.fromEntries(x) } : i)); return () => { on = false; }; }, [wanted, url]);
  // A video layer stands still at this moment of its own file. The last still stays until the next one is there.
  const scenes = useMemo(() => overlays.filter(o => o.element.kind === "video" && local >= o.from - 0.001 && local < o.to).map(o => ({ id: o.element.id, asset: o.element.asset!, t: ((o.element.from ?? 0) + Math.max(0, local - o.from)).toFixed(2) })), [overlays, local]), seen = scenes.map(s => `${s.id}|${s.asset}|${s.t}`).join();
  const [moments, setMoments] = useState<Record<string, { src: string; of: string }>>({});
  useEffect(() => {
    if (playing || !seen) return;
    let on = true;
    const t = setTimeout(() => { void Promise.all(seen.split(",").map(async k => { const [id, asset, time] = k.split("|"); return [id, { src: await asData(`${url}/media/${asset}/glimpse?of=still&t=${time}`), of: k }] as const; })).then(x => on && setMoments(m => ({ ...m, ...Object.fromEntries(x) }))); }, 80);
    return () => { on = false; clearTimeout(t); };
  }, [seen, playing, url]);
  const settled = playing || scenes.every(s => moments[s.id]?.of === `${s.id}|${s.asset}|${s.t}`);
  const page = useMemo(() => {
    const pics: Record<string, Picture> = Object.fromEntries(wanted.filter(id => images[id]).map(id => { const m = media.find(x => x.id === id)!; return [id, { src: images[id], width: m.probe.width, height: m.probe.height }]; }));
    // While it plays, the player shows the video itself beneath this page.
    if (!playing) for (const o of overlays) { const e = o.element, m = e.kind === "video" && moments[e.id]?.of.split("|")[1] === e.asset && media.find(x => x.id === e.asset); if (m && moments[e.id].src) pics[e.id] = { src: moments[e.id].src, width: m.probe.width, height: m.probe.height }; }
    return sceneHtml([{ clip, plan, assets: (clip.scene?.assets ?? []).flatMap(id => images[id] || []), overlays, pictures: pics }], size).parts;
  }, [clip, plan, overlays, images, wanted, media, size, moments, playing]);

  useEffect(() => { let on = true; loadKit().then(k => on && setDoc(shell(k, page.fonts)), e => on && setFailed(e.message)); return () => { on = false; }; }, [page.fonts]);
  useEffect(() => {
    const hear = (e: MessageEvent) => { if (e.source !== frame.current?.contentWindow) return; if (e.data.ready) setReady(true); if (Array.isArray(e.data.boxes)) setBoxes(e.data.boxes); };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);
  const latest = useRef(local);
  latest.current = local;
  useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage({ css: page.css, body: page.body, js: page.js, time: latest.current }, "*"); }, [ready, page]);
  useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage({ time: local, quiet: playing }, "*"); }, [ready, local, playing]);
  useEffect(() => {
    if (!clock) return;
    const from = at.p.from, length = at.p.length;
    clock.current = t => { if (t >= from && t < from + length) frame.current?.contentWindow?.postMessage({ time: t - from, quiet: true }, "*"); };
    return () => { clock.current = null; };
  }, [clock, at.p.from, at.p.length]);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setFit(el.clientWidth / size.width)); o.observe(el); return () => o.disconnect(); }, [size]);

  // The last still stays until the next one is there, so moving through the video does not flash.
  const wantedStill = held && !playing ? `${url}/frame?${new URLSearchParams({ v: String(saved.version), clip: clip.id, t: source.toFixed(2) })}` : "";
  const [still, setStill] = useState(""), [noStill, setNoStill] = useState(false);
  useEffect(() => {
    if (!wantedStill) return;
    let on = true;
    const t = setTimeout(() => { const i = new Image(); i.onload = () => { if (on) { setStill(wantedStill); setNoStill(false); } }; i.onerror = () => on && setNoStill(true); i.src = wantedStill; }, 120);
    return () => { on = false; clearTimeout(t); };
  }, [wantedStill]);

  const drag = useRef<{ x: number; y: number; from: Box; kind: "move" | "size"; to: (dx: number, dy: number, grow: number) => Operation | undefined }>(undefined);
  const element = (b: Box): Element | undefined => plan.elements?.find(e => e.id === b.layer);
  const locked = (b: Box) => !!plan.locks?.includes(b.layer === "endcard" ? "graphics" : b.layer);
  const movable = (b: Box) => !disabled && !locked(b) && (b.layer === "captions" || (b.layer === "graphics" && FLOATING.includes(clip.scene?.template ?? "")) || !!element(b));
  /** From where something is now: a move by shares of the frame, or a change of size. */
  const mover = (b: Box) => {
    const e = element(b), s = clip.scene, c = plan.captions, w = b.w / size.width, h = b.h / size.height;
    const x0 = b.x / size.width, y0 = b.y / size.height;
    return (dx: number, dy: number, grow: number): Operation | undefined => {
      // Whatever is moved stays inside a margin of 3% of the frame.
      const mx = clamp(dx, Math.min(0, 0.03 - x0), Math.max(0, 0.97 - w - x0)), my = clamp(dy, Math.min(0, 0.03 - y0), Math.max(0, 0.97 - h - y0));
      if (b.layer === "captions") return grow !== 1 ? { op: "captions", scale: r4(clamp((c.scale ?? 1) * grow, 0.5, 2)) }
        : { op: "captions", x: r4(clamp((c.x ?? 0.5) + mx, 0.2, 0.8)), y: r4(clamp((c.y ?? y0) + my, 0.04, 0.9)) };
      if (b.layer === "graphics") return grow !== 1 ? { op: "graphic_style", clip: clip.id, scale: r4(clamp((s?.scale ?? 1) * grow, 0.3, 2.5)) } : { op: "graphic_style", clip: clip.id, dx: r4(clamp((s?.dx ?? 0) + mx, -1, 1)), dy: r4(clamp((s?.dy ?? 0) + my, -1, 1)) };
      if (!e) return undefined;
      if (grow !== 1) return { op: "layer_edit", layer: e.id, ...(e.kind === "text" ? { size: r4(clamp((e.size ?? 0.07) * grow, 0.02, 0.4)) } : { width: r4(clamp(e.width * grow, 0.02, 1.5)) }) };
      return { op: "layer_edit", layer: e.id, x: r4(clamp(e.x + dx, 0, 1)), y: r4(clamp(e.y + dy, 0, 1)), ...(e.moves ? { moves: e.moves.map(k => ({ ...k, x: r4(clamp(k.x + dx, 0, 1)), y: r4(clamp(k.y + dy, 0, 1)) })) } : {}) };
    };
  };
  const pick = (b: Box) => onSelect(b.layer === "captions" ? { kind: "line", clip: clip.id, line: b.line! } : b.layer === "graphics" ? { kind: "graphics", clip: clip.id } : b.layer === "endcard" ? { kind: "endcard" } : b.layer === "brand" ? { kind: "brand" } : { kind: "layer", id: b.layer });
  const isPicked = (b: Box) => selection.kind === "layer" ? selection.id === b.layer : selection.kind === "line" ? b.layer === "captions" && selection.line === b.line : selection.kind === b.layer;
  const [middle, setMiddle] = useState({ x: false, y: false }), safe = size.height > size.width ? SAFE.vertical : SAFE.other;
  const press = (b: Box, kind: "move" | "size") => (e: React.PointerEvent<HTMLElement>) => { pick(b); if (!movable(b)) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, from: b, kind, to: mover(b) }; };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    let dx = (e.clientX - d.x) / (size.width * fit), dy = (e.clientY - d.y) / (size.height * fit);
    if (Math.abs(dx) + Math.abs(dy) < 0.004) return;
    if (d.kind === "move") {
      // The middle of a thing settles on the middle of the picture. Alt lets it go free.
      const cx = (d.from.x + d.from.w / 2) / size.width + dx - 0.5, cy = (d.from.y + d.from.h / 2) / size.height + dy - 0.5, x = !e.altKey && Math.abs(cx) < 0.012, y = !e.altKey && Math.abs(cy) < 0.008;
      if (x) dx -= cx;
      if (y) dy -= cy;
      setMiddle(m => m.x === x && m.y === y ? m : { x, y });
    }
    const o = d.kind === "move" ? d.to(dx, dy, 1) : d.to(0, 0, Math.max(0.2, 1 + (dx * size.width) / Math.max(20, d.from.w)));
    if (o) stage(o);
  };
  const drop = () => { drag.current = undefined; turn.current = undefined; setMiddle(m => m.x || m.y ? { x: false, y: false } : m); };
  /** Turning a title or picture around its middle. It settles on every 45 degrees. */
  const turn = useRef<{ cx: number; cy: number; off: number; id: string }>(undefined);
  const angle = (e: React.PointerEvent, cx: number, cy: number) => (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
  const startTurn = (b: Box, now: number) => (e: React.PointerEvent<HTMLElement>) => { const r = box.current!.getBoundingClientRect(), cx = r.left + (b.x + b.w / 2) * fit, cy = r.top + (b.y + b.h / 2) * fit; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); turn.current = { cx, cy, off: now - angle(e, cx, cy), id: b.layer }; };
  const turning = (e: React.PointerEvent) => {
    const t = turn.current;
    if (!t) return;
    let a = ((angle(e, t.cx, t.cy) + t.off + 540) % 360) - 180;
    const even = Math.round(a / 45) * 45;
    if (!e.altKey && Math.abs(a - even) < 4) a = even;
    stage({ op: "layer_edit", layer: t.id, rotation: Math.round(a) });
  };
  const nudge = (b: Box) => (e: React.KeyboardEvent) => {
    const by = e.shiftKey ? 0.05 : 0.01, d = ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, [number, number]>)[e.key], grow = e.key === "+" || e.key === "=" ? 1.05 : e.key === "-" ? 1 / 1.05 : 1;
    if ((!d && grow === 1) || !movable(b) || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation(); pick(b);
    const o = mover(b)(d?.[0] ?? 0, d?.[1] ?? 0, grow);
    if (o) stage(o);
  };

  return (
    <div className="stage-box flex items-center justify-center">
      <div ref={box} data-testid="canvas" data-ready={ready && settled && (!wantedStill || still === wantedStill)} role="group" aria-label="Canvas" className="relative shrink-0 overflow-hidden bg-black" style={{ aspectRatio: `${size.width}/${size.height}`, width: `min(100cqw, calc(100cqh * ${size.width} / ${size.height}))` }}>
        {still && <img src={still} alt="" className="absolute inset-0 h-full w-full" />}
        {video}
        {doc && <iframe ref={frame} title="Captions and graphics" aria-hidden tabIndex={-1} sandbox="allow-scripts" srcDoc={doc} className="pointer-events-none absolute left-0 top-0 border-0" style={{ width: size.width, height: size.height, transform: `scale(${fit})`, transformOrigin: "0 0", colorScheme: "light", background: "transparent" }} />}
        {guides && !playing && <div aria-hidden data-testid="guides" className="pointer-events-none absolute inset-0">
          <div className="absolute border border-dashed border-white/60" style={{ left: `${safe.left * 100}%`, right: `${(1 - safe.right) * 100}%`, top: `${safe.top * 100}%`, bottom: `${(1 - safe.bottom) * 100}%` }} />
          <div className="absolute inset-y-0 left-1/2 w-px bg-white/25" /><div className="absolute inset-x-0 top-1/2 h-px bg-white/25" />
        </div>}
        {middle.x && <div aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 z-10 w-px bg-accent" />}
        {middle.y && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-px bg-accent" />}
        {!playing && boxes.map(b => (
          <div key={`${b.layer}-${b.line ?? ""}`} className="absolute" style={{ left: b.x * fit, top: b.y * fit, width: b.w * fit, height: b.h * fit }}>
            <button type="button" data-box={b.layer} aria-pressed={isPicked(b)} aria-label={`${element(b)?.text ?? NAMES[b.layer] ?? (element(b)?.kind === "video" ? "Video layer" : "Picture")}${movable(b) ? ". Arrow keys move it, plus and minus resize it" : locked(b) ? ", locked" : ""}`}
              className={`absolute inset-0 touch-none rounded-sm border-2 ${isPicked(b) ? "border-accent" : "border-transparent hover:border-white/50"} ${movable(b) ? "cursor-move" : "cursor-pointer"}`}
              onPointerDown={press(b, "move")} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} onKeyDown={nudge(b)} />
            {isPicked(b) && movable(b) && <span aria-hidden data-handle={b.layer} className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize touch-none rounded-full border-2 border-accent bg-white" onPointerDown={press(b, "size")} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} />}
            {isPicked(b) && movable(b) && element(b) && <span aria-hidden data-rotate={b.layer} className={`absolute left-1/2 h-4 w-4 -translate-x-1/2 cursor-grab touch-none rounded-full border-2 border-white bg-accent ${b.y * fit > 28 ? "-top-7" : "-bottom-7"}`} onPointerDown={startTurn(b, element(b)!.rotation ?? 0)} onPointerMove={turning} onPointerUp={drop} onPointerCancel={drop} />}
          </div>
        ))}
        {(failed || noStill) && <p role="alert" className="absolute inset-x-2 top-2 rounded bg-black/80 p-2 text-xs text-amber-300">{failed || "This moment of the footage could not be shown."}</p>}
      </div>
    </div>
  );
}
