/** Projects, uploads and references. Every lookup goes through the owner check. */
import { SCRIPTS, SPOKEN, spoken } from "./languages.ts";
import { LUT_BYTES, parseLut } from "./lut.ts";
import { readFileSync, chmodSync, createWriteStream, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Principal } from "../auth.ts";
import { aiChoice, config } from "../env.ts";
import { editingProblem } from "../ai/registry.ts";
import { AppError, log, newId, now, repo } from "../store.ts";
import type { Database } from "../types.ts";
import { setClient } from "./memory.ts";
import { probeImage, probeMedia, probeSound, sha256 } from "./media.ts";
import { mediaPath, projectDir } from "./render.ts";
import { fromDescription, fromObservation, normalizeUrl } from "./references.ts";
import { transcriptionProblem } from "./transcribe.ts";
import type { Aspect, EditMedia, EditPlan, EditProject, EditReference, PlanSummary } from "./types.ts";

const EXT = [".mp4", ".mov", ".webm"], IMAGES = [".png", ".jpg", ".jpeg"];
const SOUND_TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac" }, SOUNDS = Object.keys(SOUND_TYPES);

/** 404 rather than 403, so project ids of other users cannot be probed. */
export function owned(db: Database, who: Principal, projectId: string): EditProject {
  const p = db.editProjects.find(x => x.id === projectId && x.ownerId === who.id);
  if (!p) throw new AppError("Editing project not found", 404);
  return p;
}
const touch = (db: Database, id: string) => { const p = db.editProjects.find(x => x.id === id); if (p) p.updatedAt = now(); };

/** What the user wants from this edit. Everything is bounded text; none of it is executed. */
function brief(input: Record<string, unknown>) {
  const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max) || undefined;
  const target = Number(input.targetSec);
  return {
    context: text(input.context, 600), instructions: text(input.instructions, 600), brand: text(input.brand, 40),
    ...("language" in input ? { language: spoken(String(input.language ?? ""))?.id || undefined } : {}),
    ...("captionScript" in input ? { captionScript: SCRIPTS.find(x => x.id === input.captionScript)?.id } : {}),
    targetSec: Number.isFinite(target) && target >= 5 && target <= 600 ? Math.round(target) : undefined,
  };
}

export async function updateBrief(who: Principal, projectId: string, input: Record<string, unknown>) {
  return repo.update(db => {
    const p = owned(db, who, projectId);
    if (input.language && !spoken(String(input.language))) throw new AppError(`Unknown language. Choose one of: ${SPOKEN.map(l => l.id || "automatic").join(", ")}`);
    // Only what was sent is changed: setting the language must not empty the brand or the instructions.
    const next = Object.fromEntries(Object.entries(brief(input)).filter(([k]) => k in input));
    if ("language" in next && next.language !== p.language && db.editJobs.some(j => j.projectId === projectId && j.kind === "analyze" && (j.status === "queued" || j.status === "running")))
      throw new AppError("The footage is being transcribed. Cancel that or wait for it before changing the language.", 409);
    Object.assign(p, next, { updatedAt: now() });
    return p;
  });
}

export async function createProject(who: Principal, input: { name?: unknown; aspect?: unknown; [key: string]: unknown }) {
  const name = String(input.name ?? "").trim().slice(0, 80);
  if (!name) throw new AppError("Give the project a name");
  const aspect = (input.aspect ?? "9:16") as Aspect;
  if (aspect !== "9:16") throw new AppError("Only vertical 9:16 reels are supported for now");
  return repo.update(db => {
    if (db.editProjects.filter(p => p.ownerId === who.id).length >= 1000) throw new AppError("Project limit reached", 429);
    const p: EditProject = { id: newId(), ownerId: who.id, name, aspect, createdAt: now(), updatedAt: now(), ...brief(input) };
    db.editProjects.unshift(p);
    if (input.clientId) setClient(db, who, p, input.clientId);
    log(db, `Editing project created: ${name}`, who.id);
    return p;
  });
}

export async function listProjects(who: Principal) {
  return (await repo.read()).editProjects.filter(p => p.ownerId === who.id);
}

/** What the history list needs to know about a version. */
export const summary = ({ id, version, createdAt, planner, parentVersion, changes, stage, restores, redo, feedback }: EditPlan): PlanSummary => ({ id, version, createdAt, planner, parentVersion, changes, stage, restores, redo, feedback });

