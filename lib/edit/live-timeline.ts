/** Direct changes to a timeline, by a person or an outside AI app. Each call makes one new version or none. */
import { scriptFor } from "./languages.ts";
import { FPS } from "./timeline.ts";
import { speechSplit } from "./pauses.ts";
import { GRAPHICS } from "./templates.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Principal } from "../auth.ts";
import { AppError, repo } from "../store.ts";
import type { Database } from "../types.ts";
import type { Operation } from "../mcp/editor-schema.ts";
import { keyword } from "./director.ts";
import { carried, sourcesOf } from "./jobs.ts";
import { note, respelled } from "./memory.ts";
import { planBody, validatePlan } from "./plan.ts";
import { applyOps, type Op } from "./revise.ts";
import type { Source } from "./select.ts";
import { owned } from "./service.ts";
import { contentWords, cueWords, figures, sameWord } from "./sound.ts";
import { grounded, incomplete, withNeed } from "./storyboard.ts";
import type { Clip, EditMedia, EditPlan, EditProject, PlanBody, SceneSpec, Fields } from "./types.ts";
import { addPlan, latestVersion, planAt } from "./versions.ts";

const round = (n: number) => Math.round(n * 1000) / 1000;
export interface By { source: "agent" | "person"; name?: string }

/** The version whose contents a version shows: undo and redo repeat an earlier one. */
const contents = (db: Database, projectId: string, version: number): EditPlan => {
  let p = planAt(db, projectId, version);
  while (p.restores) p = planAt(db, projectId, p.restores);
  return p;
};
export const undoable = (db: Database, projectId: string) => {
  const head = latestVersion(db, projectId);
  if (!head) return { undo: undefined, redo: undefined };
  const shown = contents(db, projectId, head);
  return { undo: shown.version > 1 ? { undone: shown.version, to: contents(db, projectId, shown.version - 1) } : undefined, redo: planAt(db, projectId, head).redo?.at(-1) };
};

function graphic(o: Extract<Operation, { op: "graphic" }>, c: Clip, assets: EditMedia[], said: string, project: EditProject, own = false): SceneSpec {
  const refuse = (why: string): never => { throw new AppError(why, 422); };
  if (o.template === "talk") return { template: "talk", layout: "full", reason: "The speaker" };
  // A person answers for the figures and claims they type themselves; an AI app may only repeat what was said.
  const text = (s: string) => grounded(s, `${said} ${project.brand ?? ""} ${own ? s : ""}`) ?? refuse(`"${s}" states a figure or a claim that is not said in the footage`);
  const pictures = (o.pictures ?? []).map(name => assets.find(a => a.name === name && !a.probe.duration)?.id ?? refuse(`There is no uploaded picture called "${name}"`));
  const words = cueWords(c.captions), length = c.end - c.start, items = o.items ?? [];
  const spec: SceneSpec = {
    template: o.template, reason: "Set on the timeline",
    layout: ["hook", "strike", "flow", "channels", "callout", "lowerthird"].includes(o.template) ? "full" : o.layout === "card" ? "card" : "split",
    ...(o.title ? { title: text(o.title) } : {}), ...(pictures.length ? { assets: pictures } : {}),
    ...(items.length ? { items: items.map((it, i) => {
      if (it.at !== undefined && (it.at < c.start || it.at >= c.end)) refuse(`"${it.text}" is timed at ${it.at} s, outside clip ${c.id} (${c.start} to ${c.end} s)`);
      const heard = words.find(w => contentWords(it.text).some(t => sameWord(w.word, t)))?.start;
      return { text: text(it.text), at: round(it.at ?? Math.min(c.end - 0.05, Math.max(c.start, heard ?? c.start + 0.2 + ((length - 0.6) * i) / items.length))) };
    }) } : {}),
  };
  if (o.template === "counter") {
    const known = figures(words).map(f => f.value);
    if (!known.length) refuse("A counter needs a figure that is said in that clip");
    if (o.value !== undefined && !known.includes(o.value)) refuse(`${o.value} is not said in that clip. It says ${known.join(", ")}`);
    spec.value = o.value ?? Math.max(...known);
  }
  const lacking = incomplete(spec) ?? (o.template === "broll" && !pictures.length ? "That scene needs an uploaded picture" : undefined);
  if (lacking) refuse(lacking);
  return withNeed(spec, undefined, { assets, brief: project });
}

