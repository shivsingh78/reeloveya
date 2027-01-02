"use client";
import { useEffect, useState } from "react";
import { CAPTION_SIZE, FLOATING } from "@/lib/edit/scene-markup";
import { place, shows, type Placed } from "@/lib/edit/timeline";
import { curveOf } from "@/lib/edit/motion";
import { GRAPHICS } from "@/lib/edit/templates";
import type { FieldName } from "@/lib/edit/templates";
import type { Ease, EditMedia, EditPlan, Element, Fields, FontName, Reveal } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import type { Edits } from "./use-edits";
import type { Selection } from "./layers";

const r2 = (n: number) => Math.round(n * 100) / 100, r3 = (n: number) => Math.round(n * 1000) / 1000;
const FONT_NAMES: Record<FontName, string> = { poppins: "Poppins", noto: "Noto Sans" };

/** A number that is sent when the field is left or Enter is pressed, so half-typed values never reach the timeline. */
function Num({ label, value, min, max, step = 0.1, unit, disabled, set }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; disabled: boolean; set: (n: number) => void }) {
  const [text, setText] = useState<string>();
  const done = () => { if (text === undefined) return; const n = Number(text); setText(undefined); if (text.trim() && Number.isFinite(n) && n !== value) set(Math.max(min, Math.min(max, n))); };
  return (
    <label className="block min-w-0"><span className="mb-1 block text-xs text-mute">{label}{unit ? ` (${unit})` : ""}</span>
      <input type="number" className="field tabular-nums" min={min} max={max} step={step} disabled={disabled} value={text ?? String(r3(value))} onChange={e => setText(e.target.value)} onBlur={done} onKeyDown={e => { if (e.key === "Enter") done(); if (e.key === "Escape") setText(undefined); }} />
    </label>
  );
}
const Range = ({ label, value, min, max, step = 0.01, show, disabled, set }: { label: string; value: number; min: number; max: number; step?: number; show?: (n: number) => string; disabled: boolean; set: (n: number) => void }) => (
  <label className="block"><span className="mb-1 flex justify-between text-xs text-mute"><span>{label}</span><span className="tabular-nums">{show ? show(value) : `${Math.round(value * 100)}%`}</span></span>
    <input type="range" className="w-full accent-[#8b7cf6]" min={min} max={max} step={step} value={value} disabled={disabled} onChange={e => set(Number(e.target.value))} /></label>
);
function Choice<T extends string>({ label, value, options, disabled, set }: { label: string; value: T; options: [T, string][]; disabled: boolean; set: (v: T) => void }) {
  return <label className="block min-w-0"><span className="mb-1 block text-xs text-mute">{label}</span><select aria-label={label} className="field" value={value} disabled={disabled} onChange={e => set(e.target.value as T)}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>;
}
const Colour = ({ label, value, standard, clear, disabled, set }: { label: string; value?: string; standard: string; clear?: string; disabled: boolean; set: (v: string | null) => void }) => (
  <div><span className="mb-1 block text-xs text-mute">{label}</span>
    <span className="flex items-center gap-2"><input type="color" aria-label={label} className="h-9 w-12 rounded border border-line bg-bg" value={value && value !== "none" ? value : standard} disabled={disabled} onChange={e => set(e.target.value)} />
      <button type="button" className="text-xs underline disabled:opacity-40" disabled={disabled || value === undefined} onClick={() => set(null)}>{clear ?? "Standard"}</button></span></div>
);
/** Text that stays on screen as it is typed and is sent when the field is left. */
function Words({ label, value, max, disabled, type, send }: { label: string; value: string; max: number; disabled: boolean; type: (s: string) => void; send: () => void }) {
  return <label className="block"><span className="mb-1 block text-xs text-mute">{label}</span>
    <textarea aria-label={label} className="field" rows={2} maxLength={max} value={value} disabled={disabled} onChange={e => type(e.target.value.replace(/\n/g, " "))} onBlur={send} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); send(); } }} /></label>;
}
const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="space-y-2 border-t border-line pt-3 first:border-0 first:pt-0"><h4 className="text-xs font-medium text-mute">{title}</h4>{children}</div>;
/** How something gets from one place to the next. A curve of one's own is kept as it is. */
const EASES: ["linear" | "smooth" | "in" | "out" | "inOut" | "overshoot", string][] = [["linear", "Even"], ["smooth", "Smooth"], ["in", "Slow start"], ["out", "Slow end"], ["inOut", "Slow start and end"], ["overshoot", "Beyond and back"]];
function Curve({ label, value, standard, disabled, set }: { label: string; value?: Ease; standard: "linear" | "smooth"; disabled: boolean; set: (e: Ease) => void }) {
  const own = Array.isArray(value), c = curveOf(value, standard), [text, setText] = useState<string>();
  const done = () => { const n = text?.split(/[\s,]+/).filter(Boolean).map(Number); setText(undefined); if (n?.length === 4 && n.every(Number.isFinite)) set(n.map((v, i) => i % 2 ? Math.max(-3, Math.min(4, v)) : Math.max(0, Math.min(1, v))) as Ease); };
  return <div className="flex items-end gap-2">
    <svg viewBox="-4 -12 48 64" className="h-10 w-8 shrink-0 rounded border border-line" aria-hidden><path d={`M0 40 C${c[0] * 40} ${40 - c[1] * 40} ${c[2] * 40} ${40 - c[3] * 40} 40 0`} fill="none" stroke="currentColor" strokeWidth="3" /></svg>
    <Choice label={label} value={own ? "own" : value as string ?? standard} options={[...EASES, ["own", "Own curve"]] as [string, string][]} disabled={disabled} set={v => set(v === "own" ? curveOf(value, standard).map(r3) as Ease : v as Ease)} />
    {own && <label className="block min-w-0 flex-1"><span className="mb-1 block text-xs text-mute">x1, y1, x2, y2</span><input className="field tabular-nums" value={text ?? c.join(", ")} disabled={disabled} onChange={e => setText(e.target.value)} onBlur={done} onKeyDown={e => { if (e.key === "Enter") done(); }} /></label>}
  </div>;
}
const REVEALED: [Reveal["kind"], string][] = [["fade", "Fade"], ["pop", "Pop"], ["rise", "Rise"], ["focus", "Out of focus"], ["left", "Left side"], ["right", "Right side"], ["top", "Top"], ["bottom", "Bottom"], ["wipe", "Wipe"], ["wipeUp", "Wipe up"], ["iris", "Growing circle"]];
function Comes({ label, value, longest, disabled, set }: { label: string; value?: Reveal; longest: number; disabled: boolean; set: (r: Reveal | null) => void }) {
  return <div className="space-y-2"><div className="grid grid-cols-2 gap-2">
    <Choice label={label} value={value?.kind ?? "none"} options={[["none", "Simply there"], ...REVEALED] as [string, string][]} disabled={disabled || longest < 0.1} set={k => set(k === "none" ? null : { ...value, kind: k as Reveal["kind"], seconds: value?.seconds ?? r2(Math.min(0.5, longest)) })} />
    {value && <Num label="Takes" unit="s" value={value.seconds} min={0.1} max={Math.min(3, longest)} disabled={disabled} set={seconds => set({ ...value, seconds })} />}
  </div></div>;
}
/** What a motion graphic says, and its colours. Only what this graphic uses is offered. */
function GraphicFields({ e, media, off, set, release }: { e: Element; media: Omit<EditMedia, "file">[]; off: boolean; set: (o: Partial<Extract<Operation, { op: "layer_edit" }>>, hold?: boolean) => void; release: () => void }) {
  const t = GRAPHICS[e.template!], f = e.fields ?? {}, uses = (k: FieldName) => t.needs.includes(k) || !!t.may?.includes(k), must = (k: FieldName) => t.needs.includes(k);
  const put = (o: Partial<Fields>, hold = false) => set({ fields: Object.fromEntries(Object.entries({ ...f, ...o }).filter(([, v]) => v !== undefined)) }, hold);
  const say = (k: "title" | "subtitle", v: string) => put({ [k]: v || (must(k) ? " " : undefined) }, true), items = f.items ?? [], stills = media.filter(m => m.role === "broll" && !m.probe.duration);
  return <>
    <Group title="What it says">
      {uses("title") && <Words label="Text" value={f.title ?? ""} max={90} disabled={off} type={v => say("title", v)} send={release} />}
      {uses("subtitle") && <Words label="Second text" value={f.subtitle ?? ""} max={90} disabled={off} type={v => say("subtitle", v)} send={release} />}
      {(uses("value") || uses("unit")) && <div className="grid grid-cols-3 gap-2">{uses("value") && <Num label="Number" value={f.value ?? 0} min={-1e9} max={1e9} step={1} disabled={off} set={value => put({ value })} />}{uses("of") && <Num label="Out of" value={f.of ?? 100} min={1} max={1e9} step={1} disabled={off} set={of => put({ of })} />}
        {uses("unit") && <label className="block min-w-0"><span className="mb-1 block text-xs text-mute">Unit</span><input className="field" maxLength={8} value={f.unit ?? ""} disabled={off} onChange={x => put({ unit: x.target.value || undefined }, true)} onBlur={release} /></label>}</div>}
      {uses("items") && <div className="space-y-2">{items.map((it, i) => <div key={i} className="flex items-end gap-2"><div className="min-w-0 flex-1"><Words label={`Line ${i + 1}`} value={it.text} max={60} disabled={off} type={v => put({ items: items.map((x, n) => n === i ? { ...x, text: v || " " } : x) }, true)} send={release} /></div>
        {t.numbers && <div className="w-20"><Num label="Value" value={it.value ?? 0} min={0} max={1e9} step={1} disabled={off} set={value => put({ items: items.map((x, n) => n === i ? { ...x, value } : x) })} /></div>}
        <button type="button" className="btn shrink-0 px-2" aria-label={`Remove line ${i + 1}`} disabled={off || (must("items") && items.length <= t.items![0])} onClick={() => put({ items: items.length > 1 ? items.filter((_, n) => n !== i) : undefined })}>×</button></div>)}
        {items.length < t.items![1] && <button type="button" className="btn" disabled={off} onClick={() => put({ items: [...items, { text: "New line", ...(t.numbers ? { value: 1 } : {}) }] })}>Add a line</button>}</div>}
      {uses("pictures") && <Choice label="Picture" value={f.pictures?.[0] ?? ""} options={[...(must("pictures") && f.pictures?.length ? [] : [["", stills.length ? "None" : "Import a picture first"] as [string, string]]), ...stills.map(m => [m.id, m.name] as [string, string])]} disabled={off || !stills.length} set={v => put({ pictures: v ? [v] : undefined })} />}
    </Group>
    <Group title="How it moves">
      <Range label="Speed" value={e.motion?.speed ?? 1} min={0.5} max={2} step={0.1} show={v => `${v.toFixed(1)}×`} disabled={off} set={speed => set({ motion: { ...e.motion, speed } })} />
      <Range label="Strength of movement" value={e.motion?.intensity ?? 1} min={0} max={2} step={0.1} disabled={off} set={intensity => set({ motion: { ...e.motion, intensity } })} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!e.motion?.spring} disabled={off} onChange={x => set({ motion: { ...e.motion, spring: x.target.checked } })} />Springs into place</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!e.motion?.exit} disabled={off} onChange={x => set({ motion: { ...e.motion, exit: x.target.checked } })} />Leaves again, part by part</label>
    </Group>
    <Group title="Look"><div className="grid grid-cols-2 gap-2">
      <Choice label="Font" value={e.font ?? "poppins"} options={Object.entries(FONT_NAMES) as [FontName, string][]} disabled={off} set={font => set({ font })} />
      <Colour label="Accent" value={e.accent} standard={t.look?.accent ?? "#7c5cff"} disabled={off} set={v => set({ accent: v ?? t.look?.accent ?? "#7c5cff" })} />
      <Colour label="Text colour" value={e.color} standard={t.look?.color ?? "#ffffff"} disabled={off} set={v => set({ color: v ?? t.look?.color ?? "#ffffff" })} />
      {t.look?.background && <Colour label="Card" value={e.background} standard={t.look.background} disabled={off} set={background => set({ background })} />}
    </div>{t.mock && <p className="text-xs text-mute">This scene is drawn, so the video marks it as an illustration.</p>}</Group>
  </>;
}
const ALIGN: ["left" | "center" | "right", string][] = [["left", "Left"], ["center", "Centre"], ["right", "Right"]];

