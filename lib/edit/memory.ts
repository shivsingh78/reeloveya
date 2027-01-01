/** What the editor remembers about a client: a style with versions, what was approved and what was turned down and why.
 *  This is a notebook, not training: no model is changed. A style changes only when a person says so, one client's
 *  memory is never used for another, and what was said about one video only stays with that video. */
import { constants, copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Principal } from "../auth.ts";
import { AppError, log, newId, now, repo } from "../store.ts";
import type { Database } from "../types.ts";
import { planSchema } from "./plan.ts";
import { fromDescription } from "./references.ts";
import type { Example, Recall } from "./recall.ts";
import { mediaPath, projectDir } from "./render.ts";
import { applyOps, parseFeedback, type Op } from "./revise.ts";
import type { Source } from "./select.ts";
import { owned } from "./service.ts";
import { contentWords } from "./sound.ts";
import { planDuration } from "./timeline.ts";
import { TEMPLATES, type Characteristics, type Client, type ClientStyle, type EditMedia, type EditPlan, type EditProject, type MemoryEvent, type PlanBody, type StyleRules } from "./types.ts";
import { latestVersion, planAt } from "./versions.ts";

const text = (max: number) => z.string().trim().min(1).max(max).transform(s => s.replace(/[<>{}`]/g, "").replace(/\s+/g, " "));
const plan = planSchema.shape;
export const styleSchema = z.strictObject({
  captions: plan.captions.omit({ enabled: true }).partial().optional(),
  zoom: z.enum(["none", "punch", "slow"]).optional(), transition: z.enum(["cut", "fade", "crossfade"]).optional(), pace: z.enum(["fast", "medium", "slow"]).optional(),
  color: plan.color, brand: text(40).optional(), targetSec: z.number().int().min(5).max(600).optional(),
  rules: z.array(text(200)).max(20).optional(), spellings: z.array(z.strictObject({ heard: text(40), written: text(40) })).max(100).optional(),
  avoid: z.array(z.enum(TEMPLATES)).max(TEMPLATES.length).optional(), pictures: z.array(z.string().min(1).max(40)).max(10).optional(),
});
const checked = (input: unknown): StyleRules => {
  const r = styleSchema.safeParse(input);
  if (!r.success) throw new AppError(`That style is not valid: ${r.error.issues[0].path.join(".")} ${r.error.issues[0].message}`, 422);
  return JSON.parse(JSON.stringify(r.data)); // without empty fields
};

/** The second style on top of the first. Lists are joined; a word respelled again takes the later spelling. */
export function merged(a: StyleRules, b: StyleRules): StyleRules {
  const captions = { ...a.captions, ...b.captions };
  if (b.captions?.position && b.captions.y === undefined) { delete captions.x; delete captions.y; } // a named place replaces one set by hand
  const join = <T,>(x: T[] = [], y: T[] = [], key: (v: T) => string = v => JSON.stringify(v).toLowerCase()) => [...new Map([...x, ...y].map(v => [key(v), v])).values()];
  const rules = join(a.rules, b.rules).slice(-20), spellings = join(a.spellings, b.spellings, s => s.heard.toLowerCase()).slice(-100), avoid = join(a.avoid, b.avoid), pictures = join(a.pictures, b.pictures).slice(-10);
  return { ...a, ...b, ...(Object.keys(captions).length ? { captions } : {}), ...(rules.length ? { rules } : {}), ...(spellings.length ? { spellings } : {}), ...(avoid.length ? { avoid } : {}), ...(pictures.length ? { pictures } : {}) };
}

/** The lasting part of a request in words. What names a clip or a moment belongs to one video and is left out. */
export function rulesIn(words: string, seconds = 60): StyleRules {
  const { ops, unread } = parseFeedback(words, seconds), out: StyleRules = {};
  for (const o of ops) {
    if ("clips" in o && o.clips?.length) continue;
    if (o.op === "captions") { const { op: _op, enabled: _on, ...look } = o; out.captions = { ...out.captions, ...Object.fromEntries(Object.entries(look).filter(([, v]) => v !== null && v !== undefined)) }; if (!Object.keys(out.captions).length) delete out.captions; }
    else if (o.op === "zoom") out.zoom = o.value;
    else if (o.op === "transition") out.transition = o.type;
    else if (o.op === "color") out.color = o.preset;
    else if (o.op === "brand" && o.text) out.brand = o.text;
    else if (o.op === "targetDuration") out.targetSec = Math.round(o.seconds);
    else if (o.op === "captionText") out.spellings = [...(out.spellings ?? []), { heard: o.from, written: o.to }];
  }
  const rules = unread.map(u => u.trim().slice(0, 200)).filter(u => u.length > 3 && !/\b(clip|scene)s? #?\d/i.test(u));
  return checked({ ...out, ...(rules.length ? { rules: rules.slice(0, 20) } : {}) });
}
const empty = (r: StyleRules) => !Object.keys(r).length;

/** The look of a finished version, as rules for the next videos. */
export function lookOf(body: PlanBody): StyleRules {
  const { enabled: _on, ...captions } = body.captions, moves = body.clips.slice(1).map(c => c.transition.type);
  const common = moves.length ? [...new Set(moves)].sort((a, b) => moves.filter(t => t === b).length - moves.filter(t => t === a).length)[0] : undefined;
  return checked({ captions, color: body.color, ...(body.brand ? { brand: body.brand } : {}), ...(common ? { transition: common } : {}) });
}

export function client(db: Database, who: Principal, id: string): Client {
  const c = db.clients.find(x => x.id === id && x.ownerId === who.id);
  if (!c) throw new AppError("Client not found", 404);
  return c;
}
const versionsOf = (db: Database, id: string) => db.clientStyles.filter(s => s.clientId === id).sort((a, b) => b.version - a.version);
const styleOf = (db: Database, id?: string) => id ? versionsOf(db, id)[0] : undefined;
/** What belongs to a client follows its projects: a project given to another client takes its history along. */
const eventsOf = (db: Database, clientId: string) => {
  const mine = new Set(db.editProjects.filter(p => p.clientId === clientId).map(p => p.id)), gone = new Set(db.editMemory.filter(e => e.kind === "forgotten").map(e => e.of));
  return db.editMemory.filter(e => e.kind !== "forgotten" && !gone.has(e.id) && (e.projectId ? mine.has(e.projectId) : e.clientId === clientId));
};

/** Adds to the notebook. Entries are never changed; the same one is not written twice. Run inside repo.update. */
export function note(db: Database, ownerId: string, e: Omit<MemoryEvent, "id" | "at" | "ownerId">) {
  if (e.key && db.editMemory.some(x => x.key === e.key && x.ownerId === ownerId)) return;
  db.editMemory.push({ ...JSON.parse(JSON.stringify(e)), id: newId(), ownerId, at: now() });
}

function addStyle(db: Database, who: Principal, c: Client, rules: StyleRules, why: string, base?: number, restores?: number): ClientStyle {
  const head = styleOf(db, c.id);
  if (base !== undefined && base !== (head?.version ?? 0)) throw new AppError(`This client's style is now at version ${head?.version ?? 0}, not ${base}. Look at it again, then save.`, 409);
  if (head && JSON.stringify(merged(head.rules, {})) === JSON.stringify(merged(rules, {}))) throw new AppError("The client's style already says that", 422);
  if (rules.pictures?.some(id => !db.editMedia.some(m => m.id === id && m.role === "broll" && db.editProjects.some(p => p.id === m.projectId && p.ownerId === who.id && p.clientId === c.id)))) throw new AppError("A picture of this style is not from a project of this client", 422);
  const s: ClientStyle = { id: newId(), ownerId: who.id, clientId: c.id, version: (head?.version ?? 0) + 1, rules: checked(rules), why: why.slice(0, 300), by: who.id, createdAt: now(), ...(restores ? { restores } : {}) };
  db.clientStyles.push(s);
  note(db, who.id, { kind: "style", scope: "style", clientId: c.id, reason: s.why, data: { version: s.version } });
  log(db, `Style of ${c.name} is now version ${s.version}`, who.id);
  return s;
}

const named = (v: unknown) => { const name = String(v ?? "").trim().slice(0, 60); if (!name) throw new AppError("Give the client a name"); return name; };
export async function createClient(who: Principal, input: { name?: unknown }) {
  const name = named(input.name);
  return repo.update(db => {
    const mine = db.clients.filter(c => c.ownerId === who.id);
    if (mine.some(c => c.name.toLowerCase() === name.toLowerCase())) throw new AppError("There is already a client with that name", 409);
    if (mine.length >= 200) throw new AppError("Client limit reached", 429);
    const c: Client = { id: newId(), ownerId: who.id, name, createdAt: now() };
    db.clients.push(c);
    return c;
  });
}
export async function listClients(who: Principal) {
  const db = await repo.read();
  return db.clients.filter(c => c.ownerId === who.id).map(c => ({ ...c, style: styleOf(db, c.id)?.version ?? 0, projects: db.editProjects.filter(p => p.clientId === c.id).length })).sort((a, b) => a.name.localeCompare(b.name));
}

/** What keeps coming back in different videos. Offered, never applied by itself. */
export function suggestions(db: Database, clientId: string): { rules: StyleRules; why: string }[] {
  const now_ = styleOf(db, clientId)?.rules ?? {}, seen = new Map<string, { rules: StyleRules; projects: Set<string>; what: string }>();
  const count = (rules: StyleRules, what: string, projectId: string) => { const k = JSON.stringify(rules).toLowerCase(), x = seen.get(k) ?? { rules, what, projects: new Set<string>() }; x.projects.add(projectId); seen.set(k, x); };
  for (const e of eventsOf(db, clientId)) {
    if (!e.projectId) continue;
    for (const s of e.data?.spellings ?? []) count({ spellings: [s] }, `"${s.heard}" was corrected to "${s.written}"`, e.projectId);
    if (e.kind !== "rejected" || !e.data?.rules) continue;
    for (const [k, v] of Object.entries(e.data.rules.captions ?? {})) count({ captions: { [k]: v } }, `captions ${k} ${v}`, e.projectId);
    for (const k of ["zoom", "transition", "color"] as const) if (e.data.rules[k]) count({ [k]: e.data.rules[k] }, `${k} ${e.data.rules[k]}`, e.projectId);
  }
  return [...seen.values()].filter(x => x.projects.size >= 2 && JSON.stringify(merged(now_, x.rules)) !== JSON.stringify(merged(now_, {})))
    .map(x => ({ rules: x.rules, why: `${x.what}, in ${x.projects.size} videos` })).slice(0, 10);
}

export async function clientDetail(who: Principal, id: string) {
  const db = await repo.read(), c = client(db, who, id), names = new Map(db.editProjects.map(p => [p.id, p.name]));
  const pictures = db.editMedia.filter(m => m.role === "broll" && !m.probe.duration && db.editProjects.some(p => p.id === m.projectId && p.clientId === id));
  return {
    client: c, styles: versionsOf(db, id), suggestions: suggestions(db, id), pictures: pictures.map(m => ({ id: m.id, name: m.name, project: names.get(m.projectId) })),
    projects: db.editProjects.filter(p => p.clientId === id).map(p => ({ id: p.id, name: p.name })),
    events: eventsOf(db, id).slice(-60).reverse().map(({ key: _k, ownerId: _o, ...e }) => ({ ...e, project: e.projectId ? names.get(e.projectId) : undefined })),
  };
}
export async function changeClient(who: Principal, id: string, input: Record<string, unknown>) {
  const action = String(input.action ?? ""), base = Number(input.base);
  await repo.update(db => {
    const c = client(db, who, id), head = styleOf(db, id)?.rules ?? {};
    if (["save", "restore", "add"].includes(action) && !Number.isInteger(base)) throw new AppError("Say which version of the style this change was made on");
    if (action === "rename") c.name = named(input.name);
    else if (action === "save") addStyle(db, who, c, checked(input.rules), String(input.why ?? "").trim() || "Changed by hand", base);
    else if (action === "add") addStyle(db, who, c, merged(head, checked(input.rules)), String(input.why ?? "").trim() || "Suggestion accepted", base);
    else if (action === "restore") {
      const old = versionsOf(db, id).find(s => s.version === Number(input.version));
      if (!old) throw new AppError("That version of the style does not exist", 404);
      addStyle(db, who, c, old.rules, `Back to version ${old.version}`, base, old.version);
    } else if (action === "forget") {
      const e = eventsOf(db, id).find(x => x.id === input.event);
      if (!e) throw new AppError("That entry does not exist", 404);
      note(db, who.id, { kind: "forgotten", scope: e.scope, of: e.id, clientId: id });
    } else throw new AppError("Unknown action");
  });
  return clientDetail(who, id);
}
/** Removes the client and everything remembered about it. Its projects and videos stay. */
export async function removeClient(who: Principal, id: string) {
  await repo.update(db => {
    client(db, who, id);
    const mine = new Set(db.editProjects.filter(p => p.clientId === id).map(p => p.id));
    db.editMemory = db.editMemory.filter(e => e.clientId !== id && !(e.projectId && mine.has(e.projectId))); // forgotten entries too
    db.clientStyles = db.clientStyles.filter(s => s.clientId !== id);
    for (const p of db.editProjects) if (p.clientId === id) { delete p.clientId; p.updatedAt = now(); }
    db.clients = db.clients.filter(c => c.id !== id);
  });
  return { ok: true };
}

/** The pictures every video of a client may use, copied in so that each project stays complete by itself. */
function bringPictures(db: Database, project: EditProject) {
  for (const id of styleOf(db, project.clientId)?.rules.pictures ?? []) {
    const m = db.editMedia.find(x => x.id === id);
    if (!m || !existsSync(mediaPath(m)) || db.editMedia.some(x => x.projectId === project.id && x.role === "broll" && x.sha256 === m.sha256)) continue;
    const copy: EditMedia = { ...m, id: newId(), projectId: project.id, createdAt: now() };
    copy.file = `${copy.id}${path.extname(m.file)}`;
    mkdirSync(path.join(projectDir(project.id), "broll"), { recursive: true });
    copyFileSync(mediaPath(m), mediaPath(copy), constants.COPYFILE_EXCL);
    db.editMedia.push(copy);
  }
}
export function setClient(db: Database, who: Principal, project: EditProject, clientId: unknown) {
  if (clientId) { project.clientId = client(db, who, String(clientId)).id; bringPictures(db, project); } else delete project.clientId;
  project.updatedAt = now();
}

const SCOPES = ["video", "project", "style"] as const;
/** What a person wants kept of a request: for this video only, for this project, or as a new version of the client's style. */
export function keep(db: Database, who: Principal, project: EditProject, input: { text: string; scope?: unknown; version?: number; key?: string }) {
  const scope = SCOPES.find(s => s === (input.scope ?? "video"));
  if (!scope) throw new AppError("Say whether this is for this video, this project or the client's style");
  const head = latestVersion(db, project.id), rules = rulesIn(input.text, head ? planDuration(planAt(db, project.id, head).clips) : 60);
  if (scope !== "video" && empty(rules)) throw new AppError("That is about this video only, so there is nothing to keep for others. Choose “This video only”.", 422);
  if (scope === "style") {
    if (!project.clientId) throw new AppError("Choose the client of this project first", 409);
    const c = client(db, who, project.clientId);
    addStyle(db, who, c, merged(styleOf(db, c.id)?.rules ?? {}, rules), `From “${project.name}”: ${input.text}`);
  } else if (scope === "project") { project.style = merged(project.style ?? {}, rules); project.updatedAt = now(); }
  note(db, who.id, { kind: "rejected", scope, projectId: project.id, version: input.version, reason: input.text.slice(0, 600), data: { rules }, key: input.key });
}

export async function projectMemory(who: Principal, projectId: string, input?: Record<string, unknown>) {
  if (input) await repo.update(db => {
    const p = owned(db, who, projectId), action = String(input.action ?? "");
    if (action === "client") setClient(db, who, p, input.clientId);
    else if (action === "note") {
      const words = String(input.text ?? "").trim().slice(0, 600);
      if (words.length < 3) throw new AppError("Say what is wrong");
      keep(db, who, p, { text: words, scope: input.scope, version: latestVersion(db, p.id) || undefined });
    } else if (action === "look") {
      if (!p.clientId) throw new AppError("Choose the client of this project first", 409);
      const body = planAt(db, p.id, Number(input.version));
      if (body.stage !== "edit") throw new AppError("The rough cut has no style yet. Save the look of a full edit.", 409);
      addStyle(db, who, client(db, who, p.clientId), merged(styleOf(db, p.clientId)?.rules ?? {}, lookOf(body)), `The look of “${p.name}”, version ${body.version}`);
    } else if (action === "clear") { delete p.style; p.updatedAt = now(); }
    else throw new AppError("Unknown action");
  });
  const db = await repo.read(), p = owned(db, who, projectId), s = styleOf(db, p.clientId);
  return { clientId: p.clientId ?? null, style: s ? { version: s.version, rules: s.rules } : null, project: p.style ?? null, clients: db.clients.filter(c => c.ownerId === who.id).map(c => ({ id: c.id, name: c.name })), used: db.editPlans.findLast(x => x.projectId === projectId && x.memory)?.memory ?? null };
}

/** Called when a full edit is approved: what worked, in numbers and short words. */
export function remember(db: Database, project: EditProject, p: EditPlan) {
  const seconds = planDuration(p.clips), job = db.editJobs.findLast(j => j.projectId === project.id && j.kind === "preview" && j.planVersion === p.version && j.status === "completed");
  const count = new Map<string, number>();
  for (const w of contentWords(`${project.context ?? ""} ${p.clips.flatMap(c => c.captions.map(q => q.text)).join(" ")}`)) if (w.length > 2) count.set(w.toLowerCase(), (count.get(w.toLowerCase()) ?? 0) + 1);
  const first = p.clips[0];
  note(db, project.ownerId, { kind: "approved", scope: "video", projectId: project.id, version: p.version, key: `approved:${project.id}:${p.version}`, data: {
    about: [...count].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([w]) => w), hook: first.scene?.template === "hook" ? first.scene.title : undefined, opening: first.captions[0]?.text,
    graphics: p.clips.map(c => c.scene?.template ?? "talk").filter(t => t !== "talk").slice(0, 20), seconds: Math.round(seconds), cutsPerMinute: Math.round((p.clips.length - 1) / Math.max(1, seconds) * 60),
    look: lookOf(p), score: job?.info?.score, findings: [...new Set(job?.info?.findings?.map(f => f.code) ?? [])].slice(0, 20) } });
}
/** A caption corrected by hand: which word was heard and how it should be written. Larger rewording says nothing about spelling. */
export function respelled(was: string, is: string): { heard: string; written: string }[] {
  const clean = (s: string) => s.split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "")).filter(Boolean), a = clean(was), b = clean(is);
  if (a.length !== b.length) return [];
  const out = a.flatMap((heard, i) => heard === b[i] ? [] : [{ heard: heard.slice(0, 40), written: b[i].slice(0, 40) }]);
  return out.length && out.length <= Math.max(1, a.length / 2) && out.every(x => x.heard.length > 1 && x.written.length > 1) ? out : [];
}

