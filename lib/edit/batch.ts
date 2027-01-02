/** Many videos at once. Every video is an ordinary project; this decides only what it does next, one heavy step at a
 *  time, and remembers where each one stands. A failed video never holds up the others, and nothing is approved or
 *  exported unless a person says so. */
import { spoken } from "./languages.ts";
import { statfsSync } from "node:fs";
import { freemem } from "node:os";
import type { Principal } from "../auth.ts";
import { aiChoice, config } from "../env.ts";
import { AppError, dataDir, newId, now, repo } from "../store.ts";
import type { Database } from "../types.ts";
import { cancelJob, onJobEnd, reconcileEdits, SAFE_FIXES, startJob } from "./jobs.ts";
import { keep } from "./memory.ts";
import { createProject, owned } from "./service.ts";
import { approve as approveVersion, latestVersion, planAt, planHash } from "./versions.ts";
import type { Batch, BatchItem, BatchStep, EditJob, EditJobKind } from "./types.ts";

export const MAX_ITEMS = 50;
const TRIES = 2, REPAIRS = 1;
/** How far along a step is. Videos that are nearly done go first, so that there is soon something to look at. */
const ORDER: BatchStep[] = ["analyze", "plan", "compose", "preview", "revise", "export"];
const KIND: Record<BatchStep, EditJobKind> = { analyze: "analyze", plan: "plan", compose: "compose", preview: "preview", revise: "revise", export: "export" };
const person = (b: Batch): Principal => ({ id: b.ownerId, email: "", role: "editor" });
const own = (db: Database, who: Principal, id: string): Batch => { const b = db.batches.find(x => x.id === id && x.ownerId === who.id); if (!b) throw new AppError("Batch not found", 404); return b; };
const itemOf = (b: Batch, id: unknown): BatchItem => { const i = b.items.find(x => x.id === id); if (!i) throw new AppError("That video is not in this batch", 404); return i; };
const busy = (j?: EditJob) => j?.status === "queued" || j?.status === "running";
const hasFootage = (db: Database, i: BatchItem) => db.editMedia.some(m => m.projectId === i.projectId && m.role === "raw");
const previewOf = (db: Database, projectId: string, version?: number) => db.editJobs.findLast(j => j.projectId === projectId && j.kind === "preview" && j.planVersion === version && j.status === "completed");
const go = (i: BatchItem, step: BatchStep, more: Partial<BatchItem> = {}) => { Object.assign(i, { step, state: "waiting", tries: 0, seq: i.seq + 1, error: undefined }, more); delete i.job; };

/** Takes in what a finished job means for its video. */
function settle(db: Database, b: Batch, i: BatchItem) {
  const j = db.editJobs.find(x => x.id === i.job);
  if (i.state !== "working" || busy(j)) return;
  if (!j || j.status === "failed") {
    const error = j?.error ?? "The work was lost";
    if (i.tries + 1 < TRIES && i.step !== "revise") Object.assign(i, { state: "waiting", tries: i.tries + 1, seq: i.seq + 1, job: undefined });
    else Object.assign(i, { state: "failed", error, job: undefined });
    return;
  }
  if (j.status === "cancelled") { Object.assign(i, { state: "cancelled", job: undefined }); return; }
  const project = db.editProjects.find(p => p.id === i.projectId)!;
  if (i.step === "analyze") go(i, "plan");
  else if (i.step === "plan") {
    // The person chose, when starting the batch, not to stop at the rough cut. It is recorded as their decision.
    const rough = planAt(db, i.projectId, j.planVersion!);
    project.roughApproval = { version: rough.version, planHash: planHash(rough), by: b.ownerId, at: now() };
    go(i, "compose", { version: rough.version });
  } else if (i.step === "compose" || i.step === "revise") go(i, "preview", { version: j.planVersion, feedback: undefined });
  else if (i.step === "preview") {
    const findings = j.info?.findings ?? [], score = j.info?.score ?? 0;
    const fixable = findings.some(f => f.op && f.severity !== "minor");
    if (i.before && score < i.before.score) { const to = i.before.version; go(i, "revise", { feedback: `go back to version ${to}`, before: undefined }); } // the repair made it worse
    else if (fixable && i.repairs < REPAIRS) go(i, "revise", { feedback: SAFE_FIXES, repairs: i.repairs + 1, before: { version: i.version!, score } });
    else Object.assign(i, { state: "review", job: undefined, before: undefined });
  } else Object.assign(i, { state: "exported", job: undefined });
}

/** Too little memory or disk for another heavy step. Work waits instead of taking the computer down. */
export function shortOf(): string {
  const { minFreeMb } = config().edit;
  if (!minFreeMb) return "";
  const memory = Math.round(freemem() / 1048576);
  if (memory < minFreeMb) return `Waiting for memory: ${memory} MB free, ${minFreeMb} MB needed`;
  const s = statfsSync(dataDir()), disk = Math.round(s.bavail * s.bsize / 1048576);
  return disk < 2048 ? `Waiting for disk space: ${disk} MB free, 2048 MB needed` : "";
}

