/** Analysis, planning and preview run one at a time through the shared job queue. */
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { Principal } from "../auth.ts";
import { unloadOllama } from "../ai/ollama.ts";
import { aiChoice, config } from "../env.ts";
import { enqueueJob, isLive, registerHandler } from "../jobs/queue.ts";
import { AppError, newId, now, repo } from "../store.ts";
import { detectFades, detectQuality, detectScenes, detectSilences, extractFrame, silenceThreshold } from "./media.ts";
import { findSubject } from "./subject.ts";
import { runAgent } from "./agent.ts";
import { makePlan, planBody, validatePlan } from "./plan.ts";
import { planDuration } from "./timeline.ts";
import { applyOps, parseFeedback, type Op } from "./revise.ts";
import { directorProblem, storyboard } from "./direct-ai.ts";
import { addPlan, latestVersion, planAt, requireApproval } from "./versions.ts";
import { fromAnalysis } from "./references.ts";
import { mediaPath, projectDir, renderPlan } from "./render.ts";
import { owned } from "./service.ts";
import { reliability, TRANSCRIBER, transcribe, transcriptionProblem } from "./transcribe.ts";
import type { Database } from "../types.ts";
import type { EditJob, EditJobKind, EditMedia, MediaAnalysis } from "./types.ts";

const MAX_ATTEMPTS = 2, QUEUE = "edit";
const active = (j: EditJob) => j.status === "queued" || j.status === "running";

export interface JobInput { planVersion?: number; feedback?: string; key?: string }
const output = (j: EditJob) => path.join(projectDir(j.projectId), `${j.kind}s`, j.file ?? "");

export async function startJob(who: Principal, projectId: string, kind: EditJobKind, input: number | JobInput = {}): Promise<EditJob> {
  const { planVersion, feedback, key } = typeof input === "number" ? { planVersion: input } as JobInput : input;
  await reconcileEdits();
  const job = await repo.update(db => {
    owned(db, who, projectId);
    // The same request made again, by a retry or a second click, is the same job.
    const keyed = key ? db.editJobs.find(j => j.projectId === projectId && j.key === key) : undefined;
    if (keyed) return keyed;
    const raw = db.editMedia.filter(m => m.projectId === projectId && m.role === "raw");
    if (!raw.length) throw new AppError("Upload raw footage first", 409);
    if (kind === "plan" && raw.some(m => !db.editAnalyses.some(a => a.mediaId === m.id))) throw new AppError("Analyse the footage first", 409);
    const needsPlan = kind === "preview" || kind === "export" || kind === "revise" || kind === "compose";
    if (needsPlan) planAt(db, projectId, planVersion!);
    if (kind === "export") requireApproval(db, projectId, planVersion!);
    let text: string | undefined;
    if (kind === "revise") {
      text = String(feedback ?? "").trim().slice(0, String(feedback).startsWith("lines:") ? 30_000 : 600);
      if (text.length < 3) throw new AppError("Say what should change");
      if (planVersion !== latestVersion(db, projectId) && !/version \d+/i.test(text))
        throw new AppError("A newer version exists. Reload and give feedback on the latest one.", 409);
    }
    const same = db.editJobs.filter(j => j.projectId === projectId && j.kind === kind && (kind === "analyze" || kind === "plan" || j.planVersion === planVersion));
    const running = same.find(active);
    if (running) {
      if (kind === "revise" && running.feedback !== text) throw new AppError("Another change to this version is still being applied", 409);
      if (key) running.key ??= key;
      return running;
    }
    const done = kind === "preview" || kind === "export" ? same.find(j => j.status === "completed" && j.file && existsSync(output(j))) : undefined;
    if (done) return done;
    if (db.editJobs.filter(active).length >= 5) throw new AppError("The queue is full. Wait for a job to finish.", 429);
    const j: EditJob = { id: newId(), projectId, kind, status: "queued", createdAt: now(), attempts: 0, progress: "Waiting", planVersion, baseVersion: kind === "revise" ? planVersion : undefined, feedback: text, key };
    db.editJobs.push(j);
    return j;
  });
  if (job.status === "queued") await enqueueJob(job.id, execute, QUEUE);
  return job;
}

/** Stops waiting work and asks running work to stop at its next step. */
export async function cancelJobs(who: Principal, projectId: string) {
  return repo.update(db => {
    owned(db, who, projectId);
    const stopped = db.editJobs.filter(j => j.projectId === projectId && active(j));
    for (const j of stopped) Object.assign(j, { status: "cancelled", progress: "Cancelled", finishedAt: now() });
    return stopped.length;
  });
}