const traits = (r: StyleRules): Characteristics => JSON.parse(JSON.stringify({ pace: r.pace, transition: r.transition, zoom: r.zoom, captionPosition: r.captions?.position, captionSize: r.captions?.size }));

/** `reader` is who will see the words. Words of another project go only where that project's own permission allows. */
export function recall(db: Database, project: EditProject, reader: "local" | "openai" | "anthropic" | "app"): Recall {
  const s = styleOf(db, project.clientId), about = new Set(contentWords(`${project.context ?? ""} ${project.instructions ?? ""} ${db.editAnalyses.filter(a => a.projectId === project.id).flatMap(a => a.transcript.segments.map(t => t.text)).join(" ")}`).map(w => w.toLowerCase()));
  const allowed = (id: string) => { const p = db.editProjects.find(x => x.id === id); return !!p && (reader === "local" || (reader === "app" ? !!p.sharing?.text : p.cloud?.provider === reader)); };
  const latest = new Map<string, MemoryEvent>();
  if (project.clientId) for (const e of eventsOf(db, project.clientId)) if (e.kind === "approved" && e.projectId !== project.id && allowed(e.projectId!)) latest.set(e.projectId!, e);
  const examples = [...latest.values()].map((e, i) => ({ e, i, near: (e.data?.about ?? []).filter(w => about.has(w)).length })).sort((a, b) => b.near - a.near || b.i - a.i).slice(0, 3)
    .map(({ e: { projectId, data: d } }): Example => JSON.parse(JSON.stringify({ project: projectId!, hook: d!.hook, opening: d!.opening?.slice(0, 80), graphics: [...new Set(d!.graphics)], seconds: d!.seconds, cutsPerMinute: d!.cutsPerMinute })));
  return { clientId: project.clientId, style: s?.version, rules: merged(s?.rules ?? {}, project.style ?? {}), base: traits(s?.rules ?? {}), own: traits(project.style ?? {}), examples };
}
/** Puts the remembered style on a plan, through the same operations a person uses. What the person typed for this video wins. */
export function applyStyle(body: PlanBody, r: StyleRules, sources: Source[], project: EditProject, assets: EditMedia[], part: "rough" | "edit"): { body: PlanBody; changes: string[] } {
  const typed = fromDescription(project.instructions ?? ""), changes: string[] = [];
  const run = (ops: Op[]) => { const done = applyOps(body, ops, sources, "", assets, project); body = done.body; return done.changes; };
  const attempt = (o: Op) => { try { changes.push(...run([o])); } catch (e) { if (!(e instanceof AppError)) throw e; } }; // a rule that does not fit this footage is left out
  if (r.color) attempt({ op: "color", preset: r.color });
  if (r.brand && !project.brand) attempt({ op: "brand", text: r.brand });
  const { position, size, ...look } = r.captions ?? {};
  const captions = { ...look, ...(position && !typed.captionPosition && look.y === undefined ? { position } : {}), ...(size && !typed.captionSize ? { size } : {}) };
  if (typed.captionPosition) { delete captions.x; delete captions.y; }
  if (Object.keys(captions).length) attempt({ op: "captions", ...captions });
  if (part === "rough") return { body, changes };
  if (r.zoom && !typed.zoom) { const full = body.clips.filter(c => (c.scene?.layout ?? "full") === "full").map(c => c.id); if (full.length) attempt({ op: "zoom", value: r.zoom, clips: r.zoom === "punch" ? full.filter((_, i) => i % 2) : full }); }
  const unwanted = body.clips.filter(c => c.scene && r.avoid?.includes(c.scene.template)).map(c => c.id);
  if (unwanted.length) attempt({ op: "visual", on: false, clips: unwanted });
  for (const s of r.spellings ?? []) {
    const word = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${s.heard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}])`, "giu"), before = changes.length;
    for (const c of body.clips.map(c => c.id)) for (let i = 0; i < body.clips.find(x => x.id === c)!.captions.length; i++) {
      const q = body.clips.find(x => x.id === c)!.captions[i], to = q.text.replace(word, () => s.written);
      if (to !== q.text && to.length <= 90) attempt({ op: "captionEdit", clip: c, line: i + 1, text: to });
    }
    if (changes.length > before) changes.splice(before, changes.length, `Spelling "${s.written}"`);
  }
  return { body, changes };
}