const g = globalThis as unknown as { rvBatch?: { run?: Promise<void>; again?: boolean; timer?: ReturnType<typeof setTimeout>; short?: string } };
const state = (g.rvBatch ??= {});
/** Looks at every batch and starts what may start. Calls made meanwhile are taken together into one more look. */
export function nudge(): Promise<void> {
  if (state.run) { state.again = true; return state.run; }
  state.run = (async () => { do { state.again = false; await step(); } while (state.again); })().catch(e => console.error("batch step failed", e?.message)).finally(() => { state.run = undefined; });
  return state.run;
}
function later() { clearTimeout(state.timer); state.timer = setTimeout(() => void nudge(), 20_000); state.timer.unref?.(); }

async function step() {
  let db = await repo.read();
  if (!db.batches.some(b => b.items.some(i => i.state === "working" || i.state === "waiting"))) return;
  later(); // looks again by itself: a step whose program was lost is found even when nobody has the page open
  await reconcileEdits();
  db = await repo.read();
  if (db.batches.some(b => b.items.some(i => i.state === "working" && !busy(db.editJobs.find(j => j.id === i.job)))))
    await repo.update(d => { for (const b of d.batches) for (const i of b.items) settle(d, b, i); });
  for (const skip = new Set<string>(); ;) {
    const d = await repo.read(), working = d.batches.flatMap(b => b.items.filter(i => i.state === "working")).length;
    if (working >= config().render.concurrency) return;
    const open = d.batches.filter(b => b.status === "open").flatMap((b, at) => b.items.filter(i => i.state === "waiting" && !skip.has(i.id) && hasFootage(d, i)).map(i => ({ b, i, at })));
    const next = open.sort((x, y) => ORDER.indexOf(y.i.step) - ORDER.indexOf(x.i.step) || x.at - y.at)[0];
    if (!next) return;
    state.short = shortOf();
    if (state.short) return;
    const { b, i } = next, key = `batch:${i.id}:${i.step}:${i.seq}`;
    try {
      // The key finds the same job again after a restart, so no step is done twice.
      const j = await startJob(person(b), i.projectId, KIND[i.step], { key, ...(i.step === "analyze" || i.step === "plan" ? {} : { planVersion: i.version }), ...(i.step === "revise" ? { feedback: i.feedback } : {}) });
      await repo.update(x => { const it = x.batches.find(y => y.id === b.id)?.items.find(y => y.id === i.id); if (it?.state === "waiting" && it.seq === i.seq) Object.assign(it, { state: "working", job: j.id }); });
      if (!busy(j)) state.again = true; // a preview that was already there
      skip.add(i.id);
    } catch (e: any) {
      skip.add(i.id);
      if (!(e instanceof AppError)) throw e;
      if (e.status === 429 || (e.status === 409 && /still being applied|queue is full/.test(e.message))) continue; // try again later
      // Somebody changed the video in the editor meanwhile: their version is for them to look at, not a failure.
      const theirs = i.step === "revise" && e.status === 409;
      await repo.update(x => { const it = x.batches.find(y => y.id === b.id)?.items.find(y => y.id === i.id); if (it?.seq === i.seq) Object.assign(it, theirs ? { state: "review", before: undefined, feedback: undefined } : { state: "failed", error: e.message }); });
    }
  }
}
onJobEnd("batches", () => nudge());

const words = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max) || undefined;
export async function createBatch(who: Principal, input: Record<string, unknown>): Promise<Batch> {
  const name = words(input.name, 80);
  if (!name) throw new AppError("Give the batch a name");
  const target = Number(input.targetSec);
  return repo.update(db => {
    if (input.clientId && !db.clients.some(c => c.id === input.clientId && c.ownerId === who.id)) throw new AppError("Client not found", 404);
    const cloud = input.cloud === "openai" || input.cloud === "anthropic" ? input.cloud : undefined;
    const b: Batch = { id: newId(), ownerId: who.id, name, createdAt: now(), status: "open", items: [], ...(input.clientId ? { clientId: String(input.clientId) } : {}), ...(cloud ? { cloud } : {}),
      brief: JSON.parse(JSON.stringify({ context: words(input.context, 600), instructions: words(input.instructions, 600), brand: words(input.brand, 40), language: spoken(String(input.language ?? ""))?.id || undefined, targetSec: target >= 5 && target <= 600 ? Math.round(target) : undefined })) };
    db.batches.unshift(b);
    return b;
  });
}