export function Inspector({ plan, media, at, selection, onSelect, edits, disabled, onSeek }: { plan: EditPlan; media: Omit<EditMedia, "file">[]; at: { p: Placed; time: number }; selection: Selection; onSelect: (s: Selection) => void; edits: Edits; disabled: boolean; onSeek: (t: number) => void }) {
  const clip = at.p.c, { stage, run, release } = edits, num = clip.id.slice(1), speed = clip.speed ?? 1, source = r3(Math.min(clip.end, clip.start + (at.time - at.p.from) * speed));
  const shut = (layer: string) => disabled || !!plan.locks?.includes(layer), inClip = (t: number) => at.p.from + (t - clip.start) / speed;
  const pictures = media.filter(m => m.role === "broll" && !m.probe.duration), sounds = media.filter(m => m.role === "music");
  const [title, setTitle] = useState(""), [kind, setKind] = useState<"hook" | "callout" | "lowerthird" | "strike">("callout"), [card, setCard] = useState<{ title: string; subtitle: string }>(), [brand, setBrand] = useState<string>();
  useEffect(() => { setCard(undefined); setBrand(undefined); setTitle(""); }, [selection]);
  const lockedNote = (layer: string) => plan.locks?.includes(layer) && <p className="text-xs text-amber-300">This layer is locked. Unlock it in the layer list to change it.</p>;

  let body: React.ReactNode = null, name = "";
  if (selection.kind === "line" || selection.kind === "captions") {
    const c = plan.captions, off = shut("captions"), set = (o: Partial<Extract<Operation, { op: "captions" }>>) => stage({ op: "captions", ...o } as Operation), q = selection.kind === "line" && selection.clip === clip.id ? clip.captions[selection.line - 1] : undefined, line = selection.kind === "line" ? selection.line : 0;
    name = "Captions";
    const before = clip.captions[line - 2], after = clip.captions[line];
    body = <>
      {lockedNote("captions")}
      {q && <Group title={`Line ${line} of scene ${num}`}>
        <Words label="Caption text" value={q.text} max={90} disabled={off} type={text => stage({ op: "caption_edit", clip: clip.id, line, text }, true)} send={release} />
        <div className="grid grid-cols-2 gap-2">
          <Num label="Starts" unit="s of footage" value={q.start} min={before?.end ?? clip.start} max={q.end - 0.2} step={0.05} disabled={off} set={start => stage({ op: "caption_edit", clip: clip.id, line, start: r3(start) })} />
          <Num label="Ends" unit="s of footage" value={q.end} min={q.start + 0.2} max={after?.start ?? clip.end} step={0.05} disabled={off} set={end => stage({ op: "caption_edit", clip: clip.id, line, end: r3(end) })} />
        </div>
        <button type="button" className="btn" disabled={off} onClick={() => run({ op: "caption_edit", clip: clip.id, line, text: "" }).then(ok => ok && onSelect({ kind: "captions" }))}>Remove this line</button>
      </Group>}
      <Group title="Lines in this scene">
        <ol className="max-h-44 space-y-1 overflow-y-auto">{clip.captions.map((x, i) => <li key={i}><button type="button" aria-pressed={i + 1 === line} className={`w-full truncate rounded border px-2 py-1 text-left text-sm ${i + 1 === line ? "border-indigo" : "border-line"}`} onClick={() => { onSelect({ kind: "line", clip: clip.id, line: i + 1 }); onSeek(inClip(Math.min(x.end - 0.02, x.start + 0.15))); }}>{x.text || "(empty)"}</button></li>)}</ol>
        <button type="button" className="btn" disabled={off || clip.captions.some(x => x.start < source + 0.5 && x.end > source) || source + 0.5 > clip.end} onClick={() => { const next = clip.captions.find(x => x.start > source); void run({ op: "caption_add", clip: clip.id, text: "New caption", start: source, end: r3(Math.min(source + 1.5, next?.start ?? clip.end, clip.end)) }); }}>Add a line here</button>
      </Group>
      <Group title="Look of all captions">
        <div className="grid grid-cols-2 gap-2">
          <Choice label="Font" value={c.font ?? "poppins"} options={Object.entries(FONT_NAMES) as [FontName, string][]} disabled={off} set={v => set({ font: v === "poppins" ? null : v })} />
          <Choice label="Alignment" value={c.align ?? "center"} options={ALIGN} disabled={off} set={v => set({ align: v === "center" ? null : v })} />
          <Choice label="Place" value={c.y !== undefined ? "own" : c.position} options={[["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"], ...(c.y !== undefined ? [["own", "Set by hand"]] as ["own", string][] : [])]} disabled={off} set={v => { if (v !== "own") void run({ op: "captions", position: v }); }} />
          <Choice label="Movement" value={c.animation === "none" ? "none" : "rise"} options={[["rise", "Rise"], ["none", "None"]]} disabled={off} set={animation => set({ animation })} />
        </div>
        <Range label="Size" value={(CAPTION_SIZE[c.size] / CAPTION_SIZE.medium) * (c.scale ?? 1)} min={0.5} max={2} step={0.05} disabled={off} set={v => set({ size: "medium", scale: r2(v) === 1 ? null : r2(v) })} />
        <div className="grid grid-cols-3 gap-2">
          <Colour label="Text colour" value={c.color} standard="#ffffff" disabled={off} set={color => set({ color })} />
          <Colour label="Highlight" value={c.highlight} standard="#ff6257" disabled={off} set={highlight => set({ highlight })} />
          <Colour label="Background" value={c.background} standard="#0b0b0b" disabled={off} set={background => set({ background })} />
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.background === "none"} disabled={off} onChange={e => set({ background: e.target.checked ? "none" : null })} />No background</label>
      </Group>
    </>;
  } else if (selection.kind === "graphics" && clip.scene && clip.scene.template !== "talk") {
    const s = clip.scene, off = shut("graphics"), moves = FLOATING.includes(s.template);
    name = "Graphic";
    body = <>
      {lockedNote("graphics")}
      <p className="text-sm">{s.template}{s.title ? `: ${s.title}` : ""}</p>
      {moves ? <>
        <Range label="Size" value={s.scale ?? 1} min={0.3} max={2.5} step={0.05} disabled={off} set={scale => stage({ op: "graphic_style", clip: clip.id, scale })} />
        <Range label="Opacity" value={s.opacity ?? 1} min={0} max={1} disabled={off} set={opacity => stage({ op: "graphic_style", clip: clip.id, opacity })} />
        <div className="grid grid-cols-2 gap-2"><Num label="Across" unit="%" value={(s.dx ?? 0) * 100} min={-100} max={100} step={1} disabled={off} set={v => stage({ op: "graphic_style", clip: clip.id, dx: v / 100 })} /><Num label="Down" unit="%" value={(s.dy ?? 0) * 100} min={-100} max={100} step={1} disabled={off} set={v => stage({ op: "graphic_style", clip: clip.id, dy: v / 100 })} /></div>
      </> : <p className="text-xs text-mute">This graphic fills its own panel, so it can be hidden or removed but not moved.</p>}
      <button type="button" className="btn" disabled={off} onClick={() => run({ op: "graphic", clip: clip.id, template: "talk" }).then(ok => ok && onSelect({ kind: "clip" }))}>Remove the graphic</button>
    </>;
  } else if (selection.kind === "layer" && plan.elements?.some(e => e.id === selection.id)) {
    const e = plan.elements.find(x => x.id === selection.id)!, off = shut(e.id), set = (o: Partial<Extract<Operation, { op: "layer_edit" }>>, hold = false) => stage({ op: "layer_edit", layer: e.id, ...o } as Operation, hold);
    const crop = e.crop ?? { x: 0, y: 0, w: 1, h: 1 }, home = plan.clips.find(c => c.id === e.clip)!;
    const since = r3(at.time - (shows(place(plan.clips), e)?.from ?? at.time)), here = since >= 0 && since <= e.seconds;
    const edge = (side: "l" | "t" | "r" | "b", v: number) => { let { x, y, w, h } = crop; const k = Math.max(0, Math.min(0.9, v / 100)); if (side === "l") { w = x + w - k; x = k; } if (side === "t") { h = y + h - k; y = k; } if (side === "r") w = 1 - k - x; if (side === "b") h = 1 - k - y; if (w >= 0.05 && h >= 0.05) set({ crop: x || y || w < 1 || h < 1 ? { x: r3(x), y: r3(y), w: r3(w), h: r3(h) } : null }); };
    const mark = (el: Element) => { const old = (el.moves ?? []).filter(m => Math.abs(m.at - since) > 0.05), last = old.findLast(m => m.at < since); set({ moves: [...old, { at: since, x: el.x, y: el.y, scale: last?.scale ?? 1 }].sort((a, b) => a.at - b.at) }); };
    name = { text: "Title", image: "Picture", video: "Video layer", sound: "Sound", graphic: GRAPHICS[e.template ?? ""]?.name ?? "Motion graphic" }[e.kind];
    const file = media.find(m => m.id === e.asset), plays = e.kind === "video" || e.kind === "sound", whole = file?.probe.duration ?? 600, loud = e.volume ?? (e.kind === "sound" ? 1 : 0);
    body = <>
      {lockedNote(e.id)}
      {e.kind === "text" && <Group title="Text">
        <Words label="Title text" value={e.text ?? ""} max={200} disabled={off} type={text => set({ text: text || " " }, true)} send={release} />
        <div className="grid grid-cols-2 gap-2"><Choice label="Font" value={e.font ?? "poppins"} options={Object.entries(FONT_NAMES) as [FontName, string][]} disabled={off} set={font => set({ font })} /><Choice label="Alignment" value={e.align ?? "center"} options={ALIGN} disabled={off} set={align => set({ align })} /></div>
        <Range label="Letter height" value={e.size ?? 0.07} min={0.02} max={0.4} step={0.005} show={v => `${(v * 100).toFixed(1)}%`} disabled={off} set={size => set({ size })} />
        <div className="grid grid-cols-2 gap-2"><Colour label="Colour" value={e.color} standard="#ffffff" disabled={off} set={v => set({ color: v ?? "#ffffff" })} /><Colour label="Background" value={e.background} standard="#0b0b0b" clear="None" disabled={off} set={background => set({ background })} /></div>
      </Group>}
      {e.kind === "graphic" && GRAPHICS[e.template!] && <GraphicFields key={e.id} e={e} media={media} off={off} set={set} release={release} />}
      {plays && <Group title="Sound">
        {file?.probe.hasAudio ? <>
          <Range label="Volume" value={loud} min={0} max={1.5} step={0.05} disabled={off} set={volume => set({ volume })} />
          <p className="text-xs text-mute">100% is as loud as the speech.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!e.duck} disabled={off || !loud} onChange={x => set({ duck: x.target.checked ? 12 : null })} />Quieter while someone speaks</label>
          <div className="grid grid-cols-2 gap-2"><Num label="Fade in" unit="s" value={e.fadeIn ?? 0} min={0} max={10} disabled={off} set={v => set({ fade_in: v })} /><Num label="Fade out" unit="s" value={e.fadeOut ?? 0} min={0} max={10} disabled={off} set={v => set({ fade_out: v })} /></div>
        </> : <p className="text-xs text-mute">This file has no sound.</p>}
      </Group>}
      {e.kind !== "sound" && <Group title="Place">
        <div className="grid grid-cols-2 gap-2"><Num label="Across" unit="%" value={e.x * 100} min={0} max={100} step={1} disabled={off} set={v => set({ x: v / 100 })} /><Num label="Down" unit="%" value={e.y * 100} min={0} max={100} step={1} disabled={off} set={v => set({ y: v / 100 })} /></div>
        <Range label="Width" value={e.width} min={0.05} max={1.5} disabled={off} set={width => set({ width })} />
        <Range label="Rotation" value={e.rotation ?? 0} min={-180} max={180} step={1} show={v => `${v}°`} disabled={off} set={rotation => set({ rotation })} />
        <Range label="Opacity" value={e.opacity ?? 1} min={0} max={1} disabled={off} set={opacity => set({ opacity })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!e.under} disabled={off} onChange={x => set({ under: x.target.checked })} />Beneath captions and graphics</label>
      </Group>}
      {(e.kind === "image" || e.kind === "video") && <Group title="Crop"><div className="grid grid-cols-4 gap-2"><Num label="Left %" value={crop.x * 100} min={0} max={90} step={1} disabled={off} set={v => edge("l", v)} /><Num label="Top %" value={crop.y * 100} min={0} max={90} step={1} disabled={off} set={v => edge("t", v)} /><Num label="Right %" value={(1 - crop.x - crop.w) * 100} min={0} max={90} step={1} disabled={off} set={v => edge("r", v)} /><Num label="Bottom %" value={(1 - crop.y - crop.h) * 100} min={0} max={90} step={1} disabled={off} set={v => edge("b", v)} /></div></Group>}
      <Group title="Time">
        <div className="grid grid-cols-2 gap-2"><Num label="Appears" unit="s of footage" value={e.at} min={home.start} max={home.end - 0.1} disabled={off} set={v => set({ at: r3(v) })} /><Num label="Stays" unit="s" value={e.seconds} min={0.2} max={plays ? r3(whole - (e.from ?? 0)) : 600} disabled={off} set={seconds => set({ seconds })} />{plays && <Num label="Begins in its file" unit="s" value={e.from ?? 0} min={0} max={Math.max(0, r3(whole - e.seconds))} disabled={off} set={v => set({ from: r3(v) })} />}</div>
        <button type="button" className="btn" disabled={off || since < 0.2 || since > e.seconds - 0.2} onClick={() => void run({ op: "layer_split", layer: e.id, at: since })}>Divide at the playhead</button>
      </Group>
      {e.kind !== "sound" && <Group title="Coming and going">
        <Comes label="Comes" value={e.enter} longest={r2(e.seconds - (e.exit?.seconds ?? 0))} disabled={off} set={enter => set({ enter })} />
        <Comes label="Goes" value={e.exit} longest={r2(e.seconds - (e.enter?.seconds ?? 0))} disabled={off} set={exit => set({ exit })} />
      </Group>}
      {(e.kind === "image" || e.kind === "video") && <Group title="Frame">
        <div className="grid grid-cols-2 gap-2"><Choice label="Shape" value={e.mask ?? "none"} options={[["none", "As it is"], ["round", "Round corners"], ["circle", "Circle"]]} disabled={off} set={v => set({ mask: v === "none" ? null : v })} /><Colour label="Border" value={e.border} standard="#ffffff" clear="None" disabled={off} set={border => set({ border })} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!e.shadow} disabled={off} onChange={x => set({ shadow: x.target.checked })} />Shadow</label>
      </Group>}
      {e.kind !== "sound" && <Group title="Movement">
        <Range label="Smear while it moves" value={e.blur ?? 0} min={0} max={1} step={0.1} disabled={off} set={motion_blur => set({ motion_blur })} />
        {e.moves?.map((m, i) => <div key={i} className="flex items-end gap-2"><Num label="At (s)" value={m.at} min={0} max={e.seconds} disabled={off} set={v => set({ moves: e.moves!.map((k, n) => n === i ? { ...k, at: v } : k).sort((a, b) => a.at - b.at) })} /><Num label="X %" value={m.x * 100} min={0} max={100} step={1} disabled={off} set={v => set({ moves: e.moves!.map((k, n) => n === i ? { ...k, x: v / 100 } : k) })} /><Num label="Y %" value={m.y * 100} min={0} max={100} step={1} disabled={off} set={v => set({ moves: e.moves!.map((k, n) => n === i ? { ...k, y: v / 100 } : k) })} /><Num label="Size" value={m.scale} min={0.1} max={5} disabled={off} set={v => set({ moves: e.moves!.map((k, n) => n === i ? { ...k, scale: v } : k) })} /><button type="button" className="btn" aria-label={`Remove position ${i + 1}`} disabled={off} onClick={() => set({ moves: e.moves!.filter((_, n) => n !== i) })}>×</button></div>)}
        {e.moves && here && (() => { const i = e.moves.findIndex(m => m.at >= since - 0.02), n = i < 0 ? e.moves.length - 1 : i, m = e.moves[n], put = (o: object) => set({ moves: e.moves!.map((k, x) => x === n ? { ...k, ...o } : k) });
          return <div className="space-y-2 rounded-md border border-line p-2"><p className="text-xs">Position {n + 1}, at {m.at} s</p>
            <Curve label="How it gets there" value={m.ease} standard="linear" disabled={off} set={ease => put({ ease })} />
            <Range label="Turned" value={m.rotation ?? e.rotation ?? 0} min={-360} max={360} step={1} show={v => `${v}°`} disabled={off} set={rotation => put({ rotation })} />
            <Range label="Opacity there" value={m.opacity ?? e.opacity ?? 1} min={0} max={1} disabled={off} set={opacity => put({ opacity })} /></div>; })()}
        <button type="button" className="btn" disabled={off || !here} onClick={() => mark(e)}>Add a position at this moment</button>
      </Group>}
      <button type="button" className="btn" disabled={off} onClick={() => run({ op: "layer_remove", layer: e.id }).then(ok => ok && onSelect({ kind: "none" }))}>Remove this layer</button>
    </>;
  } else if (selection.kind === "audio") {
    const a = plan.audio, off = shut("audio"), set = (o: object) => stage({ op: "sound", ...o } as Operation);
    name = "Voice";
    body = <>
      {lockedNote("audio")}
      <Range label="Volume of the whole video" value={a.volume ?? 1} min={0} max={2} step={0.05} disabled={off} set={volume => set({ volume })} />
      <Range label={`Volume of scene ${num}`} value={clip.volume ?? 1} min={0} max={2} step={0.05} disabled={off} set={value => stage({ op: "volume", value, clips: [clip.id] })} />
      <div className="grid grid-cols-2 gap-2"><Num label="Fade in" unit="s" value={a.fadeIn ?? 0} min={0} max={5} disabled={off} set={v => set({ fade_in: v })} /><Num label="Fade out" unit="s" value={a.fadeOut ?? 0} min={0} max={5} disabled={off} set={v => set({ fade_out: v })} /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!a.normalize} disabled={off} onChange={e => set({ level: e.target.checked })} />Even out the loudness</label>
      <Choice label="Take out steady noise" value={a.denoise ?? "none"} options={[["none", "No"], ["light", "Light"], ["strong", "Strong"]]} disabled={off} set={denoise => set({ denoise })} />
      <p className="text-xs text-mute">Sound is heard in the rendered preview.</p>
    </>;
  } else if (selection.kind === "music") {
    const k = plan.audio.music, off = shut("music"), file = media.find(m => m.id === k?.mediaId)?.name ?? "";
    const set = (o: Partial<Extract<Operation, { op: "music" }>>) => run({ op: "music", file, volume: k?.volume ?? 0.5, ...(k?.from ? { from: k.from } : {}), fade_in: k?.fadeIn ?? 0, fade_out: k?.fadeOut ?? 0, under: k?.under ?? 18, ...o });
    name = "Background sound";
    body = <>
      {lockedNote("music")}
      {sounds.length ? <Choice label="Sound" value={file} options={[["", "None"], ...sounds.map(m => [m.name, m.name] as [string, string])]} disabled={off} set={v => void run(k ? { op: "music", file: v, volume: k.volume, fade_in: k.fadeIn ?? 0, fade_out: k.fadeOut ?? 0, under: k.under } : { op: "music", file: v, volume: 0.5, fade_in: 1, fade_out: 2, under: 18 })} /> : <p className="text-sm text-mute">Upload music you made or have a licence for under Background sound, further down this page.</p>}
      {k && <div className="grid grid-cols-2 gap-2"><Num label="Volume" unit="%" value={k.volume * 100} min={0} max={100} step={5} disabled={off} set={v => void set({ volume: v / 100 })} /><Num label="Below the voice" unit="dB" value={k.under} min={6} max={40} step={1} disabled={off} set={under => void set({ under })} /><Num label="Fade in" unit="s" value={k.fadeIn ?? 0} min={0} max={10} disabled={off} set={v => void set({ fade_in: v })} /><Num label="Fade out" unit="s" value={k.fadeOut ?? 0} min={0} max={10} disabled={off} set={v => void set({ fade_out: v })} /><Num label="Begin at" unit="s of the sound" value={k.from ?? 0} min={0} max={3600} disabled={off} set={from => void set({ from })} /></div>}
      <p className="text-xs text-mute">It is turned down by itself whenever somebody speaks.</p>
    </>;
  } else if (selection.kind === "endcard") {
    const off = shut("graphics"), v = card ?? { title: plan.cta?.title ?? "", subtitle: plan.cta?.subtitle ?? "" };
    name = "End card";
    body = <form className="space-y-2" onSubmit={e => { e.preventDefault(); void run({ op: "end_card", title: v.title.trim(), ...(v.subtitle.trim() ? { subtitle: v.subtitle.trim() } : {}) }).then(ok => ok && setCard(undefined)); }}>
      {lockedNote("graphics")}
      <label className="block"><span className="mb-1 block text-xs text-mute">Title (empty removes the card)</span><input className="field" maxLength={40} value={v.title} disabled={off} onChange={e => setCard({ ...v, title: e.target.value })} /></label>
      <label className="block"><span className="mb-1 block text-xs text-mute">Second line</span><input className="field" maxLength={40} value={v.subtitle} disabled={off} onChange={e => setCard({ ...v, subtitle: e.target.value })} /></label>
      <button className="btn" disabled={off || !card}>Apply</button>
    </form>;
  } else if (selection.kind === "brand") {
    const off = shut("brand"), v = brand ?? plan.brand ?? "";
    name = "Brand name";
    body = <form className="space-y-2" onSubmit={e => { e.preventDefault(); void run({ op: "brand", text: v.trim() }).then(ok => ok && setBrand(undefined)); }}>{lockedNote("brand")}<input className="field" aria-label="Brand name" maxLength={40} value={v} disabled={off} onChange={e => setBrand(e.target.value)} /><button className="btn" disabled={off || brand === undefined}>Apply</button></form>;
  } else {
    const off = shut("video"), keys = clip.keyframes ?? [], setKeys = (list: typeof keys) => stage({ op: "zoom_keyframes", clip: clip.id, keyframes: list });
    name = `Scene ${num}`;
    body = <>
      {lockedNote("video")}
      <Group title="Cut">
        <div className="grid grid-cols-2 gap-2"><Num label="Starts" unit="s of footage" value={clip.start} min={0} max={clip.end - 0.3} disabled={off} set={start => void run({ op: "trim", clip: clip.id, start: r3(start), end: clip.end })} /><Num label="Ends" unit="s of footage" value={clip.end} min={clip.start + 0.3} max={media.find(m => m.id === clip.mediaId)?.probe.duration ?? clip.end} disabled={off} set={end => void run({ op: "trim", clip: clip.id, start: clip.start, end: r3(end) })} /></div>
        <div className="grid grid-cols-2 gap-2">
          <Num label="Speed" value={speed} min={0.75} max={2} step={0.05} disabled={off} set={value => void run({ op: "speed", value, clips: [clip.id] })} />
          <Choice label="Starts with" value={clip.transition.type} options={[["cut", "Straight cut"], ["fade", "Fade"], ["crossfade", "Crossfade"]]} disabled={off || at.p.i === 0} set={type => void run({ op: "transition", type, clips: [clip.id] })} />
          <Choice label="Framing" value={clip.framing} options={[["crop", "Fill the frame"], ["fit", "Whole picture"]]} disabled={off} set={value => void run({ op: "framing", value, clips: [clip.id] })} />
          <Choice label="Colour of the video" value={plan.color ?? "none"} options={[["none", "As recorded"], ["natural", "Natural"], ["warm", "Warm"], ["cool", "Cool"], ["punchy", "Punchy"]]} disabled={off} set={preset => void run({ op: "color", preset })} />
        </div>
      </Group>
      <Group title="Zoom">
        <Choice label="Zoom" value={keys.length ? "own" : clip.zoom} options={[["none", "None"], ["slow", "Slow push in"], ["punch", "Closer"], ...(keys.length ? [["own", "Set by hand"]] as ["own", string][] : [])]} disabled={off} set={value => { if (value !== "own") void run({ op: "zoom", value, clips: [clip.id] }); }} />
        {keys.map((k, i) => <div key={i} className="flex items-end gap-2"><Num label="At (s)" value={k.at} min={clip.start} max={clip.end} step={0.05} disabled={off} set={v => setKeys(keys.map((x, n) => n === i ? { ...x, at: r3(v) } : x).sort((a, b) => a.at - b.at))} /><Num label="Size" value={k.scale} min={1} max={3} disabled={off} set={scale => setKeys(keys.map((x, n) => n === i ? { ...x, scale } : x))} /><Num label="X %" value={k.x * 100} min={0} max={100} step={1} disabled={off} set={v => setKeys(keys.map((x, n) => n === i ? { ...x, x: v / 100 } : x))} /><Num label="Y %" value={k.y * 100} min={0} max={100} step={1} disabled={off} set={v => setKeys(keys.map((x, n) => n === i ? { ...x, y: v / 100 } : x))} /><button type="button" className="btn" aria-label={`Remove zoom point ${i + 1}`} disabled={off} onClick={() => setKeys(keys.filter((_, n) => n !== i))}>×</button></div>)}
        {keys.length > 1 && (() => { const i = keys.findIndex((k, n) => n && k.at >= source - 0.02), n = i < 0 ? keys.length - 1 : i; return <Curve label={`How zoom point ${n + 1} is reached`} value={keys[n].ease} standard="smooth" disabled={off} set={ease => setKeys(keys.map((k, x) => x === n ? { ...k, ease } : k))} />; })()}
        <Range label="Smear while the camera zooms" value={plan.blur ?? 0} min={0} max={1} step={0.1} disabled={off} set={amount => stage({ op: "camera_blur", amount })} />
        <button type="button" className="btn" disabled={off || keys.length >= 20 || keys.some(k => Math.abs(k.at - source) < 0.05)} onClick={() => setKeys([...keys, { at: source, scale: keys.findLast(k => k.at < source)?.scale ?? 1.2, x: 0.5, y: 0.4 }].sort((a, b) => a.at - b.at))}>Add a zoom point at this moment</button>
      </Group>
      <Group title="Add to this scene">
        <input className="field" aria-label="Words for the new title or graphic" placeholder="Words to show" maxLength={60} value={title} onChange={e => setTitle(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={disabled || !title.trim()} onClick={() => run({ op: "layer_add", kind: "text", clip: clip.id, at: Math.min(source, clip.end - 0.1), text: title.trim(), seconds: 3 }).then(ok => ok && setTitle(""))}>Add title</button>
          <select className="field w-auto" aria-label="Kind of graphic" value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="callout">Callout</option><option value="hook">Headline</option><option value="lowerthird">Name label</option><option value="strike">Crossed out</option></select>
          <button type="button" className="btn" disabled={shut("graphics") || !title.trim()} onClick={() => run({ op: "graphic", clip: clip.id, template: kind, title: title.trim() }).then(ok => ok && setTitle(""))}>Add graphic</button>
        </div>
        {pictures.length > 0 && <select className="field" aria-label="Add a picture" value="" disabled={disabled} onChange={e => e.target.value && void run({ op: "layer_add", kind: "image", clip: clip.id, at: Math.min(source, clip.end - 0.1), picture: e.target.value, seconds: 3, y: 0.3 })}><option value="">Add a picture…</option>{pictures.map(m => <option key={m.id} value={m.name}>{m.name}</option>)}</select>}
        {!(plan.cta && plan.clips.at(-1)?.tail) && <button type="button" className="btn" disabled={shut("graphics")} onClick={() => onSelect({ kind: "endcard" })}>Add an end card</button>}
        {!plan.brand && <button type="button" className="btn" disabled={shut("brand")} onClick={() => onSelect({ kind: "brand" })}>Add a brand name</button>}
      </Group>
    </>;
  }
  return <section aria-label="Properties" className="min-w-0 space-y-3"><h3 className="text-sm font-medium">{name}</h3>{body}</section>;
}
