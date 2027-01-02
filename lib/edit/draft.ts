/** What a change that is not saved yet would look like. Only for showing it: the server alone decides what is allowed
 *  and what becomes a version. Runs in the browser, calls nothing. */
import type { Operation } from "../mcp/editor-schema.ts";
import type { Clip, PlanBody } from "./types.ts";

const apply = (target: object, set: object) => { for (const [k, v] of Object.entries(set)) { if (v === undefined) continue; if (v === null || v === false) delete (target as any)[k]; else (target as any)[k] = v; } };

export function withDraft<T extends PlanBody>(plan: T, ops: Operation[]): T {
  if (!ops.length) return plan;
  const p = structuredClone(plan), clip = (id: string) => p.clips.find(c => c.id === id);
  for (const o of ops) {
    if (o.op === "captions") { const { op: _, enabled, ...look } = o; if (look.position) { delete p.captions.x; delete p.captions.y; } apply(p.captions, look); if (enabled !== undefined) p.captions.enabled = enabled; }
    else if (o.op === "caption_edit") {
      const q = clip(o.clip)?.captions[o.line - 1];
      if (!q) continue;
      if (o.text !== undefined) { q.text = o.text; if (q.key && !o.text.toLowerCase().includes(q.key.toLowerCase())) delete q.key; }
      if (o.start !== undefined) q.start = o.start;
      if (o.end !== undefined) q.end = o.end;
    } else if (o.op === "graphic_style") { const s = clip(o.clip)?.scene; if (s) { const { op: _, clip: __, ...set } = o; apply(s, set); } }
    else if (o.op === "layer_edit") { const e = p.elements?.find(x => x.id === o.layer); if (e) { const { op: _, layer: __, fade_in, fade_out, motion_blur, ...set } = o; apply(e, { ...set, ...(motion_blur !== undefined ? { blur: motion_blur || null } : {}), fadeIn: fade_in, fadeOut: fade_out, ...(set.moves && !set.moves.length ? { moves: null } : {}) }); } }
    else if (o.op === "zoom_keyframes") { const c = clip(o.clip); if (c) { if (o.keyframes.length) { c.keyframes = o.keyframes.map(k => ({ at: k.at, scale: k.scale, x: k.x ?? 0.5, y: k.y ?? 0.5, ...(k.ease ? { ease: k.ease } : {}) })); c.zoom = "none"; } else delete c.keyframes; } }
    else if (o.op === "volume") for (const c of p.clips) { if (!o.clips || o.clips.includes(c.id)) c.volume = o.value; }
    else if (o.op === "sound") apply(p.audio, { volume: o.volume, fadeIn: o.fade_in, fadeOut: o.fade_out, ...(o.level !== undefined ? { normalize: o.level } : {}), ...(o.denoise ? { denoise: o.denoise === "none" ? null : o.denoise } : {}) });
    else if (o.op === "camera_blur") apply(p, { blur: o.amount || null });
  }
  return p;
}

/** The thing a change is about, as it stands in a version. Equal before and after means nobody else touched it, so the
 *  change may safely move on to the newer version. */
export function about(plan: PlanBody, o: Operation): string {
  const c = "clip" in o && o.clip ? plan.clips.find(x => x.id === o.clip) : undefined, look = (x?: Clip) => x && [x.start, x.end];
  switch (o.op) {
    case "captions": return JSON.stringify(plan.captions);
    case "caption_edit": return JSON.stringify([look(c), c?.captions.map(q => [q.start, q.end, q.text])]);
    case "graphic_style": return JSON.stringify([look(c), c?.scene]);
    case "layer_edit": return JSON.stringify(plan.elements?.find(e => e.id === o.layer) ?? null);
    case "sound": return JSON.stringify(plan.audio);
    case "music": return JSON.stringify(plan.audio.music ?? null);
    case "volume": return JSON.stringify(plan.clips.map(x => [x.id, x.volume]));
    case "zoom_keyframes": return JSON.stringify([look(c), c?.zoom, c?.keyframes]);
    default: return JSON.stringify(plan);
  }
}
/** Changes to the same thing become one. */
export const target = (o: Operation) => o.op === "caption_edit" ? `line:${o.clip}:${o.line}` : o.op === "graphic_style" || o.op === "zoom_keyframes" ? `${o.op}:${o.clip}` : o.op === "layer_edit" ? `layer:${o.layer}` : o.op;
export const merge = (ops: Operation[], o: Operation): Operation[] => {
  const i = ops.findIndex(x => target(x) === target(o) && x.op === o.op);
  return i < 0 ? [...ops, o] : ops.map((x, n) => n === i ? { ...x, ...o } as Operation : x);
};
