"use client";
import { useState } from "react";
import type { Clip, EditPlan } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import type { Here } from "./library";

/** Ready-made looks and moves. Each is an operation the renderer already knows, so what is chosen here is what is rendered. */
export function Effects({ plan, here }: { plan: EditPlan; here: Here }) {
  const [all, setAll] = useState(false), clip = plan.clips.find(c => c.id === here.clip), clips = all ? undefined : [here.clip], r = (n: number) => Math.round(n * 1000) / 1000;
  if (!clip) return null;
  const face = (c: Clip) => c.keyframes?.at(-1), go = (o: Operation) => void here.run(o);
  const move = (from: number, to: number) => {
    const at = Math.max(clip.start, Math.min(clip.end - 0.35, here.source)), old = (clip.keyframes ?? []).filter(k => k.at < at - 0.05 || k.at > at + 0.4), near = { x: face(clip)?.x, y: face(clip)?.y }, place = near.x === undefined ? {} : near;
    go({ op: "zoom_keyframes", clip: clip.id, keyframes: [...old, { at: r(at), scale: from, ...place }, { at: r(at + 0.35), scale: to, ...place }].sort((a, b) => a.at - b.at) } as Operation);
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
      </>)}
      {group("How a scene begins", <>
        {card("Straight cut", "No transition", !all && clip.transition.type === "cut", () => go({ op: "transition", type: "cut", clips }), first && !all)}
        {card("Fade", "Through black", !all && clip.transition.type === "fade", () => go({ op: "transition", type: "fade", clips }), first && !all)}
        {card("Crossfade", "Into each other", !all && clip.transition.type === "crossfade", () => go({ op: "transition", type: "crossfade", clips }), first && !all)}
      </>)}
      {group("Colour of the whole video", ([["none", "As recorded", "No change"], ["natural", "Natural", "Small correction"], ["warm", "Warm", "Golden"], ["cool", "Cool", "Bluer"], ["punchy", "Punchy", "More contrast"]] as const).map(([preset, n, w]) => card(n, w, (plan.color ?? "none") === preset, () => go({ op: "color", preset }))))}
      {group("Captions of the whole video", ([["rise", "Rise", "Lines move up"], ["word", "Word by word", "The spoken word is marked"], ["none", "Still", "No movement"]] as const).map(([animation, n, w]) => card(n, w, captions === animation, () => go({ op: "captions", animation }), rough)))}
      <p className="text-xs text-mute">Colour, fades and crossfades are seen in the rendered preview.</p>
    </div>
  );
}