export async function projectDetail(who: Principal, projectId: string) {
  const db = await repo.read();
  const project = owned(db, who, projectId);
  const mine = <T extends { projectId: string }>(list: T[]) => list.filter(x => x.projectId === projectId);
  const c = config().edit, problem = transcriptionProblem(project.language);
  return {
    project,
    media: mine(db.editMedia).map(({ file: _f, ...m }) => m),
    analyses: mine(db.editAnalyses).map(({ earlier, later, ...a }) => ({ ...a, frames: a.frames.map(f => ({ t: f.t })),
      history: (earlier ?? []).map(({ note, at }) => ({ note, at })), redo: later?.length ?? 0 })),
    references: mine(db.editReferences),
    // The newest version whole; earlier ones by name only. Their contents are asked for when they are looked at.
    plans: mine(db.editPlans).sort((a, b) => b.version - a.version).map((p, i) => i ? summary(p) : p),
    jobs: mine(db.editJobs).slice().reverse(),
    observations: db.insights.slice(0, 30).map(i => ({ id: i.id, topic: i.topic, analysed: !!i.analysis })),
    capabilities: {
      transcription: { available: !problem, detail: problem || `Local Faster-Whisper, model ${c.transcribeModel}` },
      cloud: { provider: aiChoice() === "openai" || aiChoice() === "anthropic" ? aiChoice() as "openai" | "anthropic" : null, problem: editingProblem({ cloud: { provider: aiChoice() } }) },
      visual: { available: false, detail: "No visual model. The configured Ollama model reads text only, so nothing about the picture is understood." },
    },
    limits: { maxFileMb: Math.round(c.maxFileBytes / 1048576), maxDurationSec: c.maxDurationSec, maxFiles: c.maxFiles },
  };
}

