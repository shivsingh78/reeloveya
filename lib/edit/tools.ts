/** What the editing agent may do. Each tool turns its arguments into one validated operation on the timeline;
 *  there is no tool for files, commands, markup or timings the footage does not contain. */
import { z } from "zod";
import { applyOps, type Op } from "./revise.ts";
import { grounded, withNeed } from "./storyboard.ts";
import { validatePlan } from "./plan.ts";
import { planDuration } from "./timeline.ts";
import type { Context } from "./director.ts";
import type { Source } from "./select.ts";
import { LAYOUTS, TEMPLATES, type EditMedia, type PlanBody, type SceneSpec } from "./types.ts";

export const TOOLS = [
  "timeline", "transcript", "assets",
  "set_scene", "set_zoom", "set_transition", "captions", "fix_caption",
  "trim_scene", "cut_range", "remove_scene", "move_scene", "speed", "color", "shorten", "set_hook", "set_end_card",
] as const;

export const callSchema = z.object({
  tool: z.enum(TOOLS), scene: z.number().int().min(0).max(200), template: z.string().max(20), layout: z.string().max(10),
  title: z.string().max(80), items: z.array(z.string().max(60)).max(4), file: z.string().max(120), value: z.string().max(20),
  from: z.number().min(0).max(86_400), to: z.number().min(0).max(86_400),
});
export type ToolCall = z.infer<typeof callSchema>;

export const TOOL_GUIDE = `timeline: list the scenes. transcript(scene): the words of one scene. assets: uploaded pictures.
set_scene(scene, template, layout, title, items, file): change what is on screen. template: ${TEMPLATES.join(", ")}. layout: full (speaker fills the frame), split (graphic above the speaker), card (full-screen graphic, voice continues).
set_zoom(scene, value none|slow|punch). set_transition(scene, value cut|fade|crossfade).
captions(value on|off|large|medium|top|middle|bottom). fix_caption(title = the wrong words, items[0] = the correct words).
trim_scene(scene, from, to): seconds from the start of that scene to keep. cut_range(from, to): seconds of the whole video to remove.
remove_scene(scene). move_scene(scene, to = new position). speed(scene, value 0.75-2). color(value none|natural|warm|cool|punchy).
shorten(to = target seconds). set_hook(title). set_end_card(title).
Unused arguments are "", 0 or [].`;

export interface Workspace { body: PlanBody; sources: Source[]; ctx: Context; media: EditMedia[]; projectId: string; said: string; changes: string[] }

const list = <T extends string>(v: string, allowed: readonly T[], what: string): T => {
  if (!(allowed as readonly string[]).includes(v)) throw new Error(`${what} must be one of ${allowed.join(", ")}`);
  return v as T;
};