export async function retryJob(who: Principal, projectId: string, jobId: string) {
  const job = await repo.update(db => {
    owned(db, who, projectId);
    const j = db.editJobs.find(x => x.id === jobId && x.projectId === projectId);
    if (!j) throw new AppError("Job not found", 404);
    if (j.status !== "failed" && j.status !== "cancelled") throw new AppError("Only a failed or cancelled job can be retried", 409);
    if (j.kind === "export") requireApproval(db, projectId, j.planVersion!);
    if (db.editJobs.some(x => x.projectId === projectId && x.kind === j.kind && x.planVersion === j.planVersion && active(x))) throw new AppError("This work is already running", 409);
    Object.assign(j, { status: "queued", attempts: 0, progress: "Waiting", error: undefined, finishedAt: undefined });
    return j;
  });
  await enqueueJob(job.id, execute, QUEUE);
  return job;
}

export async function reconcileEdits() {
  const pending = (await repo.read()).editJobs.filter(j => active(j) && !isLive(j.id));
  for (const j of pending) {
    if (j.attempts >= MAX_ATTEMPTS) await patch(j.id, { status: "failed", finishedAt: now(), error: "Interrupted by a restart twice. Retry when ready." });
    else await enqueueJob(j.id, execute, QUEUE);
  }
}

const patch = (id: string, p: Partial<EditJob>) => repo.update(db => {
  const j = db.editJobs.find(x => x.id === id);
  if (j) Object.assign(j, p);
});