/** Streams the request body to disk (never into memory), then checks what it actually is. */
export async function addMedia(who: Principal, projectId: string, input: { name: string; role: string; rights: boolean }, body: ReadableStream<Uint8Array> | null) {
  const c = config().edit;
  owned(await repo.read(), who, projectId);
  if (input.role !== "raw" && input.role !== "reference" && input.role !== "broll" && input.role !== "music" && input.role !== "lut") throw new AppError("Unknown upload type");
  if (!input.rights) throw new AppError("Confirm you have the right to use this video");
  const name = path.basename(input.name || "").replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(-80);
  const ext = path.extname(name).toLowerCase();
  const image = input.role === "broll" && IMAGES.includes(ext), sound = input.role === "music", table = input.role === "lut", allowed = table ? [".cube"] : sound ? SOUNDS : EXT, most = table ? LUT_BYTES : c.maxFileBytes;
  if (!image && !allowed.includes(ext)) throw new AppError(`Allowed file types: ${[...allowed, ...(input.role === "broll" ? IMAGES : [])].join(", ")}`);
  if (!body) throw new AppError("The upload was empty");

  const role = input.role, id = newId(), dir = path.join(projectDir(projectId), role);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${id}.part`), final = path.join(dir, `${id}${ext}`);
  try {
    let size = 0;
    const limit = new Transform({
      transform(chunk, _e, done) {
        size += chunk.length;
        done(size > most ? new AppError(`File must be ${Math.round(most / 1048576)} MB or smaller`, 413) : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(body as any), limit, createWriteStream(tmp, { flags: "wx" }));
    if (!size) throw new AppError("The upload was empty");
    const probe = table ? (parseLut(readFileSync(tmp, "utf8")), { duration: 0, width: 0, height: 0, fps: 0, videoCodec: "", hasAudio: false, container: "cube" }) : image ? await probeImage(tmp) : sound ? await probeSound(tmp) : await probeMedia(tmp);
    if (!sound && probe.duration > c.maxDurationSec) throw new AppError(`Video must be ${c.maxDurationSec} seconds or shorter`, 413);
    const hash = await sha256(tmp);
    renameSync(tmp, final);
    chmodSync(final, 0o444); // originals are never rewritten
    const media: EditMedia = { id, projectId, role, name, file: `${id}${ext}`, sha256: hash, sizeBytes: size, createdAt: now(), probe };
    return await repo.update(db => {
      owned(db, who, projectId);
      const own = db.editMedia.filter(m => m.projectId === projectId);
      if (own.some(m => m.role === role && m.sha256 === hash)) throw new AppError("This file is already in the project", 409);
      if (own.filter(m => m.role === role).length >= c.maxFiles) throw new AppError(`A project can hold ${c.maxFiles} ${role} files`, 429);
      db.editMedia.push(media);
      if (role === "reference") db.editReferences.push({
        id: newId(), projectId, createdAt: now(), kind: "video", key: `video:${hash}`, label: name, mediaId: id,
        status: "pending", characteristics: {}, limitations: ["Not analysed yet."],
      });
      touch(db, projectId);
      const { file: _f, ...shown } = media;
      return shown;
    });
  } catch (e) {
    rmSync(tmp, { force: true });
    rmSync(final, { force: true });
    throw e;
  }
}

export async function addReference(who: Principal, projectId: string, input: { url?: unknown; description?: unknown; insightId?: unknown }) {
  return repo.update(db => {
    owned(db, who, projectId);
    const base = { id: newId(), projectId, createdAt: now() };
    let ref: EditReference;
    if (input.url) {
      const url = normalizeUrl(input.url);
      if (!url) throw new AppError("Enter a valid web address");
      ref = { ...base, kind: "url", key: `url:${url}`, label: url, url, status: "unavailable", characteristics: {},
        limitations: ["Only the address is stored. The video behind a link is not downloaded, so nothing was measured. Upload a copy you may use, or describe the style."] };
    } else if (input.insightId) {
      const insight = db.insights.find(i => i.id === input.insightId);
      if (!insight) throw new AppError("Observation not found", 404);
      const read = fromObservation(insight);
      ref = { ...base, kind: "observation", key: `observation:${insight.id}`, label: insight.topic, insightId: insight.id, url: insight.sourceUrl,
        text: read.text || undefined, status: read.text ? "usable" : "unavailable", characteristics: read.characteristics, limitations: read.limitations };
    } else {
      const text = String(input.description ?? "").trim().slice(0, 600);
      if (text.length < 5) throw new AppError("Describe the editing style in a few words");
      ref = { ...base, kind: "description", key: `text:${text.toLowerCase().replace(/\s+/g, " ")}`, label: text.slice(0, 80), text,
        status: "usable", characteristics: fromDescription(text), limitations: [] };
    }
    const own = db.editReferences.filter(r => r.projectId === projectId);
    if (own.some(r => r.key === ref.key)) throw new AppError("That reference is already in the project", 409);
    if (own.length >= 20) throw new AppError("A project can hold 20 references", 429);
    db.editReferences.push(ref);
    touch(db, projectId);
    return ref;
  });
}

/** Removing an uploaded reference video also removes its copy, so it can be uploaded again. Raw footage is never touched. */
export async function removeReference(who: Principal, projectId: string, refId: string) {
  const gone = await repo.update(db => {
    owned(db, who, projectId);
    const ref = db.editReferences.find(r => r.id === refId && r.projectId === projectId);
    const media = db.editMedia.find(m => m.id === ref?.mediaId && m.projectId === projectId && m.role === "reference");
    db.editReferences = db.editReferences.filter(r => r !== ref);
    if (media) {
      db.editMedia = db.editMedia.filter(m => m !== media);
      db.editAnalyses = db.editAnalyses.filter(a => a.mediaId !== media.id);
    }
    return media;
  });
  if (gone) rmSync(mediaPath(gone), { force: true });
  return { ok: true };
}

/** Path of one of the caller's files or frames. The client never supplies a path. */
export async function mediaFile(who: Principal, projectId: string, mediaId: string, frame?: number) {
  const db = await repo.read();
  owned(db, who, projectId);
  const m = db.editMedia.find(x => x.id === mediaId && x.projectId === projectId);
  if (!m) throw new AppError("File not found", 404);
  if (frame === undefined) return { file: mediaPath(m), type: m.file.endsWith(".png") ? "image/png" : /\.jpe?g$/.test(m.file) ? "image/jpeg" : m.role === "music" ? SOUND_TYPES[path.extname(m.file)] ?? "application/octet-stream" : m.file.endsWith(".webm") ? "video/webm" : m.file.endsWith(".mov") ? "video/quicktime" : "video/mp4" };
  const f = db.editAnalyses.find(a => a.mediaId === mediaId && a.projectId === projectId)?.frames[frame];
  if (!f) throw new AppError("Frame not found", 404);
  return { file: path.join(projectDir(projectId), "frames", path.basename(f.file)), type: "image/jpeg" };
}
