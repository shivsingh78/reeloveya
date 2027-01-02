/** Analysis, planning and preview run one at a time through the shared job queue. */
import { spoken } from "./languages.ts";
import { clock } from "./transcript-check.ts";
import { replaceTranscript, spliced } from "./transcript-edit.ts";
import { scriptFor, whisperCode } from "./languages.ts";
import { applyStyle, recall } from "./memory.ts";
import type { Recall } from "./recall.ts";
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
import { review } from "./critic.ts";
import { contactSheets } from "./quality.ts";
import { makePlan, planBody, validatePlan } from "./plan.ts";
import { cuesFor, planDuration } from "./timeline.ts";
import { keyword, phrases, trackFor } from "./director.ts";
import { asJob, stopWork } from "../live/work.ts";
import { applyOps, parseFeedback, type Op, inScript } from "./revise.ts";
import type { Source } from "./select.ts";
import { readable, writtenIn } from "./written.ts";
import { storyboard } from "./direct-ai.ts";
import { editingProblem, NAMES } from "../ai/registry.ts";
import { addPlan, latestVersion, planAt, requireApproval } from "./versions.ts";
import { fromAnalysis } from "./references.ts";
import { mediaPath, projectDir, renderPlan } from "./render.ts";
import { owned } from "./service.ts";
import { ENGLISH_ONLY, reliability, TRANSCRIBER, transcribe, transcriptionProblem, vocabularyFor } from "./transcribe.ts";
import type { Database } from "../types.ts";
import type { AiReport, EditJob, EditJobKind, EditMedia, EditPlan, EditProject, MediaAnalysis, PlanBody } from "./types.ts";

const MAX_ATTEMPTS = 2, QUEUE = "edit";
const active = (j: EditJob) => j.status === "queued" || j.status === "running";

export interface JobInput { planVersion?: number; feedback?: string; key?: string; timeline?: boolean; sharp?: boolean; section?: EditJob["section"] }
export const sheetFile = (j: Pick<EditJob, "id" | "projectId">, n: number) => path.join(projectDir(j.projectId), "previews", `${path.basename(j.id)}.sheet${n}.jpg`);
const output = (j: EditJob) => path.join(projectDir(j.projectId), `${j.kind}s`, j.file ?? "");

