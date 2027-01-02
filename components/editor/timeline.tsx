"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, EyeOff, Lock, LockOpen, Magnet, Maximize2, Volume2, VolumeX, ZoomIn, ZoomOut } from "lucide-react";
import { FPS, place, shows, stripOf, WAVE, type Placed } from "@/lib/edit/timeline";
import { GRAPHICS } from "@/lib/edit/templates";
import type { Clip, EditMedia, EditPlan, Element } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import type { Selection } from "./layers";
import { strip, wave } from "./glimpse";

type File = Omit<EditMedia, "file">;
const secs = (n: number) => `${n.toFixed(1)} s`, r3 = (n: number) => Math.round(n * 1000) / 1000, clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
const HEAD = 124, NEAR = 8, MOST = 320; // pixels: the track names, how near is near enough to snap, and the closest zoom

/** Stills or sound of one stretch of footage, drawn once and stretched with its box. */
function Art({ url, file, kind, start, end, width, height, gain = 1, loop }: { url: string; file: File; kind: "strip" | "wave"; start: number; end: number; width: number; height: number; gain?: number; loop?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null), { id, probe } = file;
  useEffect(() => {
    let on = true;
    const draw = (paint: (g: CanvasRenderingContext2D, w: number) => void) => {
      const c = ref.current, g = c?.getContext("2d");
      if (!on || !c || !g) return;
      const k = Math.min(window.devicePixelRatio || 1, 4096 / Math.max(1, width));
      c.width = Math.max(1, Math.round(width * k)); c.height = Math.round(height * k);
      g.scale(k, k); paint(g, width);
    };
    if (kind === "strip") void strip(url, id).then(img => img && draw((g, w) => {
      const s = stripOf(probe), tile = Math.max(8, (height * s.width) / s.height);
      for (let x = 0; x < w; x += tile) { const n = clamp(Math.floor((start + ((x + tile / 2) / w) * (end - start)) / s.every), 0, s.count - 1); g.drawImage(img, (n % s.columns) * s.width, Math.floor(n / s.columns) * s.height, s.width, s.height, x, 0, tile, height); }
    }));
    else void wave(url, id).then(d => d?.length && draw((g, w) => {
      g.fillStyle = "rgba(255,255,255,.62)";
      const step = 2, per = (end - start) / w;
      for (let x = 0; x < w; x += step) {
        const a = Math.floor((start + x * per) * WAVE), b = Math.max(a + 1, Math.ceil((start + (x + step) * per) * WAVE));
        let peak = 0;
        for (let i = a; i < b; i++) peak = Math.max(peak, d[loop ? i % d.length : i] ?? 0);
        const h = Math.max(1, Math.min(1, Math.sqrt(peak / 255) * gain) * (height - 4));
        g.fillRect(x, (height - h) / 2, step - 0.5, h);
      }
    }));
    return () => { on = false; };
  }, [url, id, probe, kind, start, end, width, height, gain, loop]);
  return <canvas ref={ref} aria-hidden data-art={kind} className="pointer-events-none absolute inset-0 h-full w-full" />;
}

type Kind = "start" | "end" | "move" | "layer" | "stay" | "enter" | "from" | "to" | "key";
interface Drag { kind: Kind; id: string; n: number; x: number; dx: number; at: number; on: boolean; version: number; sent?: boolean }

/** Every track on one time scale. What is dragged is shown at once; letting go makes one version through the same
 *  operations an AI app uses. Nothing here waits for a render. */