/** Runs one call. The return value is what the model is told; a thrown error is told to it too. */
export function runTool(w: Workspace, call: ToolCall): string {
  const at = (n: number) => {
    const i = w.body.clips.findIndex(c => c.id === `c${n}`);
    if (i < 0) throw new Error(`There is no scene ${n}`);
    return w.body.clips[i];
  };
  const apply = (op: Op) => {
    const out = applyOps(w.body, [op], w.sources, "", w.ctx.assets, w.ctx.brief);
    // Checked after every step, so a bad change is reported while the model can still correct it.
    w.body = validatePlan(out.body, w.projectId, w.media);
    w.changes.push(...out.changes);
    return `Done: ${out.changes.join("; ")}`;
  };
  const text = (s: string) => {
    const clean = grounded(s, w.said);
    if (clean === null) throw new Error(`"${s}" states a figure or claim that was neither said nor asked for`);
    return clean;
  };

  if (call.tool === "timeline") {
    let from = 0;
    return w.body.clips.map(c => {
      const length = (c.end - c.start) / (c.speed ?? 1);
      const line = `scene ${c.id.slice(1)}: ${from.toFixed(1)}-${(from + length).toFixed(1)}s ${c.scene?.template ?? "clip"}/${c.scene?.layout ?? "full"} zoom ${c.zoom} "${c.captions.map(q => q.text).join(" ").slice(0, 50)}"`;
      from += length;
      return line;
    }).join("\n").slice(0, 2400) + `\ntotal ${planDuration(w.body.clips).toFixed(1)}s`;
  }
  if (call.tool === "transcript") return at(call.scene).captions.map(q => q.text).join(" ").slice(0, 600) || "No words";
  if (call.tool === "assets") return w.ctx.assets.map(a => a.name).join(", ").slice(0, 600) || "No pictures uploaded";

  if (call.tool === "set_scene") {
    const clip = at(call.scene), template = list(call.template, TEMPLATES, "template");
    const layout = call.layout ? list(call.layout, LAYOUTS, "layout") : template === "talk" ? "full" : "split";
    const file = call.file ? w.ctx.assets.find(a => a.name === call.file) : undefined;
    if (call.file && !file) throw new Error(`No uploaded picture is called "${call.file}"`);
    const words = call.items.map(text).filter(Boolean).map(t => t.slice(0, 30));
    const length = clip.end - clip.start;
    const spec: SceneSpec = {
      template, layout: template === "talk" ? "full" : layout, reason: "Set by the editing agent on your request",
      ...(call.title ? { title: text(call.title).slice(0, 60) } : {}),
      ...(words.length ? { items: words.map((t, i) => ({ text: t, at: Math.round((clip.start + 0.2 + ((length - 0.6) * i) / words.length) * 1000) / 1000 })) } : {}),
      ...(file ? { assets: [file.id] } : {}),
    };
    if (template === "counter") {
      const n = Number((spec.title?.match(/\d+/) ?? call.value.match(/\d+/) ?? clip.captions.map(q => q.text).join(" ").match(/\d+/))?.[0]);
      if (!Number.isFinite(n)) throw new Error("A counter needs a figure that is said");
      spec.value = n;
    }
    return apply({ op: "scene", clip: clip.id, spec: withNeed(spec, undefined, w.ctx) });
  }
  if (call.tool === "set_zoom") return apply({ op: "zoom", value: list(call.value, ["none", "slow", "punch"], "value"), clips: [at(call.scene).id] });
  if (call.tool === "set_transition") return apply({ op: "transition", type: list(call.value, ["cut", "fade", "crossfade"], "value"), clips: [at(call.scene).id] });
  if (call.tool === "captions") {
    const v = list(call.value, ["on", "off", "large", "medium", "top", "middle", "bottom"], "value");
    return apply(v === "on" || v === "off" ? { op: "captions", enabled: v === "on" } : v === "large" || v === "medium" ? { op: "captions", size: v } : { op: "captions", position: v });
  }
  if (call.tool === "fix_caption") return apply({ op: "captionText", from: call.title, to: call.items[0] ?? "" });
  if (call.tool === "trim_scene") { const c = at(call.scene); return apply({ op: "trimClip", clip: c.id, start: c.start + call.from, end: Math.min(c.end, c.start + call.to) }); }
  if (call.tool === "cut_range") return apply({ op: "cutRange", from: call.from, to: call.to });
  if (call.tool === "remove_scene") return apply({ op: "removeClips", clips: [at(call.scene).id] });
  if (call.tool === "move_scene") return apply({ op: "move", clip: at(call.scene).id, to: Math.max(0, Math.round(call.to) - 1) });
  if (call.tool === "speed") return apply({ op: "speed", value: Number(call.value), clips: call.scene ? [at(call.scene).id] : undefined });
  if (call.tool === "color") return apply({ op: "color", preset: list(call.value, ["none", "natural", "warm", "cool", "punchy"], "value") });
  if (call.tool === "shorten") return apply({ op: "targetDuration", seconds: Math.max(5, call.to) });
  if (call.tool === "set_hook") return apply({ op: "hook", text: text(call.title).slice(0, 60) });
  return apply({ op: "cta", text: text(call.title).slice(0, 40) });
}