/** Turns one request into the editor's own operations, against the timeline as it is at that moment. */
function translate(o: Operation, body: PlanBody, sources: Source[], media: EditMedia[], project: EditProject, own: boolean): Op[] {
  const assets = media.filter(m => m.role === "broll"), said = () => sources.flatMap(s => s.analysis.transcript.segments.map(t => t.text)).concat(body.clips.flatMap(x => x.captions.map(q => q.text))).join(" ");
  const written = (s: string) => { if (!own && grounded(s, `${said()} ${project.brand ?? ""}`) === null) throw new AppError(`"${s}" states a figure or a claim that is not said in the footage`, 422); return s; };
  /** The words and figures of a motion graphic, checked like any other text, and its pictures by id. */
  const shown = ({ pictures, ...f }: Omit<Fields, "pictures"> & { pictures?: string[] }): Fields => {
    for (const x of [f.title, f.subtitle, ...(f.items ?? []).map(i => i.text)]) if (x) written(x);
    for (const v of [f.value, f.of === 100 ? undefined : f.of, ...(f.items ?? []).map(i => i.value)]) if (v !== undefined) written(String(v));
    if (f.unit?.trim()) written(f.unit);
    return { ...f, ...(pictures?.length ? { pictures: pictures.map(p => media.find(m => (m.name === p || m.id === p) && m.role === "broll" && !m.probe.duration)?.id ?? (() => { throw new AppError(`There is no uploaded picture called "${p}"`, 422); })()) } : {}) };
  };
  const find = (name: string): string => {
    if (!name.startsWith("@")) return name;
    const t = Number(name.slice(1)), hits = body.clips.filter(c => t >= c.start && t < c.end);
    if (hits.length !== 1) throw new AppError(hits.length ? `Several clips play ${t} s of their footage. Use a clip id.` : `No clip plays ${t} s of the footage`, 422);
    return hits[0].id;
  };
  const many = (names?: string[]) => names?.map(find);
  const one = (name: string) => { const id = find(name); return body.clips.find(c => c.id === id) ?? (() => { throw new AppError(`There is no clip ${id}. The clips are ${body.clips.map(c => c.id).join(", ")}`, 422); })(); };
  switch (o.op) {
    case "cut": return [{ op: "cutSource", from: o.from, to: o.to, mediaId: o.media }];
    case "split": {
      // An AI app's split moves out of the middle of a word, unless it asks for the exact moment. A person's is taken as put.
      const mediaId = o.media ?? body.clips[0].mediaId, c = body.clips.find(x => x.mediaId === mediaId && o.at > x.start && o.at < x.end), heard = sources.find(s => s.media.id === mediaId)?.analysis;
      if (own || o.exact || !c || !heard) return [{ op: "split", at: o.at, mediaId: o.media }];
      const at = speechSplit(o.at, heard.transcript.segments.flatMap(s => s.words), [...heard.silences, ...(heard.pauses ?? [])], { start: c.start, min: c.start + 0.3, max: c.end - 0.3, speed: c.speed ?? 1, fps: FPS });
      return [{ op: "split", at, mediaId: o.media, ...(at !== o.at ? { asked: o.at } : {}) }];
    }
    case "trim": return [{ op: "trimClip", clip: one(o.clip).id, start: o.start, end: o.end }];
    case "remove": return [{ op: "removeClips", clips: o.clips.map(c => one(c).id) }];
    case "move": return [{ op: "move", clip: one(o.clip).id, to: o.to - 1 }];
    case "zoom": return [{ op: "zoom", value: o.value, clips: many(o.clips) ?? body.clips.map(c => c.id) }];
    case "zoom_keyframes": {
      const c = one(o.clip), cy = sources.find(s => s.media.id === c.mediaId)?.analysis.subject?.cy ?? 0.5;
      // Points already on the clip may lie outside it: a split or trim leaves them there so the zoom carries on as before.
      const far = o.keyframes.find(k => (k.at < c.start - 0.05 || k.at > c.end + 0.05) && !c.keyframes?.some(old => Math.abs(old.at - k.at) < 0.002));
      if (far) throw new AppError(`A keyframe at ${far.at} s is outside clip ${c.id} (${c.start} to ${c.end} s)`, 422);
      return [{ op: "keyframes", clip: c.id, points: o.keyframes.map(k => ({ at: round(k.at), scale: k.scale, x: k.x ?? 0.5, y: k.y ?? round(cy), ...(k.ease ? { ease: k.ease } : {}) })) }];
    }
    case "captions": {
      const { op: _op, ...set } = o, given = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined));
      if (!Object.keys(given).length) throw new AppError("Say what should change about the captions", 422);
      return [{ op: "captions", ...given } as Op];
    }
    case "caption_script": return [{ op: "captionScript", script: o.script }];
    case "captions_from_transcript": return o.from !== undefined && o.to !== undefined
      ? [{ op: "recaptionSpan", mediaId: o.media ?? body.clips[0].mediaId, from: o.from, to: o.to, script: scriptFor(project) }]
      : [{ op: "recaption", script: scriptFor(project) }];
    case "caption_text": return [{ op: "captionText", from: o.from, to: o.to }];
    case "graphic": { const c = one(o.clip); return [{ op: "scene", clip: c.id, spec: graphic(o, c, assets, said(), project, own) }]; }
    case "caption_edit": return [{ op: "captionEdit", clip: one(o.clip).id, line: o.line, text: o.text === undefined ? undefined : written(o.text), start: o.start, end: o.end }];
    case "caption_add": return [{ op: "captionAdd", clip: one(o.clip).id, text: written(o.text), start: o.start, end: o.end }];
    case "graphic_style": return [{ op: "sceneStyle", clip: one(o.clip).id, hidden: o.hidden, dx: o.dx, dy: o.dy, scale: o.scale, opacity: o.opacity }];
    case "layer_add": {
      const c = one(o.clip), { op: _op, clip: _clip, picture, under, hidden, background, crop, moves, from, volume, fade_in, fade_out, duck, enter, exit, mask, border, shadow, motion_blur, fields, ...rest } = o, plays = o.kind === "video" || o.kind === "sound";
      if (o.at < c.start || o.at >= c.end) throw new AppError(`${o.at} s is outside clip ${c.id} (${c.start} to ${c.end} s)`, 422);
      const fits = (m: EditMedia) => m.name === picture && (o.kind === "image" ? m.role === "broll" && !m.probe.duration : o.kind === "video" ? (m.role === "broll" || m.role === "raw") && m.probe.duration > 0 : m.role === "music");
      const t = o.kind === "graphic" ? GRAPHICS[o.template ?? ""] ?? (() => { throw new AppError(`Name the graphic in "template". There are: ${Object.keys(GRAPHICS).join(", ")}`, 422); })() : undefined;
      const asset = o.kind === "text" || t ? undefined : media.find(fits) ?? (() => { throw new AppError(`There is no uploaded ${{ image: "picture", video: "video", sound: "sound" }[o.kind as "image"]} called "${picture ?? ""}"`, 422); })();
      if (o.kind === "text") written(o.text ?? "");
      if (!plays && [from, volume, fade_in, fade_out, duck].some(v => v !== undefined)) throw new AppError(`A ${o.kind} layer makes no sound. from, volume, fades and duck are for video and sound layers`, 422);
      const left = plays ? round(asset!.probe.duration - (from ?? 0)) : Infinity;
      if (left < 0.2) throw new AppError(`"${asset!.name}" is only ${asset!.probe.duration.toFixed(1)} s long`, 422);
      const seconds = o.seconds ?? t?.seconds ?? Math.min(left, o.kind === "sound" ? 600 : o.kind === "video" ? 5 : 3), loud = o.kind === "sound" ? volume ?? 0.6 : volume, low = duck === undefined ? 12 : duck;
      return [{ op: "layerAdd", layer: { ...rest, clip: c.id, seconds, ...(t ? { fields: shown(fields ?? {}) } : fields ? { fields: shown(fields) } : {}), x: o.x ?? t?.x ?? 0.5, y: o.y ?? t?.y ?? (o.kind === "video" ? 0.5 : 0.3), width: o.width ?? t?.width ?? (o.kind === "text" ? 0.85 : o.kind === "video" ? 1 : 0.5), ...(asset ? { asset: asset.id } : {}), ...(under ?? o.kind === "video" ? { under: true } : {}), ...(hidden ? { hidden: true } : {}), ...(background ? { background } : {}), ...(crop ? { crop } : {}), ...(moves?.length ? { moves } : {}),
        ...(enter ? { enter } : {}), ...(exit ? { exit } : {}), ...(mask ? { mask } : {}), ...(border ? { border } : {}), ...(shadow ? { shadow: true } : {}), ...(motion_blur ? { blur: Math.max(0.1, motion_blur) } : {}),
        ...(from ? { from } : {}), ...(loud !== undefined ? { volume: loud } : {}), ...(fade_in ? { fadeIn: fade_in } : {}), ...(fade_out ? { fadeOut: fade_out } : {}), ...(plays && loud !== undefined && low ? { duck: low } : {}) } }];
    }
    case "layer_edit": {
      const { op: _op, layer, clip, moves, under, hidden, fade_in, fade_out, shadow, motion_blur, fields, ...set } = o;
      if (o.text) written(o.text);
      return [{ op: "layerEdit", id: layer, set: { ...set, ...(fields ? { fields: shown(fields) } : {}), ...(clip ? { clip: one(clip).id } : {}), ...(moves ? { moves: moves.length ? moves : null } : {}), ...(under !== undefined ? { under: under || null } : {}), ...(hidden !== undefined ? { hidden: hidden || null } : {}), ...(fade_in !== undefined ? { fadeIn: fade_in || null } : {}), ...(fade_out !== undefined ? { fadeOut: fade_out || null } : {}), ...(shadow !== undefined ? { shadow: shadow || null } : {}), ...(motion_blur !== undefined ? { blur: motion_blur ? Math.max(0.1, motion_blur) : null } : {}) } }];
    }
    case "layer_split": return [{ op: "layerSplit", id: o.layer, at: o.at }];
    case "layer_remove": return [{ op: "layerRemove", id: o.layer }];
    case "layer_order": return [{ op: "layerOrder", id: o.layer, to: o.to - 1 }];
    case "lock":
      if (!own && !o.locked) throw new AppError("Only a person can unlock a layer, in the editor.", 403);
      return [{ op: "lock", layer: o.layer, on: o.locked }];
    case "volume": return [{ op: "volume", value: o.value, clips: many(o.clips) }];
    case "sound": return [...(o.denoise ? [{ op: "denoise" as const, value: o.denoise }] : []), ...(o.level !== undefined ? [{ op: "audio" as const, normalize: o.level }] : []), ...([o.volume, o.fade_in, o.fade_out].some(v => v !== undefined) ? [{ op: "sound" as const, volume: o.volume, fadeIn: o.fade_in, fadeOut: o.fade_out }] : [])];
    case "music": {
      if (!o.file) return [{ op: "music", music: null }];
      const file = media.find(m => m.role === "music" && m.name === o.file) ?? (() => { throw new AppError(`There is no uploaded sound called "${o.file}"`, 422); })();
      if (o.from && o.from >= file.probe.duration) throw new AppError(`"${o.file}" is only ${file.probe.duration} s long`, 422);
      return [{ op: "music", music: { mediaId: file.id, volume: o.volume, ...(o.from ? { from: o.from } : {}), ...(o.fade_in ? { fadeIn: o.fade_in } : {}), ...(o.fade_out ? { fadeOut: o.fade_out } : {}), under: o.under } }];
    }
    case "transition": return [{ op: "transition", type: o.type, clips: many(o.clips) }];
    case "speed": return [{ op: "speed", value: o.value, clips: many(o.clips) }];
    case "color": return [{ op: "color", preset: o.preset }];
    case "color_table": {
      if (!o.file) return [{ op: "lut", lut: null }];
      const file = media.find(m => m.role === "lut" && m.name === o.file) ?? (() => { throw new AppError(`There is no uploaded colour table called "${o.file}"`, 422); })();
      return [{ op: "lut", lut: { mediaId: file.id, strength: o.strength } }];
    }
    case "camera_blur": return [{ op: "cameraBlur", amount: o.amount }];
    case "aspect": return [{ op: "aspect", value: o.value }];
    case "framing": return [{ op: "framing", value: o.value, clips: many(o.clips) }];
    case "brand": return [{ op: "brand", text: o.text || null }];
    default: return [];
  }
}