export function Timeline({ url, plan, placed, media, words, total, selected, selection, changed, time, playing, disabled, run, dropType, onDropFile, onSelect, onPick, onSeek }: {
  url: string; plan: EditPlan; placed: Placed[]; media: File[]; /** when words begin and end, by file: cuts settle there */ words: Map<string, number[]>; total: number; selected: string; selection: Selection; changed: Set<string>; time: number; playing: boolean; disabled: boolean;
  run: (...o: Operation[]) => Promise<boolean>; /** a file dragged from the library, and the moment it is let go at */ dropType: string; onDropFile: (name: string, time: number) => void; onSelect: (p: Placed) => void; onPick: (s: Selection) => void; onSeek: (t: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null), [room, setRoom] = useState(800), [zoom, setZoom] = useState<number>(), [snap, setSnap] = useState(true), [drag, setDrag] = useState<Drag>(), loud = useRef({ voice: 1, music: 0.5 });
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setRoom(el.clientWidth)); o.observe(el); return () => o.disconnect(); }, []);
  const fit = Math.max(2, (room - HEAD - 24) / Math.max(1, total)), pps = Math.max(fit, zoom ?? 0), file = (id?: string) => media.find(m => m.id === id);
  const shut = (layer: string) => disabled || !!plan.locks?.includes(layer);

  // Zooming keeps the moment under the pointer, or the playhead, where it is.
  const hold = useRef<{ t: number; x: number }>(undefined);
  const setScale = useCallback((next: number, x?: number) => {
    const el = box.current!, at = x ?? HEAD + time * pps - el.scrollLeft;
    hold.current = { t: (at + el.scrollLeft - HEAD) / pps, x: at };
    setZoom(next <= fit * 1.01 ? undefined : Math.min(MOST, next));
  }, [pps, fit, time]);
  useEffect(() => { const h = hold.current; if (h && box.current) { box.current.scrollLeft = h.t * pps + HEAD - h.x; hold.current = undefined; } }, [pps]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); setScale(pps * Math.exp(-e.deltaY / 300), e.clientX - el.getBoundingClientRect().left); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [setScale, pps]);
  useEffect(() => { const el = box.current; if (!playing || !el) return; const x = HEAD + time * pps; if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft + HEAD) el.scrollLeft = x - HEAD - 40; }, [time, playing, pps]);

  const near = (t: number, marks: number[], scale = 1) => { if (!snap) return t; const best = marks.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a, Infinity); return Math.abs(best - t) * pps <= NEAR * scale ? best : t; };
  const sourceAt = (p: Placed, t: number) => p.c.start + (t - p.from) * (p.c.speed ?? 1);
  const within = (p: Placed, source: number) => p.from + clamp((source - p.c.start) / (p.c.speed ?? 1), 0, p.length);

  /** What the thing being dragged would become. */
  const before = useRef<object>({});
  const wanted = useMemo((): { op?: Operation; clip?: Clip; mark?: number; moves?: number; element?: Element; line?: { clip: string; n: number; start: number; end: number }; keys?: NonNullable<Clip["keyframes"]> } => {
    // Once the new version is there, it speaks for itself.
    if (!drag?.on || drag.version !== plan.version) return {};
    if (drag.sent) return before.current;
    const { kind, id, n } = drag, by = drag.dx / pps, p = placed.find(x => x.c.id === id);
    if (kind === "start" || kind === "end") {
      const c = p!.c, v = c.speed ?? 1, longest = media.find(m => m.id === c.mediaId)?.probe.duration ?? c.end, marks = [...(words.get(c.mediaId) ?? []), sourceAt(p!, time)];
      const to = r3(kind === "start" ? clamp(near(c.start + by * v, marks, v), 0, c.end - 0.3) : clamp(near(c.end + by * v, marks, v), c.start + 0.3, longest)), next = kind === "start" ? { ...c, start: to } : { ...c, end: to };
      return to === (kind === "start" ? c.start : c.end) ? {} : { clip: next, op: { op: "trim", clip: id, start: next.start, end: next.end } };
    }
    if (kind === "move") {
      const others = placed.filter(x => x !== p), to = others.filter(x => x.from + x.length / 2 < drag.at).length, edge = to <= p!.i ? placed[to].from : placed[to].from + placed[to].length;
      return { mark: edge, moves: by * pps, ...(to !== p!.i ? { op: { op: "move", clip: id, to: to + 1 } } : {}) };
    }
    if (kind === "layer" || kind === "stay" || kind === "enter") {
      const e = plan.elements!.find(x => x.id === id)!, w = shows(placed, e)!, marks = [time, ...placed.map(x => x.from), total], plays = e.kind === "video" || e.kind === "sound", rest = plays ? (file(e.asset)?.probe.duration ?? 600) - (e.from ?? 0) : 600;
      const moment = (t: number) => { const host = placed.findLast(x => x.from <= t + 1e-6)!; return { clip: host.c.id, at: r3(clamp(sourceAt(host, t), host.c.start, host.c.end - 0.05)) }; };
      if (kind === "stay") { const seconds = r3(clamp(near(w.to + by, marks) - w.from, 0.2, rest)); return { element: { ...e, seconds }, op: { op: "layer_edit", layer: id, seconds } }; }
      if (kind === "enter") {
        // What is left stays at its moment; a video or sound begins later in its file.
        const t = clamp(near(w.from + by, marks), Math.max(0, plays ? w.from - (e.from ?? 0) : 0), w.to - 0.2), set = { ...moment(t), seconds: r3(w.to - t), ...(plays ? { from: r3(Math.max(0, (e.from ?? 0) + t - w.from)) } : {}) };
        return { element: { ...e, ...set }, op: { op: "layer_edit", layer: id, ...set } };
      }
      const set = moment(clamp(near(w.from + by, marks), 0, total - 0.1));
      return { element: { ...e, ...set }, op: { op: "layer_edit", layer: id, ...set } };
    }
    const c = p!.c, v = c.speed ?? 1;
    if (kind === "from" || kind === "to") {
      const q = c.captions[n], marks = [...(words.get(c.mediaId) ?? []), sourceAt(p!, time)];
      const start = kind === "from" ? r3(clamp(near(q.start + by * v, marks, v), c.captions[n - 1]?.end ?? c.start, q.end - 0.2)) : q.start, end = kind === "to" ? r3(clamp(near(q.end + by * v, marks, v), q.start + 0.2, c.captions[n + 1]?.start ?? c.end)) : q.end;
      return { line: { clip: id, n, start, end }, op: { op: "caption_edit", clip: id, line: n + 1, ...(kind === "from" ? { start } : { end }) } };
    }
    const old = c.keyframes![n], at = r3(clamp(near(old.at + by * v, [sourceAt(p!, time)], v), (c.keyframes![n - 1]?.at ?? c.start - 0.05) + 0.05, (c.keyframes![n + 1]?.at ?? c.end + 0.05) - 0.05)), keys = c.keyframes!.map((k, i) => i === n ? { ...k, at } : k);
    return { keys, op: { op: "zoom_keyframes", clip: id, keyframes: keys } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, pps, placed, plan, words, media, snap]);

  before.current = wanted;

  const canvasX = (e: { clientX: number }) => (e.clientX - box.current!.getBoundingClientRect().left + box.current!.scrollLeft - HEAD) / pps;
  /** The same four handlers make anything draggable. A press that does not move stays a click. */
  const grab = (kind: Kind, id: string, n = 0, can = true) => can ? {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { if (e.button || drag?.sent) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ kind, id, n, x: e.clientX, dx: 0, at: canvasX(e), on: false, version: plan.version }); },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => { if (!drag || drag.sent || drag.kind !== kind || drag.id !== id || drag.n !== n) return; const dx = e.clientX - drag.x; setDrag({ ...drag, dx, at: canvasX(e), on: drag.on || Math.abs(dx) > 3 }); },
    onPointerUp: async () => {
      if (!drag || drag.sent) return;
      if (!drag.on) { setDrag(undefined); return; }
      skip.current = true; setTimeout(() => { skip.current = false; }, 0);
      setDrag({ ...drag, sent: true });
      if (wanted.op) await run(wanted.op);
      setDrag(undefined);
    },
    onPointerCancel: () => setDrag(undefined),
  } : {};
  const skip = useRef(false), press = (fn: () => void) => () => { if (!skip.current) fn(); };
  useEffect(() => { if (!drag || drag.sent) return; const stop = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setDrag(undefined); } }; window.addEventListener("keydown", stop, true); return () => window.removeEventListener("keydown", stop, true); }, [drag]);

  // While the end of a clip is pulled, everything after it moves along, as it will when the change is saved.
  const now = useMemo(() => wanted.clip && drag?.kind === "end" ? place(plan.clips.map(c => c.id === wanted.clip!.id ? wanted.clip! : c)) : placed, [wanted, drag, plan, placed]);
  const length = Math.max(total, now.at(-1)!.from + now.at(-1)!.length), x = (t: number) => t * pps;
  const grip = "absolute inset-y-0 z-10 w-2 cursor-ew-resize touch-none hover:bg-white/60", step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => s * pps >= 64) ?? 600;
  const clock = (t: number) => t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(step < 1 ? 1 : 0).padStart(step < 1 ? 4 : 2, "0")}` : `${step < 1 ? t.toFixed(1) : t}s`;

  const icon = "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-mute hover:text-fg disabled:opacity-30";
  const lane = (name: string, children: React.ReactNode, height: number, tools?: { lock?: string; off?: boolean; toggle?: () => void; sound?: boolean }) => {
    const held = !!tools?.lock && !!plan.locks?.includes(tools.lock), low = name.toLowerCase();
    return (
      <div className="flex border-t border-line/70" data-track={low} style={{ height }}>
        <div className="sticky left-0 z-20 flex shrink-0 items-center gap-0.5 border-r border-line bg-panel pl-2 pr-1 text-xs" style={{ width: HEAD }}>
          <span className="min-w-0 flex-1 truncate text-mute">{name}</span>
          {tools?.toggle && <button type="button" className={icon} disabled={shut(tools.lock!)} aria-label={tools.sound ? `${tools.off ? "Unmute" : "Mute"} the ${low} track` : `${tools.off ? "Show" : "Hide"} the ${low} track`} onClick={tools.toggle}>{tools.sound ? tools.off ? <VolumeX size={13} /> : <Volume2 size={13} /> : tools.off ? <EyeOff size={13} /> : <Eye size={13} />}</button>}
          {tools?.lock && <button type="button" className={`${icon} ${held ? "text-amber-300" : ""}`} disabled={disabled} aria-label={`${held ? "Unlock" : "Lock"} the ${low} track`} onClick={() => void run({ op: "lock", layer: tools.lock!, locked: !held } as Operation)}>{held ? <Lock size={13} /> : <LockOpen size={13} />}</button>}
        </div>
        <div className={`relative flex-1 ${tools?.off ? "opacity-40" : ""}`}>{children}</div>
      </div>
    );
  };
  // Scale 1 to 2 drawn from the bottom to the top of the lane.
  const level = (scale: number) => 26 - Math.min(1, scale - 1) * 22;
  const zoomLine = (p: Placed) => {
    const { c } = p, points = (wanted.keys && drag?.id === c.id ? wanted.keys : c.keyframes) ?? (c.zoom === "slow" ? [{ at: c.start, scale: 1 }, { at: c.end, scale: 1.06 }] : c.zoom === "punch" ? [{ at: c.start, scale: 1.08 }] : []);
    if (!points.length) return null;
    const at = (s: number) => ((within(p, s) - p.from) / p.length) * 100, inner = points.map(k => `${at(k.at)},${level(k.scale)}`).join(" ");
    return (
      <div key={c.id} className="absolute inset-y-0" style={{ left: x(p.from), width: x(p.length) }}>
        <svg className="absolute inset-0 h-full w-full text-accent" viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={`Zoom on ${c.id}: ${points.map(k => `${k.scale}x at ${secs(k.at)}`).join(", ")}`}>
          <polygon points={`0,28 0,${level(points[0].scale)} ${inner} 100,${level(points.at(-1)!.scale)} 100,28`} fill="currentColor" opacity={0.18} />
          <polyline points={`0,${level(points[0].scale)} ${inner} 100,${level(points.at(-1)!.scale)}`} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </svg>
        {c.keyframes?.map((_, n) => { const k = points[n]; return <button key={n} type="button" data-key={`${c.id}-${n + 1}`} aria-label={`Keyframe ${n + 1} of ${c.id}, ${k.scale}x at ${secs(k.at)}`} title="Drag to move it in time" className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-ew-resize touch-none border border-bg bg-accent hover:bg-white" style={{ left: `${at(k.at)}%`, top: level(k.scale) }} {...grab("key", c.id, n, !shut("video"))} onClick={press(() => { onSelect(p); onSeek(within(p, k.at)); })} />; })}
      </div>
    );
  };
  /** Titles or pictures, each in the first row where it does not cover another. */
  const layers = (list: Element[]) => {
    const rows: number[] = [], all = list.flatMap(e => { const el = wanted.element?.id === e.id ? wanted.element : e, w = shows(placed, el); if (!w) return []; let row = rows.findIndex(end => end <= w.from + 0.001); if (row < 0) row = rows.length; rows[row] = w.to; return [{ e: el, w, row }]; });
    return { height: Math.max(1, rows.length) * 26 + 2, items: all.map(({ e, w, row }) => {
      const f = file(e.asset), name = e.text ?? (e.template ? GRAPHICS[e.template]?.name : undefined) ?? f?.name ?? "Picture", wide = Math.max(8, x(Math.min(length, w.to) - w.from)), picked = selection.kind === "layer" && selection.id === e.id, can = !shut(e.id);
      return (
        <div key={e.id} data-layer-bar={e.id} className={`absolute h-6 overflow-hidden rounded ${{ text: "bg-[#1d4f6e]", image: "bg-[#2f5d4a]", video: "bg-[#2f5d4a]", sound: "bg-[#4a3a75]", graphic: "bg-[#1d4f6e]" }[e.kind]} ${picked ? "outline outline-2 outline-accent" : ""} ${e.hidden ? "opacity-40" : ""}`} style={{ left: x(w.from), width: wide, top: row * 26 + 2 }}>
          {f && (e.kind === "video" || e.kind === "sound") && <Art url={url} file={f} kind={e.kind === "video" ? "strip" : "wave"} start={e.from ?? 0} end={(e.from ?? 0) + (wide / pps)} width={wide} height={24} gain={e.volume ?? 1} />}
          <button type="button" title={name} className={`relative h-full w-full touch-none truncate [text-shadow:0_1px_2px_#000] px-2 text-left text-xs ${can ? "cursor-grab" : ""}`} {...grab("layer", e.id, 0, can)} onClick={press(() => onPick({ kind: "layer", id: e.id }))}>{name}</button>
          {can && <span aria-hidden data-grip={`${e.id}-start`} className={`${grip} left-0`} {...grab("enter", e.id)} />}
          {can && <span aria-hidden data-grip={`${e.id}-end`} className={`${grip} right-0`} {...grab("stay", e.id)} />}
        </div>
      );
    }) };
  };
  const texts = layers((plan.elements ?? []).filter(e => e.kind === "text" || e.kind === "graphic")), images = layers((plan.elements ?? []).filter(e => e.kind === "image" || e.kind === "video")), sounds = layers((plan.elements ?? []).filter(e => e.kind === "sound")), cutaways = placed.filter(p => p.c.broll), m = plan.audio.music, sound = file(m?.mediaId), voice = plan.audio.volume ?? 1;
  const setMusic = (volume: number): Operation => ({ op: "music", file: sound!.name, volume, ...(m!.from ? { from: m!.from } : {}), fade_in: m!.fadeIn ?? 0, fade_out: m!.fadeOut ?? 0, under: m!.under });

  return (
    <section aria-label="Tracks" className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-2 py-1 text-xs text-mute">
        <span className="tabular-nums">{secs(total)}, {plan.clips.length} scenes</span>
        <span className="flex-1" />
        <button type="button" className="tool" aria-pressed={snap} onClick={() => setSnap(!snap)} title="Edges settle on words, cuts and the playhead"><Magnet size={14} aria-hidden /> Snap</button>
        <button type="button" className="tool" aria-label="Show less of the timeline closer" disabled={pps >= MOST} onClick={() => setScale(pps * 1.5)}><ZoomIn size={14} /></button>
        <input type="range" aria-label="Timeline zoom" className="w-28 accent-[var(--color-accent)]" min={0} max={100} value={pps <= fit ? 0 : Math.round((Math.log(pps / fit) / Math.log(Math.max(1.01, MOST / fit))) * 100)} onChange={e => setScale(fit * (Math.max(1.01, MOST / fit)) ** (Number(e.target.value) / 100))} />
        <button type="button" className="tool" aria-label="Show more of the timeline" disabled={pps <= fit} onClick={() => setScale(pps / 1.5)}><ZoomOut size={14} /></button>
        <button type="button" className="tool" disabled={pps <= fit} onClick={() => setZoom(undefined)}><Maximize2 size={14} aria-hidden /> Fit</button>
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-auto" tabIndex={0} role="group" aria-label="Timeline lanes" data-scale={pps.toFixed(2)}
        onDragOver={e => { if (!disabled && e.dataTransfer.types.includes(dropType)) e.preventDefault(); }} onDrop={e => { const name = e.dataTransfer.getData(dropType); if (!name) return; e.preventDefault(); onDropFile(name, clamp(near(canvasX(e), [time, ...placed.map(p => p.from)]), 0, total - 0.1)); }}>
        <div className="relative" style={{ width: HEAD + x(length) + 20, minWidth: "100%" }}>
          <div className="sticky top-0 z-30 flex h-6 bg-panel">
            <span className="sticky left-0 z-10 shrink-0 border-r border-line bg-panel" style={{ width: HEAD }} />
            <div data-testid="ruler" className="relative flex-1 cursor-pointer touch-none select-none" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(canvasX(e)); }} onPointerMove={e => { if (e.buttons & 1) onSeek(Math.round(canvasX(e) * FPS) / FPS); }}>
              {Array.from({ length: Math.floor(length / step + 1e-6) + 1 }, (_, i) => <span key={i} className="pointer-events-none absolute bottom-0 h-3 border-l border-line pl-1 text-[11px] tabular-nums leading-3 text-mute" style={{ left: x(i * step) }}>{clock(r3(i * step))}</span>)}
            </div>
          </div>
          {lane("Video", (
            <ol aria-label="Timeline" data-version={plan.version} className="absolute inset-0">
              {now.map(p => {
                const own = wanted.clip?.id === p.c.id, lead = own && drag?.kind === "start" ? (wanted.clip!.start - p.c.start) / (p.c.speed ?? 1) : 0, c = own ? wanted.clip! : p.c, wide = Math.max(4, x(p.length - lead) - 1), f = file(c.mediaId), can = !shut("video"), tail = c.tail ?? 0, lifted = drag?.on && drag.kind === "move" && drag.id === c.id, on = selected === c.id;
                return (
                  <li key={c.id} className={`absolute inset-y-1 ${lifted ? "z-20 opacity-80" : ""}`} style={{ left: x(p.from + lead) + (lifted ? wanted.moves ?? 0 : 0), width: wide }}>
                    <button type="button" aria-pressed={on} title={c.captions.map(q => q.text).join(" ")} onClick={press(() => onSelect(p))} {...grab("move", c.id, 0, can && placed.length > 1)}
                      className={`relative h-full w-full touch-none overflow-hidden rounded border text-left text-xs ${on ? "border-accent ring-1 ring-accent" : changed.has(c.id) ? "border-accent" : "border-line hover:border-mute"} ${can && placed.length > 1 ? "cursor-grab" : ""} bg-raise`}>
                      {f && <span className="absolute inset-y-0 left-0" style={{ width: Math.max(1, wide - x(tail)) }}><Art url={url} file={f} kind="strip" start={c.start} end={c.end} width={Math.max(1, wide - x(tail))} height={50} /></span>}
                      <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1.5 leading-4 text-white"><b className="font-medium">{c.scene ? "Scene" : "Clip"} {c.id.slice(1)}</b> <span className="tabular-nums text-white/75">{secs(p.length - lead)}{c.speed ? `, ${c.speed}x` : ""}{c.transition.type !== "cut" ? `, ${c.transition.type}` : ""}</span></span>
                    </button>
                    {can && <><span aria-hidden data-grip={`${c.id}-start`} className={`${grip} left-0 rounded-l bg-white/25`} {...grab("start", c.id)} /><span aria-hidden data-grip={`${c.id}-end`} className={`${grip} rounded-r bg-white/25`} style={{ right: x(tail) }} {...grab("end", c.id)} /></>}
                  </li>
                );
              })}
              {wanted.mark !== undefined && <li aria-hidden className="absolute inset-y-0 z-30 w-0.5 bg-white" style={{ left: x(wanted.mark) }} />}
            </ol>
          ), 60, { lock: "video" })}
          {lane("Voice", now.map(p => { const c = wanted.clip?.id === p.c.id && drag?.kind === "end" ? wanted.clip! : p.c, f = file(c.mediaId), wide = Math.max(2, x(p.length - (c.tail ?? 0)) - 1); return <button key={c.id} type="button" aria-label={`Voice of scene ${c.id.slice(1)}`} onClick={() => { onSelect(p); onPick({ kind: "audio" }); }} className="absolute inset-y-0.5 overflow-hidden rounded-sm bg-[#235a5c]" style={{ left: x(p.from), width: wide }}>{f?.probe.hasAudio && <Art url={url} file={f} kind="wave" start={c.start} end={c.end} width={wide} height={34} gain={(c.volume ?? 1) * voice} />}</button>; }), 38,
            { lock: "audio", sound: true, off: voice === 0, toggle: () => { if (voice) loud.current.voice = voice; void run({ op: "sound", volume: voice ? 0 : loud.current.voice }); } })}
          {(cutaways.length > 0 || images.items.length > 0) && lane("B-roll", <>{images.items}{cutaways.map(p => { const b = p.c.broll!, f = file(b.mediaId); return <span key={p.c.id} title={f?.name} className="absolute top-0.5 h-6 truncate rounded bg-[#2f5d4a] px-2 text-xs leading-6" style={{ left: x(within(p, b.start)), width: Math.max(4, x(within(p, b.end) - within(p, b.start))) }}>{f?.name ?? "B-roll"}</span>; })}</>, images.height)}
          {lane("Graphics", placed.filter(p => p.c.callout || (p.c.scene && p.c.scene.template !== "talk") || p.c.tail).map(p => {
            const { c } = p, s = c.scene && c.scene.template !== "talk" ? c.scene : undefined, end = c.tail ?? 0;
            return [
              (s || c.callout) && <button type="button" key={c.id} onClick={() => { onSelect(p); onPick({ kind: "graphics", clip: c.id }); }} title={`${s?.template ?? "callout"} ${s?.title ?? c.callout?.text ?? ""}`} className={`absolute inset-y-0.5 truncate rounded bg-[#70463a] px-2 text-left text-xs ${s?.hidden ? "opacity-40" : ""}`} style={{ left: x(p.from), width: Math.max(4, x(p.length - end) - 2) }}>{s ? `${s.template}${s.title ? `: ${s.title}` : ""}` : c.callout!.text}</button>,
              end > 0 && plan.cta && <button type="button" key={`${c.id}e`} onClick={() => onPick({ kind: "endcard" })} title={plan.cta.title} className="absolute inset-y-0.5 truncate rounded bg-[#6b3550] px-2 text-left text-xs" style={{ left: x(p.from + p.length - end), width: x(end) }}>{plan.cta.title}</button>,
            ];
          }), 28, { lock: "graphics" })}
          {texts.items.length > 0 && lane("Titles", texts.items, texts.height)}
          {lane("Zoom", placed.map(zoomLine), 28)}
          {lane("Captions", placed.flatMap(p => p.c.captions.map((q, n) => {
            const l = wanted.line?.clip === p.c.id && wanted.line.n === n ? wanted.line : q, a = within(p, l.start), b = within(p, l.end), can = !shut("captions") && plan.captions.enabled, picked = selection.kind === "line" && selection.clip === p.c.id && selection.line === n + 1;
            return <span key={`${p.c.id}-${n}`} className={`absolute inset-y-0.5 overflow-hidden rounded-sm bg-[#6a5a24] ${picked ? "outline outline-2 outline-accent" : ""}`} style={{ left: x(a), width: Math.max(3, x(b - a) - 1) }}>
              <button type="button" title={q.text} className="h-full w-full truncate px-1.5 text-left text-[11px]" onClick={press(() => { onSelect(p); onSeek(a + 0.05); onPick({ kind: "line", clip: p.c.id, line: n + 1 }); })}>{q.text}</button>
              {can && <><span aria-hidden data-grip={`${p.c.id}-line${n + 1}-start`} className={`${grip} left-0 w-1.5`} {...grab("from", p.c.id, n)} /><span aria-hidden data-grip={`${p.c.id}-line${n + 1}-end`} className={`${grip} right-0 w-1.5`} {...grab("to", p.c.id, n)} /></>}
            </span>;
          })), 28, { lock: "captions", off: !plan.captions.enabled, toggle: () => void run({ op: "captions", enabled: !plan.captions.enabled }) })}
          {sounds.items.length > 0 && lane("Sounds", sounds.items, sounds.height)}
          {m && sound && lane("Sound", <button type="button" aria-label={`Background sound ${sound.name}`} title={sound.name} onClick={() => onPick({ kind: "music" })} className="absolute inset-y-0.5 left-0 overflow-hidden rounded-sm bg-[#4a3a75]" style={{ width: x(total) }}><Art url={url} file={sound} kind="wave" start={m.from ?? 0} end={(m.from ?? 0) + total} width={x(total)} height={30} gain={m.volume} loop /></button>, 34,
            { lock: "music", sound: true, off: m.volume === 0, toggle: () => { if (m.volume) loud.current.music = m.volume; void run(setMusic(m.volume ? 0 : loud.current.music)); } })}
          <span aria-hidden data-testid="playhead" className="pointer-events-none absolute inset-y-0 z-10 w-px bg-white" style={{ left: HEAD + x(time) }}><span className="sticky top-1 block h-3 w-3 -translate-x-1/2 rounded-sm bg-white" /></span>
        </div>
      </div>
    </section>
  );
}