/** Makes the place for one video; the file follows by the ordinary upload. The same key never makes two. */
async function addItem(who: Principal, batchId: string, input: Record<string, unknown>) {
  const key = words(input.key, 200), b = own(await repo.read(), who, batchId), had = key && b.items.find(i => i.key === key);
  if (had) return had;
  if (b.status === "cancelled") throw new AppError("This batch was cancelled. Start a new one.", 409);
  if (b.items.length >= MAX_ITEMS) throw new AppError(`A batch can hold ${MAX_ITEMS} videos`, 429);
  const name = words(String(input.name ?? "").replace(/\.\w{2,4}$/, ""), 80) ?? "Video";
  const p = await createProject(who, { ...b.brief, name, language: b.brief.language ?? "", clientId: b.clientId });
  return repo.update(db => {
    const batch = own(db, who, batchId), again = key && batch.items.find(i => i.key === key);
    if (again) { db.editProjects = db.editProjects.filter(x => x.id !== p.id); return again; }
    if (batch.cloud) owned(db, who, p.id).cloud = { provider: batch.cloud, by: who.id, at: now() };
    const i: BatchItem = { id: newId(), projectId: p.id, name, step: "analyze", state: "waiting", tries: 0, repairs: 0, seq: 0, ...(key ? { key } : {}) };
    batch.items.push(i);
    return i;
  });
}

export async function actBatch(who: Principal, id: string, input: Record<string, unknown>) {
  const action = String(input.action ?? "");
  own(await repo.read(), who, id);
  if (action === "add") return addItem(who, id, input);
  const stop: string[] = [], problems: string[] = [];
  if (action === "approve") {
    // Each video is approved by itself, in the version the person was shown.
    for (const x of Array.isArray(input.items) ? input.items.slice(0, MAX_ITEMS) : []) {
      const db = await repo.read(), i = itemOf(own(db, who, id), x?.id);
      try {
        if (i.state !== "review" && i.state !== "cancelled" && i.state !== "failed") throw new AppError("is not waiting for approval");
        if (Number(x?.version) !== latestVersion(db, i.projectId)) throw new AppError("has changed since you looked. Look at it again.");
        await approveVersion(who, i.projectId, Number(x.version));
        await repo.update(d => go(itemOf(own(d, who, id), i.id), "export", { version: Number(x.version) }));
      } catch (e) { if (!(e instanceof AppError)) throw e; problems.push(`${i.name}: ${e.message}`); }
    }
  } else await repo.update(db => {
    const b = own(db, who, id), i = input.item ? itemOf(b, input.item) : undefined;
    const open = () => { if (b.status === "cancelled") b.status = "open"; };
    const need = () => { if (!i) throw new AppError("Say which video"); if (i.state === "working") throw new AppError("This video is being worked on. Wait for the step, or stop it.", 409); return i; };
    if (action === "pause") b.status = "paused";
    else if (action === "resume") b.status = "open";
    else if (action === "cancel") {
      for (const x of i ? [i] : b.items) if (x.state === "waiting" || x.state === "working") { if (x.job) stop.push(x.job); Object.assign(x, { state: "cancelled", job: undefined }); }
      if (!i) b.status = "cancelled";
    } else if (action === "retry") {
      const again = i ? [need()] : b.items.filter(x => x.state === "failed");
      if (i && i.state !== "failed" && i.state !== "cancelled") throw new AppError("Only a failed or stopped video can be tried again", 409);
      for (const x of again) go(x, x.step === "revise" ? "preview" : x.step, { feedback: undefined, ...(x.step === "revise" ? { version: latestVersion(db, x.projectId) } : {}) });
      open();
    } else if (action === "restart") { go(need(), "analyze", { repairs: 0, before: undefined }); open(); }
    else if (action === "render") { const x = need(), v = latestVersion(db, x.projectId); if (!v || planAt(db, x.projectId, v).stage !== "edit") throw new AppError("There is no edit to render yet", 409); go(x, "preview", { version: v, repairs: REPAIRS }); open(); }
    else if (action === "change") {
      const x = need(), text = words(input.text, 600), v = latestVersion(db, x.projectId);
      if (!text || text.length < 3) throw new AppError("Say what should change");
      if (!v || planAt(db, x.projectId, v).stage !== "edit") throw new AppError("There is no edit to change yet", 409);
      keep(db, who, owned(db, who, x.projectId), { text, scope: input.keep, version: v, key: `said:${x.projectId}:${v}:${text}` });
      go(x, "revise", { feedback: text, version: v, repairs: REPAIRS }); open();
    } else if (action === "remove") {
      const x = need();
      b.items = b.items.filter(y => y !== x);
      // Its project stays, unless the file never arrived: then there is nothing in it to keep.
      if (!db.editMedia.some(m => m.projectId === x.projectId) && !latestVersion(db, x.projectId)) db.editProjects = db.editProjects.filter(p => p.id !== x.projectId);
    }
    else throw new AppError("Unknown action");
  });
  for (const j of stop) await cancelJob(who, j).catch(() => {});
  void nudge();
  return { ...(await viewBatch(who, id)), problems };
}

