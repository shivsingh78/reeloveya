"use client";
import { useState } from "react";
import { GRAPHICS, poster } from "@/lib/edit/templates";
import type { Clip, EditMedia, EditPlan } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import type { Here } from "./library";

/** Drawn once: small pictures of the graphics, by the code that draws them in the video. Tall ones are shown smaller. */
const posters: Record<string, string> = Object.fromEntries(Object.keys(GRAPHICS).map(id => [id, poster(id)]));
const TALL: Record<string, number> = { phone: 2.3, product: 3.4, order: 3.6, ring: 4, talk: 4, closing: 4.4, bars: 4.4, path: 4.6, ticks: 4.6 };

/** Ready-made looks and moves. Each is an operation the renderer already knows, so what is chosen here is what is rendered. */
export function Effects({ plan, here, media }: { plan: EditPlan; here: Here; media: Omit<EditMedia, "file">[] }) {
  const [all, setAll] = useState(false), clip = plan.clips.find(c => c.id === here.clip), clips = all ? undefined : [here.clip], r = (n: number) => Math.round(n * 1000) / 1000;
  if (!clip) return null;
  const face = (c: Clip) => c.keyframes?.at(-1), go = (o: Operation) => void here.run(o);
  const stills = media.filter(m => m.role === "broll" && !m.probe.duration);
  /** A graphic from the playhead on, with the words of its sample, to be written over in the properties. */
  const add = (id: string) => { const t = GRAPHICS[id], { pictures: _, ...f } = t.sample, at = r(Math.min(here.source, clip.end - 0.1)); go({ op: "layer_add", kind: "graphic", template: id, clip: clip.id, at, fields: { ...f, ...(t.needs.includes("pictures") ? { pictures: [stills[0].name] } : {}) } }); };
  const tables = media.filter(m => m.role === "lut"), film = media.find(m => m.id === clip.mediaId);
  /** The speaker in a window of their own, from this moment, for when something else fills the frame. */
  const window_ = (mask: "round" | "circle", width: number) => { const from = r(Math.min(here.source, clip.end - 0.5)); go({ op: "layer_add", kind: "video", clip: clip.id, at: from, picture: film!.name, from, seconds: r(Math.max(0.5, Math.min(film!.probe.duration - from, clip.end - from))), x: 0.78, y: 0.2, width, mask, border: "#ffffff", shadow: true, under: false, enter: { kind: "pop", seconds: 0.35 } }); };
  const move = (from: number, to: number, ease?: "overshoot" | "out") => {
    const at = Math.max(clip.start, Math.min(clip.end - 0.35, here.source)), old = (clip.keyframes ?? []).filter(k => k.at < at - 0.05 || k.at > at + 0.4), near = { x: face(clip)?.x, y: face(clip)?.y }, place = near.x === undefined ? {} : near;
    go({ op: "zoom_keyframes", clip: clip.id, keyframes: [...old, { at: r(at), scale: from, ...place }, { at: r(at + 0.35), scale: to, ...place, ...(ease ? { ease } : {}) }].sort((a, b) => a.at - b.at) } as Operation);
  };
  const card = (name: string, what: string, on: boolean, fn: () => void, off = false) => (
    <li key={name}><button type="button" aria-pressed={on} disabled={here.disabled || off} onClick={fn} className={`h-full w-full rounded-md border p-2 text-left text-xs disabled:opacity-45 ${on ? "border-accent bg-accent/15" : "border-line bg-bg hover:border-mute"}`}><span className="block text-[13px] font-medium">{name}</span><span className="text-mute">{what}</span></button></li>
  );
  const group = (title: string, items: React.ReactNode) => <section className="space-y-2"><h3 className="text-xs font-medium text-mute">{title}</h3><ul className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">{items}</ul></section>;
  const first = plan.clips[0].id === clip.id, captions = plan.captions.animation ?? "rise", rough = plan.stage === "rough";
  return (
    <div className="space-y-4 p-3">
      <div role="group" aria-label="Where effects are applied" className="flex gap-1"><button type="button" className="chip" aria-pressed={!all} onClick={() => setAll(false)}>Scene {here.num}</button><button type="button" className="chip" aria-pressed={all} onClick={() => setAll(true)}>All scenes</button></div>
      {group("Camera", <>
        {card("Still", "No zoom", !all && clip.zoom === "none" && !clip.keyframes, () => go({ op: "zoom", value: "none", clips }))}
        {card("Slow push in", "Closes in gently", !all && clip.zoom === "slow", () => go({ op: "zoom", value: "slow", clips }))}
        {card("Closer", "Tighter framing", !all && clip.zoom === "punch", () => go({ op: "zoom", value: "punch", clips }))}
      </>)}
      {group("At the playhead", <>
        {card("Punch in", "Fast zoom to 1.25x", false, () => move(1, 1.25), all || (clip.keyframes?.length ?? 0) > 18)}
        {card("Pull back", "Fast zoom out to 1x", false, () => move(1.25, 1), all || (clip.keyframes?.length ?? 0) > 18)}
        {card("Snap in", "Beyond 1.25x and back", false, () => move(1, 1.25, "overshoot"), all || (clip.keyframes?.length ?? 0) > 18)}
        {card("Film smear", "Softens every zoom", (plan.blur ?? 0) > 0, () => go({ op: "camera_blur", amount: plan.blur ? 0 : 0.5 }))}
      </>)}
      {rough ? null : ["Words", "Numbers", "Cards", "Labels", "App scenes", "Closing"].map(g => <section key={g} className="space-y-2"><h3 className="text-xs font-medium text-mute">{g === "Words" ? "Motion graphics: words" : g}</h3><ul className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">{Object.entries(GRAPHICS).filter(([, t]) => t.group === g).map(([id, t]) => {
        const lacks = t.needs.includes("pictures") && !stills.length;
        return <li key={id}><button type="button" data-graphic={id} title={lacks ? "Import a picture first" : t.what} disabled={here.disabled || lacks} onClick={() => add(id)} className="h-full w-full overflow-hidden rounded-md border border-line bg-bg text-left text-xs hover:border-mute disabled:opacity-45">
          <span aria-hidden className="flex h-24 items-center justify-center overflow-hidden bg-[#4d5263]"><span className="pointer-events-none block shrink-0 font-bold" style={{ width: "20em", fontSize: TALL[id] ?? 5, color: t.look?.color ?? "#fff", lineHeight: 1.3 }} dangerouslySetInnerHTML={{ __html: posters[id] }} /></span>
          <span className="block p-1.5"><span className="block text-[13px] font-medium">{t.name}</span><span className="text-mute">{lacks ? "Needs a picture" : t.what}</span></span></button></li>; })}</ul></section>)}
      {group("The speaker in a window", <>
        {card("Round window", "From the playhead", false, () => window_("circle", 0.34), all || rough || !film)}
        {card("Soft corners", "From the playhead", false, () => window_("round", 0.38), all || rough || !film)}
      </>)}
      {group("How a scene begins", <>
        {card("Straight cut", "No transition", !all && clip.transition.type === "cut", () => go({ op: "transition", type: "cut", clips }), first && !all)}
        {card("Fade", "Through black", !all && clip.transition.type === "fade", () => go({ op: "transition", type: "fade", clips }), first && !all)}
        {card("Crossfade", "Into each other", !all && clip.transition.type === "crossfade", () => go({ op: "transition", type: "crossfade", clips }), first && !all)}
      </>)}
      {group("Colour of the whole video", ([["none", "As recorded", "No change"], ["natural", "Natural", "Small correction"], ["warm", "Warm", "Golden"], ["cool", "Cool", "Bluer"], ["punchy", "Punchy", "More contrast"]] as const).map(([preset, n, w]) => card(n, w, (plan.color ?? "none") === preset, () => go({ op: "color", preset }))))}
      {tables.length > 0 && group("Your colour tables", <>
        {card("None", "No table", !plan.lut, () => go({ op: "color_table", file: "", strength: 1 }))}
        {tables.flatMap(m => ([1, 0.5] as const).map(strength => card(`${m.name.replace(/\.cube$/i, "")}${strength < 1 ? ", half" : ""}`, strength < 1 ? "At 50%" : "Full strength", plan.lut?.mediaId === m.id && plan.lut.strength === strength, () => go({ op: "color_table", file: m.name, strength }))))}
      </>)}
      {group("Captions of the whole video", ([["rise", "Rise", "Lines move up"], ["word", "Word by word", "The spoken word is marked"], ["none", "Still", "No movement"]] as const).map(([animation, n, w]) => card(n, w, captions === animation, () => go({ op: "captions", animation }), rough)))}
      <p className="text-xs text-mute">Colour, fades and crossfades are seen in the rendered preview.</p>
    </div>
  );
}