async function analyzeMedia(m: EditMedia, note: (t: string) => Promise<unknown>, language = ""): Promise<MediaAnalysis> {
  const file = mediaPath(m), frames = path.join(projectDir(m.projectId), "frames"), work = path.join(projectDir(m.projectId), "work", `analysis-${m.id}`);
  for (const d of [frames, work]) mkdirSync(d, { recursive: true });
  try {
    await note(`Finding scene changes in ${m.name}`);
    const scenes = await detectScenes(file);
    await note(`Finding silences in ${m.name}`);
    const noise = m.probe.hasAudio ? await silenceThreshold(file) : -35;
    const silences = m.probe.hasAudio ? await detectSilences(file, m.probe.duration, noise) : [];
    const pauses = m.probe.hasAudio ? await detectSilences(file, m.probe.duration, noise + 3, 0.12) : [];
    await note(`Checking picture quality of ${m.name}`);
    const quality = m.role === "raw" ? await detectQuality(file) : [];
    const fades = m.role === "reference" ? await detectFades(file) : 0;
    await note(`Sampling frames from ${m.name}`);
    const points = [0, ...scenes, m.probe.duration];
    const mids = points.slice(1).map((end, i) => (points[i] + end) / 2);
    const picked = mids.length <= 6 ? mids : Array.from({ length: 6 }, (_, i) => mids[Math.floor((i * mids.length) / 6)]);
    const shots: MediaAnalysis["frames"] = [];
    for (const [i, t] of picked.entries()) {
      const name = `${m.id}-${i}.jpg`;
      await extractFrame(file, Math.round(t * 100) / 100, path.join(frames, name));
      if (existsSync(path.join(frames, name))) shots.push({ t: Math.round(t * 100) / 100, file: name });
    }
    const found = m.role === "raw" ? await findSubject(file, m.probe.duration, work) : {};
    await note(`Transcribing ${m.name}`);
    const transcript = await speech(m, silences, work, language);
    return { id: m.id, projectId: m.projectId, mediaId: m.id, sha256: m.sha256, createdAt: now(), scenes, silences, pauses, quality, fades, frames: shots, transcript, visual: "unavailable", ...found };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

const speech = async (m: EditMedia, silences: [number, number][], work: string, language = "") => m.probe.hasAudio
  ? reliability(await transcribe(mediaPath(m), work, language), silences, m.probe.duration) : { status: "no-audio" as const, detail: "The file has no audio track", segments: [] };

// A different spoken language or speech model means the words are heard again; corrections live in the plans.
const speechStale = (a: MediaAnalysis, language = "") => !transcriptionProblem() && (a.transcript.status === "unavailable" || a.transcript.status === "failed"
  || (a.transcript.status !== "no-audio" && ((a.transcript.language ?? "") !== language || (!!a.transcript.model && a.transcript.model !== config().edit.transcribeModel)))
  || (a.transcript.status === "unreliable" && (a.transcript.model !== config().edit.transcribeModel || a.transcript.version !== TRANSCRIBER)));
const faceStale = (a: MediaAnalysis) => !!config().edit.transcribePython && /^Face detection failed|^OpenCV/.test(a.subjectNote ?? "");

/** Repeats only the stages that failed; scenes, silences and quality are kept. */
async function refresh(m: EditMedia, a: MediaAnalysis, note: (t: string) => Promise<unknown>, language = ""): Promise<MediaAnalysis> {
  const work = path.join(projectDir(m.projectId), "work", `analysis-${m.id}`);
  mkdirSync(work, { recursive: true });
  try {
    const next = { ...a };
    if (faceStale(a)) { delete next.subjectNote; Object.assign(next, await findSubject(mediaPath(m), m.probe.duration, work)); }
    if (speechStale(a, language)) { await note(`Transcribing ${m.name}`); next.transcript = await speech(m, a.silences, work, language); }
    return next;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** Reuses earlier work: the same bytes are not analysed twice, unless a stage failed and can now succeed. */
async function runAnalysis(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const mine = new Set(db.editProjects.filter(p => p.ownerId === project.ownerId).map(p => p.id));
  // B-roll is only shown, never cut up or transcribed, so it needs no analysis.
  for (const m of db.editMedia.filter(x => x.projectId === job.projectId && x.role !== "broll")) {
    let result = db.editAnalyses.find(a => a.mediaId === m.id);
    if (!result || speechStale(result, project.language ?? "") || faceStale(result)) {
      const twin = db.editAnalyses.find(a => a.mediaId !== m.id && a.sha256 === m.sha256 && mine.has(a.projectId) && !speechStale(a) && !faceStale(a));
      if (twin) {
        mkdirSync(path.join(projectDir(m.projectId), "frames"), { recursive: true });
        const frames = twin.frames.map((f, i) => {
          const file = `${m.id}-${i}.jpg`;
          copyFileSync(path.join(projectDir(twin.projectId), "frames", f.file), path.join(projectDir(m.projectId), "frames", file));
          return { t: f.t, file };
        });
        result = { ...twin, id: m.id, projectId: m.projectId, mediaId: m.id, frames };
      } else result = result ? await refresh(m, result, note, project.language ?? "") : await analyzeMedia(m, note, project.language ?? "");
    }
    const analysis = result;
    await repo.update(d => {
      d.editAnalyses = [...d.editAnalyses.filter(a => a.mediaId !== m.id), analysis];
      const ref = d.editReferences.find(r => r.mediaId === m.id && r.projectId === m.projectId);
      if (ref) Object.assign(ref, { status: "usable", ...fromAnalysis(m, analysis) });
    });
  }
}

async function runPlan(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const sources = sourcesOf(db, job.projectId);
  await note(aiChoice() === "ollama" ? "Asking the local model for edit choices" : "Building a rule-based plan");
  const { planner, ...body } = await makePlan({ projectId: job.projectId, aspect: project.aspect, sources, refs: db.editReferences.filter(r => r.projectId === job.projectId), brief: project, broll: db.editMedia.filter(m => m.projectId === job.projectId && m.role === "broll") });
  // The rough cut is judged on its cuts and framing alone. Graphics and captions come after it is approved.
  const rough = { ...body, stage: "rough" as const, captions: { ...body.captions, enabled: false }, clips: body.clips.map(c => ({ ...c, zoom: "none" as const, callout: undefined, broll: undefined })) };
  return repo.update(d => addPlan(d, job.projectId, rough, { planner, key: `plan:${job.id}` }).version); // earlier versions are never changed
}

async function runCompose(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const assets = db.editMedia.filter(m => m.projectId === job.projectId && m.role === "broll");
  const made = await storyboard(planBody(planAt(db, job.projectId, job.planVersion!)), sourcesOf(db, job.projectId), { brief: project, assets }, note);
  const body = validatePlan(made.body, job.projectId, db.editMedia);
  return repo.update(d => addPlan(d, job.projectId, body, { planner: made.planner, parentVersion: job.planVersion, changes: [`Composed ${body.clips.length} scenes from the approved rough cut`], key: `compose:${job.id}` }).version);
}

const sourcesOf = (db: Database, projectId: string) => db.editMedia.filter(m => m.projectId === projectId && m.role === "raw")
  .map(media => ({ media, analysis: db.editAnalyses.find(a => a.mediaId === media.id)! })).filter(s => s.analysis);

/** A new version made from an earlier one by the requested changes only. */
async function runRevision(job: EditJob, note: (t: string) => Promise<unknown>) {
  const started = Date.now();
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const base = planAt(db, job.projectId, job.baseVersion!);
  await note("Reading the feedback");
  // Corrected transcript lines arrive as data from the transcript editor, not as a sentence to interpret.
  const corrected = job.feedback!.startsWith("lines:");
  const { ops, unread } = corrected ? { ops: [{ op: "lines", lines: JSON.parse(job.feedback!.slice(6)) } as Op], unread: [] as string[] } : parseFeedback(job.feedback!, planDuration(base.clips));
  // Common requests are read by rules, at once. The agent is for everything else.
  const useAgent = unread.length > 0 && !directorProblem();
  if (!ops.length && !useAgent) throw new AppError(`Nothing was changed: "${unread.join("; ").slice(0, 200)}" was not understood. Try wording such as "remove clip 2", "captions bigger", "no zoom" or "make it 30 seconds".`, 422);
  const revert = ops.find(o => o.op === "revert");
  const from = revert ? planAt(db, job.projectId, revert.version) : base;
  const sources = sourcesOf(db, job.projectId), broll = db.editMedia.filter(m => m.projectId === job.projectId && m.role === "broll");
  const applied = applyOps(planBody(from), ops.filter(o => o.op !== "revert"), sources, `${project.context ?? ""} ${project.instructions ?? ""}`, broll, project);
  const changes = [...(revert ? [`Restored version ${revert.version}`] : []), ...applied.changes];
  let body = validatePlan(applied.body, job.projectId, db.editMedia), model: string | undefined, note_ = "Read by rules";
  if (useAgent) {
    const said = sources.flatMap(s => s.analysis.transcript.segments.map(t => t.text)).concat(body.clips.flatMap(c => c.captions.map(q => q.text))).join(" ");
    const workspace = { body, sources, ctx: { brief: project, assets: broll }, media: db.editMedia, projectId: job.projectId, said, changes: [] as string[] };
    try {
      const done = await runAgent(unread.join(". "), workspace, note);
      body = workspace.body;
      changes.push(...workspace.changes);
      model = done.model;
      note_ = `Editing agent: ${done.summary || done.trace.at(-1) || ""}`.slice(0, 300);
    } catch (e: any) {
      // What the rules already did is kept; the rest is reported, not silently dropped.
      if (!changes.length) throw e;
      changes.push(`Not done: ${String(e?.message).slice(0, 120)}`);
    } finally { await unloadOllama(); }
  } else changes.push(...unread.map(u => `Not understood, so not changed: "${u.slice(0, 80)}"`));
  return repo.update(d => {
    if (latestVersion(d, job.projectId) !== base.version && !revert) throw new AppError("A newer version was made meanwhile. Give the feedback again.", 409);
    return addPlan(d, job.projectId, body, { planner: { source: "feedback", model, ms: Date.now() - started, note: note_ }, parentVersion: from.version, changes, feedback: job.feedback!.startsWith("lines:") ? "Transcript corrected" : job.feedback, key: `revise:${job.id}` }).version;
  });
}

class Cancelled extends Error {}
type Listener = (projectId: string) => unknown;
const hooks = globalThis as unknown as { rvJobListener?: Listener };
/** The workflow is told when a job ends, so it can take its next step. */
export const onJobEnd = (listener: Listener) => { hooks.rvJobListener = listener; };

async function execute(id: string) {
  const job = await repo.update(db => {
    const j = db.editJobs.find(x => x.id === id);
    if (!j || !active(j)) return null;
    Object.assign(j, { status: "running", attempts: j.attempts + 1, progress: "Starting" });
    return structuredClone(j);
  });
  if (!job) return;
  const started = Date.now();
  const note = async (progress: string) => {
    if ((await repo.read()).editJobs.find(j => j.id === id)?.status === "cancelled") throw new Cancelled();
    await patch(id, { progress });
  };
  try {
    let done: Partial<EditJob> = {};
    if (job.kind === "analyze") await runAnalysis(job, note);
    else if (job.kind === "plan") done = { planVersion: await runPlan(job, note) };
    else if (job.kind === "compose") done = { planVersion: await runCompose(job, note) };
    else if (job.kind === "revise") done = { planVersion: await runRevision(job, note) };
    else {
      const db = await repo.read();
      if (job.kind === "export") requireApproval(db, job.projectId, job.planVersion!);
      if (aiChoice() === "ollama") await unloadOllama();
      const plan = planAt(db, job.projectId, job.planVersion!);
      done = await renderPlan(plan, db.editMedia.filter(m => m.projectId === job.projectId), id, job.kind as "preview" | "export", note);
    }
    // Local tools only: there is no provider charge to record.
    if (aiChoice() === "ollama" && job.kind === "compose") await unloadOllama();
    await note("Done");
    await patch(id, { ...done, status: "completed", finishedAt: now(), error: undefined, ms: Date.now() - started, estimatedCostUsd: 0 });
  } catch (e: any) {
    if (!(e instanceof Cancelled)) {
      console.error("edit job failed", job.kind, id, e?.stderr || e?.message);
      const detail = e instanceof AppError ? e.message : String(e?.stderr || e?.message || e).trim().split("\n").slice(-4).join("\n");
      // Server paths are not shown to users.
      await patch(id, { status: "failed", finishedAt: now(), ms: Date.now() - started, error: detail.replaceAll(projectDir(job.projectId), "(project)").replaceAll(process.cwd(), "(app)").slice(-500) });
    }
  }
  // Not awaited: the next step may queue more work on this same one-at-a-time queue.
  void Promise.resolve(hooks.rvJobListener?.(job.projectId)).catch(e => console.error("workflow step failed", e?.message));
}
registerHandler(QUEUE, execute);