/** How long each kind of step has taken here, in seconds of work for each second of footage. */
function pace(db: Database): (step: BatchStep, seconds: number) => number | undefined {
  const length = new Map<string, number>(), seen = new Map<string, { ms: number; s: number }>();
  for (const m of db.editMedia) if (m.role === "raw") length.set(m.projectId, (length.get(m.projectId) ?? 0) + m.probe.duration);
  for (const j of db.editJobs.slice(-200)) if (j.status === "completed" && j.ms && length.get(j.projectId)) { const x = seen.get(j.kind) ?? { ms: 0, s: 0 }; x.ms += j.ms; x.s += length.get(j.projectId)!; seen.set(j.kind, x); }
  return (step, seconds) => { const x = seen.get(KIND[step]); return x && x.ms / 1000 / x.s * seconds; };
}
const AHEAD: Record<BatchStep, BatchStep[]> = { analyze: ["analyze", "plan", "compose", "preview"], plan: ["plan", "compose", "preview"], compose: ["compose", "preview"], preview: ["preview"], revise: ["revise", "preview"], export: ["export"] };

export async function viewBatch(who: Principal, id: string) {
  const db = await repo.read(), b = own(db, who, id), takes = pace(db);
  let left: number | undefined = 0;
  const items = b.items.map(i => {
    const head = latestVersion(db, i.projectId) || undefined, j = db.editJobs.find(x => x.id === i.job), footage = db.editMedia.filter(m => m.projectId === i.projectId && m.role === "raw").reduce((n, m) => n + m.probe.duration, 0);
    const plan = head ? planAt(db, i.projectId, head) : undefined, seen = previewOf(db, i.projectId, head), latest = seen ?? db.editJobs.findLast(x => x.projectId === i.projectId && x.kind === "preview" && x.status === "completed" && x.planVersion && planAt(db, i.projectId, x.planVersion).stage === "edit");
    const exported = db.editJobs.findLast(x => x.projectId === i.projectId && x.kind === "export" && x.status === "completed" && x.planVersion === head);
    if ((i.state === "waiting" || i.state === "working") && footage) for (const s of AHEAD[i.step]) { const t = takes(s, footage); left = t === undefined || left === undefined ? undefined : left + t; }
    const findings = (seen?.info?.findings ?? []).filter(f => f.severity !== "minor");
    // Changed in the editor after the batch was done with it: what was watched is no longer what would be exported.
    const status = !footage ? "uploading" : i.state === "exported" && !exported ? seen ? "review" : "changed" : i.state === "review" && plan?.stage === "edit" && !seen ? "changed" : i.state === "review" && (findings.length || (seen?.info?.score ?? 0) < 80) ? "check" : i.state;
    return { id: i.id, projectId: i.projectId, name: i.name, status, step: i.step, progress: j && busy(j) ? j.progress : undefined, error: i.error, version: head, seconds: Math.round(footage),
      preview: latest && { job: latest.id, version: latest.planVersion, score: latest.info?.score, seconds: latest.info?.duration, sheets: latest.info?.sheets, current: latest === seen }, findings: findings.map(f => ({ time: f.time, evidence: f.evidence, severity: f.severity })).slice(0, 8),
      repaired: i.repairs > 0, planner: plan?.planner.source, fallback: plan?.planner.source === "fallback" && aiChoice() !== "template", exported: exported?.id, usd: db.editJobs.filter(x => x.projectId === i.projectId).reduce((n, x) => n + (x.estimatedCostUsd ?? 0), 0) };
  });
  const open = items.filter(i => i.status === "waiting" || i.status === "working").length;
  return { id: b.id, name: b.name, status: b.status, createdAt: b.createdAt, client: db.clients.find(c => c.id === b.clientId)?.name, items, open, waitingFor: open && b.status === "open" ? state.short || undefined : undefined,
    secondsLeft: open && left !== undefined ? Math.round(left / Math.max(1, config().render.concurrency)) : undefined, parallel: config().render.concurrency, ai: aiChoice() };
}
export async function listBatches(who: Principal) {
  return Promise.all((await repo.read()).batches.filter(b => b.ownerId === who.id).slice(0, 50).map(async b => { const v = await viewBatch(who, b.id); return { id: v.id, name: v.name, status: v.status, createdAt: v.createdAt, client: v.client, total: v.items.length, open: v.open, toReview: v.items.filter(i => ["review", "check", "changed"].includes(i.status)).length, failed: v.items.filter(i => i.status === "failed").length, exported: v.items.filter(i => i.status === "exported").length }; }));
}