/** Applies all operations or none, on exactly the version the caller has seen. Model calls and renders never happen here. */
export async function applyTimeline(who: Principal, projectId: string, base: number, ops: Operation[], by: By): Promise<{ version: number; changes: string[]; repeated?: true }> {
  const key = `ops:${base}:${createHash("sha256").update(JSON.stringify(ops)).digest("hex").slice(0, 24)}`;
  const planner = { source: by.source === "agent" ? "agent" as const : "feedback" as const, model: by.name, ms: 0, note: by.source === "agent" ? `Changed by ${by.name ?? "an AI app"}` : "Changed in the editor" };
  return repo.update(db => {
    const project = owned(db, who, projectId);
    // The same call sent again, because the answer was lost, is not applied twice.
    const before = db.editPlans.find(p => p.projectId === projectId && p.key === key);
    if (before) return { version: before.version, changes: before.changes ?? [], repeated: true as const };
    const head = latestVersion(db, projectId);
    if (!head) throw new AppError("There is no timeline yet. Analyse the footage first.", 409);
    if (base !== head) throw new AppError(`The timeline is now at version ${head}, not ${base}. Read it again and make the change on that.`, 409);
    const other = db.editJobs.find(j => j.projectId === projectId && ["analyze", "plan", "compose", "revise"].includes(j.kind) && (j.status === "queued" || j.status === "running"));
    if (other) throw new AppError(`The project is busy (${other.kind}). Wait for that job, ${other.id}, or cancel it.`, 409);
    const current = planAt(db, projectId, head);

    if (ops.some(o => o.op === "undo" || o.op === "redo")) {
      if (ops.length > 1) throw new AppError("Undo and redo must be the only operation in a call", 422);
      const can = undoable(db, projectId), undo = ops[0].op === "undo";
      if (undo ? !can.undo : !can.redo) throw new AppError(`There is nothing to ${undo ? "undo" : "redo"}`, 409);
      const to = undo ? can.undo!.to : planAt(db, projectId, can.redo!), was = undo ? contents(db, projectId, head) : to;
      const body = validatePlan(planBody(to), projectId, db.editMedia);
      const changes = [`${undo ? "Undid" : "Redid"}: ${was.changes?.join(". ") || `version ${was.version}`}`.slice(0, 300)];
      const plan = addPlan(db, projectId, body, { planner: { ...planner, source: "history" }, ai: to.ai, parentVersion: to.version, changes, key });
      plan.restores = to.version;
      plan.redo = undo ? [...(current.redo ?? []), can.undo!.undone] : (current.redo ?? []).slice(0, -1);
      return { version: plan.version, changes };
    }

    const sources = sourcesOf(db, projectId, head), files = db.editMedia.filter(m => m.projectId === projectId), assets = files.filter(m => m.role === "broll"), own = by.source === "person";
    let body = planBody(current);
    const changes: string[] = [];
    if (body.stage !== "edit" && ops.some(o => ["graphic", "end_card", "captions", "graphic_style", "layer_add"].includes(o.op))) {
      if (by.source === "person") throw new AppError("Approve the rough cut first. Captions and graphics are added to the approved cut.", 409);
      // The first approval is about the web workflow. Asking for graphics here opens the rough cut as an edit, unapproved.
      body = { ...body, stage: "edit", clips: body.clips.map(c => ({ ...c, scene: c.scene ?? { template: "talk", layout: "full", reason: "The speaker" } })) };
      changes.push("Opened the rough cut for full editing");
    }
    for (const [i, o] of ops.entries()) {
      try {
        if (o.op === "end_card") {
          if (body.locks?.includes("graphics")) throw new AppError('The layer "graphics" is locked. Unlock it first.', 422);
          const last = body.clips.at(-1)!, said = sources.flatMap(s => s.analysis.transcript.segments.map(t => t.text)).join(" ");
          if (!o.title) { body = { ...body, clips: body.clips.map(c => ({ ...c, tail: undefined })) }; delete body.cta; changes.push("End card removed"); }
          else {
            for (const t of [o.title, o.subtitle ?? ""]) if (grounded(t, `${said} ${project.brand ?? ""} ${own ? t : ""}`) === null) throw new AppError(`"${t}" states a figure or a claim that is not said in the footage`, 422);
            body = { ...body, cta: { title: o.title, ...(o.subtitle ? { subtitle: o.subtitle } : {}) }, clips: body.clips.map(c => c === last ? { ...c, tail: c.tail ?? 2.4 } : c) };
            changes.push(`End card: "${o.title}"`);
          }
        } else {
          const done = applyOps(body, translate(o, body, sources, files, project, own), sources, `${project.context ?? ""} ${project.instructions ?? ""}`, assets, project);
          // The rules drop a zoom where the speaker shares the screen. Here it was asked for, so it stays until it is taken away.
          body = o.op === "graphic" ? { ...done.body, clips: done.body.clips.map((c, n) => ({ ...c, zoom: body.clips[n].zoom })) } : done.body;
          changes.push(...done.changes);
        }
        body = validatePlan(JSON.parse(JSON.stringify(body)), projectId, db.editMedia);
      } catch (e: any) {
        if (!(e instanceof AppError)) throw e;
        throw new AppError(`Operation ${i + 1} (${o.op}) was refused, so nothing was changed: ${e.message}`, e.status);
      }
    }
    for (const c of body.clips) for (const q of c.captions) if (body.stage === "edit" && q.key === undefined) { const k = keyword(q.text); if (k) q.key = k; }
    if (isDeepStrictEqual(JSON.parse(JSON.stringify(body)), JSON.parse(JSON.stringify(planBody(current))))) throw new AppError("That would change nothing: the timeline already looks like this.", 422);
    // The chosen script also holds for captions made later.
    const chosen = ops.findLast(o => o.op === "caption_script");
    if (chosen?.op === "caption_script") project.captionScript = chosen.script;
    const made = addPlan(db, projectId, body, { ai: carried(current, body), planner, parentVersion: head, changes: changes.map(c => c.slice(0, 300)), key });
    if (own) {
      const spellings = ops.flatMap(o => { const was = o.op === "caption_edit" && o.text ? current.clips.find(c => c.id === o.clip)?.captions[o.line - 1]?.text : undefined; return was && o.op === "caption_edit" ? respelled(was, o.text!) : []; });
      if (spellings.length) note(db, project.ownerId, { kind: "corrected", scope: "video", projectId, version: made.version, data: { spellings: spellings.slice(0, 20) } });
    }
    return { version: made.version, changes };
  });
}