export async function startJob(who: Principal, projectId: string, kind: EditJobKind, input: number | JobInput = {}): Promise<EditJob> {
  const { planVersion, feedback, key, timeline, sharp, section } = typeof input === "number" ? { planVersion: input } as JobInput : input;
  await reconcileEdits();
  const job = await repo.update(db => {
    owned(db, who, projectId);
    // The same request made again, by a retry or a second click, is the same job.
    const keyed = key ? db.editJobs.find(j => j.projectId === projectId && j.key === key) : undefined;
    if (keyed) return keyed;
    const raw = db.editMedia.filter(m => m.projectId === projectId && m.role === "raw");
    if (!raw.length) throw new AppError("Upload raw footage first", 409);
    if (kind === "analyze") {
      const problem = transcriptionProblem(db.editProjects.find(p => p.id === projectId)!.language);
      if (problem.startsWith(ENGLISH_ONLY)) throw new AppError(`${problem}. Nothing was analysed.`, 409);
      if (section) {
        const m = raw.find(x => x.id === section.media);
        if (!m || !db.editAnalyses.some(a => a.mediaId === m.id)) throw new AppError("Analyse that footage first", 409);
        if (!(section.from >= 0 && section.to - section.from >= 0.5 && section.to <= m.probe.duration + 0.05)) throw new AppError("Choose a stretch of at least half a second inside the recording");
        if (section.language && !spoken(section.language)) throw new AppError("Unknown language");
        const why = transcriptionProblem(section.language ?? db.editProjects.find(p => p.id === projectId)!.language);
        if (why) throw new AppError(why, 409);
        if (db.editJobs.some(j => j.projectId === projectId && j.kind === "analyze" && active(j))) throw new AppError("The footage is already being transcribed. Wait for it or cancel it first.", 409);
      }
    }
    if (kind === "plan" && raw.some(m => !db.editAnalyses.some(a => a.mediaId === m.id))) throw new AppError("Analyse the footage first", 409);
    const needsPlan = kind === "preview" || kind === "export" || kind === "revise" || kind === "compose";
    if (needsPlan) planAt(db, projectId, planVersion!);
    if (kind === "export") requireApproval(db, projectId, planVersion!);
    let text: string | undefined;
    if (kind === "revise") {
      text = String(feedback ?? "").trim().slice(0, String(feedback).startsWith("lines:") ? 30_000 : 600);
      if (text.length < 3) throw new AppError("Say what should change");
      if (planVersion !== latestVersion(db, projectId))
        throw new AppError("A newer version exists. Reload and give feedback on the latest one.", 409);
    }
    const same = db.editJobs.filter(j => j.projectId === projectId && j.kind === kind && (kind === "analyze" || kind === "plan" || j.planVersion === planVersion) && !!j.sharp === !!sharp);
    const running = same.find(active);
    if (running) {
      if (kind === "revise" && running.feedback !== text) throw new AppError("Another change to this version is still being applied", 409);
      if (key) running.key ??= key;
      if (timeline) running.timeline = true;
      return running;
    }
    const done = kind === "preview" || kind === "export" ? same.find(j => j.status === "completed" && j.file && existsSync(output(j))) : undefined;
    if (done) return done;
    if (db.editJobs.filter(active).length >= 5) throw new AppError("The queue is full. Wait for a job to finish.", 429);
    const j: EditJob = { id: newId(), projectId, kind, status: "queued", createdAt: now(), attempts: 0, progress: "Waiting", planVersion, baseVersion: kind === "revise" ? planVersion : kind === "compose" || kind === "plan" ? latestVersion(db, projectId) : undefined, feedback: text, key, ...(timeline ? { timeline } : {}), ...(sharp ? { sharp: true as const } : {}), ...(section ? { section } : {}) };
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
    return stopped.map(j => j.id);
  }).then(ids => { ids.forEach(stopWork); return ids.length; });
}

/** Stops one job. Its programs are ended, and nothing it still produces is kept. */
export async function cancelJob(who: Principal, jobId: string): Promise<EditJob> {
  const { job, was } = await repo.update(db => {
    const j = db.editJobs.find(x => x.id === jobId);
    if (!j) throw new AppError("Job not found", 404);
    owned(db, who, j.projectId);
    const was = j.status;
    if (active(j)) Object.assign(j, { status: "cancelled", progress: "Cancelled", finishedAt: now() });
    return { job: structuredClone(j), was };
  });
  stopWork(jobId);
  if (was === "queued") tell(job.projectId); // a running one tells when it has ended
  return job;
}

export async function retryJob(who: Principal, projectId: string, jobId: string) {
  const job = await repo.update(db => {
    owned(db, who, projectId);
    const j = db.editJobs.find(x => x.id === jobId && x.projectId === projectId);
    if (!j) throw new AppError("Job not found", 404);
    if (j.status !== "failed" && j.status !== "cancelled") throw new AppError("Only a failed or cancelled job can be retried", 409);
    if (j.kind === "export") requireApproval(db, projectId, j.planVersion!);
    if (db.editJobs.some(x => x.projectId === projectId && x.kind === j.kind && x.planVersion === j.planVersion && active(x))) throw new AppError("This work is already running", 409);
    Object.assign(j, { status: "queued", attempts: 0, progress: "Waiting", error: undefined, finishedAt: undefined, lease: undefined });
    return j;
  });
  await enqueueJob(job.id, execute, QUEUE);
  return job;
}

const WORKER = newId(), BEAT = 15_000;
/** With PostgreSQL another copy of the app may be at work on it: it is left alone while that one gives signs of life.
 *  Local data has a single owner, so a job somebody else had was interrupted. */
const elsewhere = (j: EditJob) => !!config().databaseUrl && j.worker !== WORKER && !!j.beatAt && Date.now() - Date.parse(j.beatAt) < 4 * BEAT;
export async function reconcileEdits() {
  const pending = (await repo.read()).editJobs.filter(j => active(j) && !isLive(j.id) && !(j.status === "running" && elsewhere(j)));
  for (const j of pending) {
    if (j.attempts >= MAX_ATTEMPTS) await patch(j.id, { status: "failed", finishedAt: now(), error: "Interrupted by a restart twice. Retry when ready." });
    else await enqueueJob(j.id, execute, QUEUE);
  }
}

const patch = (id: string, p: Partial<EditJob>) => repo.update(db => {
  const j = db.editJobs.find(x => x.id === id);
  if (j) Object.assign(j, p);
});

/** `heard` is a transcript that is still right for this project, so the words are not heard again. */
async function analyzeMedia(m: EditMedia, note: (t: string) => Promise<unknown>, hearing: Hearing, heard?: MediaAnalysis["transcript"]): Promise<MediaAnalysis> {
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
    if (!heard) await note(`Transcribing ${m.name}`);
    const transcript = heard ?? await speech(m, silences, work, hearing);
    return { id: m.id, projectId: m.projectId, mediaId: m.id, sha256: m.sha256, createdAt: now(), scenes, silences, pauses, quality, fades, frames: shots, transcript, visual: "unavailable", ...found };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** What a transcript depends on besides the recording. */
interface Hearing { language: string; names: string[] }
const speech = async (m: EditMedia, silences: [number, number][], work: string, { language, names }: Hearing) => m.probe.hasAudio
  ? reliability(await transcribe(mediaPath(m), work, language, names), silences, m.probe.duration) : { status: "no-audio" as const, detail: "The file has no audio track", segments: [] };

// Another spoken language, speech model, decoding method or set of names means the words are heard again; corrections
// live in the plans. There is no default: comparing with an unstated language once let a wrong transcript be reused.
export function speechStale(a: MediaAnalysis, { language, names }: Hearing): boolean {
  const t = a.transcript;
  if (transcriptionProblem(language) || t.status === "no-audio") return false;
  // Words a person corrected are only heard again when another language is chosen.
  if (t.edited) return whisperCode(t.language) !== whisperCode(language);
  return t.status === "unavailable" || t.status === "failed" || whisperCode(t.language) !== whisperCode(language) || (t.vocabulary ?? "") !== names.join(", ")
    || (!!t.model && t.model !== config().edit.transcribeModel) || t.version !== TRANSCRIBER;
}
const faceStale = (a: MediaAnalysis) => !!config().edit.transcribePython && /^Face detection failed|^OpenCV|not configured/.test(a.subjectNote ?? "");
/** Made before pauses were measured or faces were looked for. Such an analysis says nothing about either, which must not
 *  be read as "no pauses" and "no face": the speaker would be shown small and the lead-in would be kept. */
export const pictureOld = (a: MediaAnalysis, m: Pick<EditMedia, "role" | "probe">) =>
  m.role === "raw" && ((m.probe.hasAudio && !a.pauses) || (!!config().edit.transcribePython && !a.subject && !a.subjectNote));

/** Repeats only the stages that failed or are out of date. */
async function refresh(m: EditMedia, a: MediaAnalysis, note: (t: string) => Promise<unknown>, hearing: Hearing): Promise<MediaAnalysis> {
  if (pictureOld(a, m)) return analyzeMedia(m, note, hearing, speechStale(a, hearing) ? undefined : a.transcript);
  const work = path.join(projectDir(m.projectId), "work", `analysis-${m.id}`);
  mkdirSync(work, { recursive: true });
  try {
    const next = { ...a };
    if (faceStale(a)) { delete next.subjectNote; Object.assign(next, await findSubject(mediaPath(m), m.probe.duration, work)); }
    if (speechStale(a, hearing)) { await note(`Transcribing ${m.name}`); next.transcript = await speech(m, a.silences, work, hearing); }
    return next;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** Reuses earlier work: the same bytes are not analysed twice, unless a stage failed and can now succeed. */
async function runAnalysis(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const mine = new Set(db.editProjects.filter(p => p.ownerId === project.ownerId).map(p => p.id));
  const hearing: Hearing = { language: project.language ?? "", names: vocabularyFor(project) };
  if (job.section) return runSection(job, job.section, project, note);
  // B-roll is only shown, never cut up or transcribed, so it needs no analysis.
  for (const m of db.editMedia.filter(x => x.projectId === job.projectId && (x.role === "raw" || x.role === "reference"))) {
    let result = db.editAnalyses.find(a => a.mediaId === m.id);
    const usable = (a?: MediaAnalysis): a is MediaAnalysis => !!a && !speechStale(a, hearing) && !faceStale(a) && !pictureOld(a, m);
    if (!usable(result)) {
      // The same bytes in another of this person's projects need not be measured again. Its words are reused only if
      // they were heard for the same language and names; otherwise the picture is kept and the words are heard again.
      const twins = db.editAnalyses.filter(a => a.mediaId !== m.id && a.sha256 === m.sha256 && mine.has(a.projectId) && db.editMedia.find(x => x.id === a.mediaId)?.role === m.role);
      const twin = twins.find(usable) ?? (!result || speechStale(result, hearing) ? twins.find(a => !speechStale(a, hearing)) : undefined) ?? (result ? undefined : twins.find(a => !pictureOld(a, m)));
      if (twin) {
        mkdirSync(path.join(projectDir(m.projectId), "frames"), { recursive: true });
        const frames = twin.frames.flatMap((f, i) => {
          const from = path.join(projectDir(twin.projectId), "frames", f.file), file = `${m.id}-${i}.jpg`;
          if (!existsSync(from)) return [];
          copyFileSync(from, path.join(projectDir(m.projectId), "frames", file));
          return [{ t: f.t, file }];
        });
        const { earlier: _e, later: _l, revision: _r, unapplied: _u, ...theirs } = twin;
        result = { ...theirs, id: m.id, projectId: m.projectId, mediaId: m.id, frames };
      }
    }
    if (!result) result = await analyzeMedia(m, note, hearing);
    else if (!usable(result)) result = await refresh(m, result, note, hearing);
    // The words a new hearing replaces are kept, so that it can be compared with or gone back to.
    const was = db.editAnalyses.find(a => a.mediaId === m.id);
    let analysis = result;
    if (was && was.transcript !== result.transcript && was.transcript.segments.length) {
      const next: MediaAnalysis = { ...result, transcript: was.transcript, earlier: was.earlier, later: was.later, revision: was.revision, unapplied: was.unapplied };
      replaceTranscript(next, result.transcript, "Transcribed again");
      analysis = next;
    }
    await repo.update(d => {
      held(d, job); // stopping the speech model looks like a failure to the code that waits for it
      d.editAnalyses = [...d.editAnalyses.filter(a => a.mediaId !== m.id), analysis];
      const ref = d.editReferences.find(r => r.mediaId === m.id && r.projectId === m.projectId);
      if (ref) Object.assign(ref, { status: "usable", ...fromAnalysis(m, analysis) });
    });
  }
}

/** Hears one stretch again, with a second of what surrounds it, and puts only that stretch into the transcript. */
async function runSection(job: EditJob, { media, from, to, language }: NonNullable<EditJob["section"]>, project: EditProject, note: (t: string) => Promise<unknown>) {
  const db = await repo.read(), m = db.editMedia.find(x => x.id === media && x.projectId === job.projectId)!, a = db.editAnalyses.find(x => x.mediaId === media)!;
  const work = path.join(projectDir(m.projectId), "work", `section-${path.basename(job.id)}`);
  mkdirSync(work, { recursive: true });
  try {
    await note(`Transcribing ${clock(from)} to ${clock(to)}`);
    const heard = await transcribe(mediaPath(m), work, language ?? project.language ?? "", vocabularyFor(project), [Math.max(0, from - 1), Math.min(m.probe.duration, to + 1)]);
    if (heard.status !== "done") throw new AppError(heard.detail, 502);
    const checked = reliability(heard, [...a.silences, [0, Math.max(0, from - 1)], [Math.min(m.probe.duration, to + 1), m.probe.duration]], m.probe.duration);
    if (!checked.segments.some(s => s.words.some(w => (w.start + w.end) / 2 >= from && (w.start + w.end) / 2 < to))) throw new AppError("No words were heard in that stretch, so the transcript was left as it was.", 422);
    await repo.update(d => {
      held(d, job);
      const next = { ...d.editAnalyses.find(x => x.mediaId === media)! };
      replaceTranscript(next, spliced(next.transcript, checked, from, to), `Transcribed ${clock(from)} to ${clock(to)} again`);
      d.editAnalyses = d.editAnalyses.map(x => x.mediaId === media ? next : x);
    });
  } finally { rmSync(work, { recursive: true, force: true }); }
}

async function runPlan(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const sources = sourcesOf(db, job.projectId);
  const asked = editingProblem(project) ? "template" : aiChoice(), known = recall(db, project, readerNow()), assets = db.editMedia.filter(m => m.projectId === job.projectId && m.role === "broll");
  await note(asked === "ollama" ? "Asking the local model for edit choices" : asked === "openai" || asked === "anthropic" ? `Asking ${NAMES[asked]} for edit choices` : "Building a rule-based plan");
  const { planner, ai, ...body } = await makePlan({ projectId: job.projectId, aspect: project.aspect, sources, refs: db.editReferences.filter(r => r.projectId === job.projectId), brief: { ...project, targetSec: project.targetSec ?? known.rules.targetSec, memory: known }, broll: assets });
  // The rough cut is judged on its cuts and framing alone. Graphics and captions come after it is approved.
  const rough = { ...body, stage: "rough" as const, captions: { ...body.captions, enabled: false }, clips: body.clips.map(c => ({ ...c, zoom: "none" as const, callout: undefined, broll: undefined })) };
  const styled = applyStyle(rough, known.rules, sources, project, assets, "rough");
  const wanted = scriptFor(project);
  if (wanted) inScript(styled.body.clips, wanted, sources);
  const ready = validatePlan(JSON.parse(JSON.stringify(styled.body)), job.projectId, db.editMedia);
  return repo.update(d => held(d, job) && unmoved(d, job) && addPlan(d, job.projectId, ready, { planner, ai, memory: remembered(known, styled.changes), key: `plan:${job.id}` }).version); // earlier versions are never changed
}

async function runCompose(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const assets = db.editMedia.filter(m => m.projectId === job.projectId && m.role === "broll"), sources = sourcesOf(db, job.projectId), known = recall(db, project, readerNow());
  const made = await storyboard(planBody(planAt(db, job.projectId, job.planVersion!)), sources, { brief: { ...project, memory: known }, assets }, note);
  const styled = applyStyle(made.body, known.rules, sources, project, assets, "edit");
  const script = scriptFor(project);
  if (script) inScript(styled.body.clips, script, sources);
  const body = validatePlan(JSON.parse(JSON.stringify(styled.body)), job.projectId, db.editMedia);
  return repo.update(d => held(d, job) && unmoved(d, job) && addPlan(d, job.projectId, body, { planner: made.planner, ai: made.ai, parentVersion: job.planVersion, changes: [`Composed ${body.clips.length} scenes from the approved rough cut`, ...(styled.changes.length ? [`From the client's style: ${styled.changes.join(", ")}`.slice(0, 300)] : [])], memory: remembered(known, styled.changes), key: `compose:${job.id}` }).version);
}

/** Whose eyes the remembered words are for, so that they go no further than each project allows. */
const readerNow = () => { const to = aiChoice(); return to === "openai" || to === "anthropic" ? to : "local" as const; };
const remembered = (m: Recall, applied: string[]): EditPlan["memory"] => m.clientId || applied.length || m.rules.rules?.length
  ? { ...(m.clientId ? { clientId: m.clientId } : {}), ...(m.style ? { style: m.style } : {}), examples: m.examples.map(e => e.project), applied } : undefined;

/** What an outside AI app starts from: the clean rough cut, open for editing at once. Nothing is added that was not asked for. */
export function openTimeline(rough: PlanBody, sources: Source[]): PlanBody {
  const by = new Map(sources.map(s => [s.media.id, s]));
  return { ...rough, stage: "edit", cta: undefined, captions: { ...rough.captions, enabled: false, animation: "rise" }, clips: rough.clips.map(c => {
    const { media, analysis } = by.get(c.mediaId)!;
    return { ...c, zoom: "none" as const, callout: undefined, broll: undefined, track: c.framing === "crop" ? trackFor(media, analysis, c, rough.aspect) : undefined,
      scene: { template: "talk" as const, layout: "full" as const, reason: "The speaker" }, captions: readable(phrases(cuesFor(analysis, c.start, c.end)), c).map(q => ({ ...q, key: keyword(q.text) })) };
  }) };
}
async function firstTimeline(job: EditJob, note: (t: string) => Promise<unknown>) {
  const db = await repo.read(), project = db.editProjects.find(p => p.id === job.projectId)!, has = latestVersion(db, job.projectId);
  if (has) return has;
  await note("Laying out the first timeline");
  const sources = sourcesOf(db, job.projectId);
  const { planner, ai: _ai, ...body } = await makePlan({ projectId: job.projectId, aspect: project.aspect, sources, refs: db.editReferences.filter(r => r.projectId === job.projectId), brief: project, rulesOnly: true });
  const known = recall(db, project, "app"), styled = applyStyle(openTimeline(body, sources), known.rules, sources, project, [], "rough");
  const script = scriptFor(project);
  if (script) inScript(styled.body.clips, script, sources);
  const open = validatePlan(JSON.parse(JSON.stringify(styled.body)), job.projectId, db.editMedia);
  return repo.update(d => held(d, job) && latestVersion(d, job.projectId) || addPlan(d, job.projectId, open, { planner, changes: ["First timeline: pauses and false starts removed", ...styled.changes.map(c => `${c}, from the client's style`)], memory: remembered(known, styled.changes), key: `timeline:${job.id}` }).version);
}

/** The footage of a project. With a version, also what the captions say in it and in the versions it was made from. */
export function sourcesOf(db: Database, projectId: string, version?: number): Source[] {
  const line: EditPlan[] = [], mine = new Map(version ? db.editPlans.filter(p => p.projectId === projectId).map(p => [p.version, p]) : []);
  for (let p = version ? mine.get(version) : undefined; p; p = p.parentVersion && p.parentVersion < p.version ? mine.get(p.parentVersion) : undefined) line.push(p);
  const written = writtenIn(line);
  return db.editMedia.filter(m => m.projectId === projectId && m.role === "raw")
    .map(media => ({ media, analysis: db.editAnalyses.find(a => a.mediaId === media.id)!, ...(version ? { written } : {}) })).filter(s => s.analysis);
}

/** A new version made from an earlier one by the requested changes only. */
async function runRevision(job: EditJob, note: (t: string) => Promise<unknown>) {
  const started = Date.now();
  const db = await repo.read();
  const project = db.editProjects.find(p => p.id === job.projectId)!;
  const base = planAt(db, job.projectId, job.baseVersion!);
  await note("Reading the feedback");
  // Corrected transcript lines arrive as data from the transcript editor, not as a sentence to interpret.
  const corrected = job.feedback!.startsWith("lines:");
  // The review's own suggestions for this version, applied together because the person asked for it.
  const suggested = job.feedback === SAFE_FIXES ? db.editJobs.findLast(j => j.projectId === job.projectId && j.kind === "preview" && j.planVersion === base.version && j.info?.findings)?.info!.findings!.filter(f => f.op).map(f => f.op as Op) ?? [] : undefined;
  if (suggested && !suggested.length) throw new AppError("The review has no fix to apply to this version.", 422);
  const { ops, unread } = suggested ? { ops: [...new Map(suggested.map(o => [JSON.stringify(o), o])).values()], unread: [] as string[] } : corrected ? { ops: [{ op: "lines", lines: JSON.parse(job.feedback!.slice(6)) } as Op], unread: [] as string[] } : parseFeedback(job.feedback!, planDuration(base.clips));
  // Common requests are read by rules, at once. The agent is for everything else.
  const useAgent = unread.length > 0 && !editingProblem(project);
  if (!ops.length && !useAgent) throw new AppError(`Nothing was changed: "${unread.join("; ").slice(0, 200)}" was not understood. Try wording such as "remove clip 2", "captions bigger", "no zoom" or "make it 30 seconds".`, 422);
  const revert = ops.find(o => o.op === "revert");
  const from = revert ? planAt(db, job.projectId, revert.version) : base;
  const sources = sourcesOf(db, job.projectId, from.version), broll = db.editMedia.filter(m => m.projectId === job.projectId && m.role === "broll");
  const applied = applyOps(planBody(from), ops.filter(o => o.op !== "revert"), sources, `${project.context ?? ""} ${project.instructions ?? ""}`, broll, project);
  const changes = [...(revert ? [`Restored version ${revert.version}`] : []), ...applied.changes];
  let body = validatePlan(applied.body, job.projectId, db.editMedia), model: string | undefined, note_ = "Read by rules";
  if (useAgent) {
    const said = sources.flatMap(s => s.analysis.transcript.segments.map(t => t.text)).concat(body.clips.flatMap(c => c.captions.map(q => q.text))).join(" ");
    const workspace = { body, sources, ctx: { brief: { ...project, memory: recall(db, project, readerNow()) }, assets: broll }, media: db.editMedia, projectId: job.projectId, said, changes: [] as string[] };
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
    } finally { if (aiChoice() === "ollama") await unloadOllama(); }
  } else changes.push(...unread.map(u => `Not understood, so not changed: "${u.slice(0, 80)}"`));
  return repo.update(d => {
    held(d, job);
    if (latestVersion(d, job.projectId) !== base.version) throw new AppError("A newer version was made meanwhile. Give the feedback again.", 409);
    return addPlan(d, job.projectId, body, { ai: carried(from, body), planner: { source: "feedback", model, ms: Date.now() - started, note: note_ }, parentVersion: from.version, changes, feedback: job.feedback!.startsWith("lines:") ? "Transcript corrected" : job.feedback, key: `revise:${job.id}` }).version;
  });
}

/** Feedback that means: apply what the review of this version suggested. */
export const SAFE_FIXES = "apply suggested fixes";
/** What the model did stays with later versions: a small change must not hide that rules made the rest. A scene a person
 *  has since changed is theirs, not the rules'. */
export function carried(from: EditPlan, body: PlanBody): AiReport | undefined {
  if (!from.ai || from.stage !== body.stage) return undefined;
  const scene = (clips: PlanBody["clips"], n: number) => JSON.stringify(clips.find(c => c.id === `c${n}`)?.scene ?? null);
  return { ...from.ai, fallback: from.ai.fallback.filter(f => scene(body.clips, f.scene) !== "null" && scene(body.clips, f.scene) === scene(from.clips, f.scene)) };
}
class Cancelled extends Error {}
/** Asked in the same step as the write: a run that was cancelled or replaced saves nothing. */
function held(db: Database, job: EditJob): true {
  const j = db.editJobs.find(x => x.id === job.id);
  if (j?.status !== "running" || j.lease !== job.lease) throw new Cancelled();
  return true;
}
export const MOVED = "The timeline was changed meanwhile";
/** A change somebody made since the job was asked for is never buried under the job's result. */
function unmoved(db: Database, job: EditJob): true {
  const now = latestVersion(db, job.projectId);
  if (job.baseVersion !== undefined && now !== job.baseVersion) throw new AppError(`${MOVED}: it is now at version ${now}, and this work began on ${job.baseVersion}. Nothing was replaced. Look at version ${now}, then try again.`, 409);
  return true;
}
type Listener = (projectId: string) => unknown;
const hooks = globalThis as unknown as { rvJobListeners?: Map<string, Listener> };
const listeners = () => (hooks.rvJobListeners ??= new Map());
/** The workflow and the batches are told when a job ends, so they can take their next step. */
export const onJobEnd = (name: string, listener: Listener) => void listeners().set(name, listener);

const tell = (projectId: string) => { for (const l of listeners().values()) void Promise.resolve().then(() => l(projectId)).catch(e => console.error("workflow step failed", e?.message)); };

const execute = (id: string) => asJob(id, signal => runJob(id, signal));
async function runJob(id: string, signal: AbortSignal) {
  const lease = newId();
  const job = await repo.update(db => {
    const j = db.editJobs.find(x => x.id === id);
    if (!j || !active(j)) return null;
    Object.assign(j, { status: "running", lease, worker: WORKER, beatAt: now(), attempts: j.attempts + 1, progress: "Starting" });
    return structuredClone(j);
  });
  if (!job) return;
  const started = Date.now();
  // Only the run that holds the job may write to it: not one that was cancelled, and not one that a retry has replaced.
  const mine = (p: Partial<EditJob>) => repo.update(db => {
    const j = db.editJobs.find(x => x.id === id);
    if (j?.status !== "running" || j.lease !== lease) return false;
    Object.assign(j, p);
    return true;
  });
  const beat = setInterval(() => void mine({ beatAt: now() }).catch(() => {}), BEAT);
  beat.unref();
  const note = async (progress: string) => {
    if (!await mine({ progress, beatAt: now() })) throw new Cancelled();
  };
  try {
    let done: Partial<EditJob> = {};
    if (job.kind === "analyze") {
      await runAnalysis(job, note);
      if ((await repo.read()).editJobs.find(j => j.id === id)?.timeline) done = { planVersion: await firstTimeline(job, note) };
    }
    else if (job.kind === "plan") done = { planVersion: await runPlan(job, note) };
    else if (job.kind === "compose") done = { planVersion: await runCompose(job, note) };
    else if (job.kind === "revise") done = { planVersion: await runRevision(job, note) };
    else {
      const db = await repo.read();
      if (job.kind === "export") requireApproval(db, job.projectId, job.planVersion!);
      if (aiChoice() === "ollama") await unloadOllama();
      const plan = planAt(db, job.projectId, job.planVersion!);
      const made = await renderPlan(plan, db.editMedia.filter(m => m.projectId === job.projectId), id, job.kind === "export" ? "export" : job.sharp ? "sharp" : "preview", note);
      await note("Reviewing the finished video");
      const file = output({ ...job, file: made.file }), media = db.editMedia.filter(m => m.projectId === job.projectId);
      const { findings, score } = await review(file, planBody(plan), sourcesOf(db, job.projectId), plan.ai, media, mediaPath);
      // Pictures to look over are a convenience; the video does not depend on them.
      const sheets = job.kind === "preview" ? await contactSheets(file, planBody(plan), n => sheetFile(job, n)).catch(e => { console.error("contact sheet failed", String(e?.message).split("\n")[0]); return undefined; }) : undefined;
      done = { ...made, info: { ...made.info, findings, score, ...(sheets ? { sheets } : {}) } };
    }
    if (aiChoice() === "ollama" && job.kind === "compose") await unloadOllama();
    await note("Done");
    const kept = await mine({ ...done, status: "completed", finishedAt: now(), error: undefined, ms: Date.now() - started, estimatedCostUsd: await charged(id) });
    if (!kept && done.file) rmSync(output({ ...job, file: done.file }), { force: true });
  } catch (e: any) {
    if (!(e instanceof Cancelled) && !signal.aborted) {
      console.error("edit job failed", job.kind, id, e?.stderr || e?.message);
      const detail = e instanceof AppError ? e.message : String(e?.stderr || e?.message || e).trim().split("\n").slice(-4).join("\n");
      // Server paths are not shown to users.
      await mine({ status: "failed", finishedAt: now(), ms: Date.now() - started, error: detail.replaceAll(projectDir(job.projectId), "(project)").replaceAll(process.cwd(), "(app)").slice(-500) });
    }
  }
  clearInterval(beat);
  // Not awaited: the next step may queue more work on this same one-at-a-time queue.
  tell(job.projectId);
  // A retry asked for while this run was still ending was not queued twice; now it can start.
  if (signal.aborted) setTimeout(() => void reconcileEdits().catch(e => console.error("restart failed", e?.message)), 50).unref();
}
/** What the models asked for this job cost by list prices. Everything else runs on this computer. */
const charged = async (id: string) => (await repo.read()).aiCalls.filter(c => c.jobId === id).reduce((n, c) => n + c.usd, 0);
registerHandler(QUEUE, execute);
