/** The editing workflow. LangGraph decides what happens next; the services and pg-boss jobs do the work.
 *  Every node is safe to run again: its job has a key, so a restart finds the job instead of repeating it. */
import { Annotation, Command, END, interrupt, START, StateGraph } from "@langchain/langgraph";
import type { Principal } from "../auth.ts";
import { AppError, repo } from "../store.ts";
import { checkpointer } from "./checkpoints.ts";
import { cancelJobs, MOVED, onJobEnd, reconcileEdits, SAFE_FIXES, startJob, type JobInput } from "./jobs.ts";
import { keep } from "./memory.ts";
import { planBody, validatePlan } from "./plan.ts";
import { owned } from "./service.ts";
import { approve, latestVersion, planAt, requireApproval, planHash } from "./versions.ts";
import type { EditJob, EditJobKind } from "./types.ts";

const ATTEMPTS = 2;
type Step = "analyze" | "plan" | "validate" | "render" | "approval" | "compose" | "revise" | "exportHD" | "paused";
const last = <T>(fallback: T) => Annotation<T>({ reducer: (_, b) => b, default: () => fallback });
const State = Annotation.Root({
  projectId: last(""), ownerId: last(""), thread: last(""), entry: last<"analyze" | "approval">("analyze"),
  seq: last(0), tries: last(0), version: last(0), feedback: last(""), error: last(""), failedAt: last<Step | "">(""),
  outcome: last<"" | "cancelled" | "exported">(""),
});
type S = typeof State.State;
export type Decision = { action: "approve"; stage?: "rough" } | { action: "changes"; feedback: string } | { action: "cancel" } | { action: "retry" };

const principal = (s: S): Principal => ({ id: s.ownerId, email: "", role: "editor" });
const cancelled = () => new Command({ goto: END, update: { outcome: "cancelled" as const } });

/** Queues the node's job once and waits for it without holding anything in memory. */
async function job(s: S, node: Step, kind: EditJobKind, input: JobInput = {}): Promise<EditJob> {
  const started = await startJob(principal(s), s.projectId, kind, { ...input, key: `${s.thread}:${node}:${s.seq}` });
  if (started.status === "queued" || started.status === "running") interrupt({ waiting: started.id, node });
  return (await repo.read()).editJobs.find(j => j.id === started.id)!;
}

/** A failed step is tried once more, then stops with its reason until the user decides. */
const failed = (s: S, node: Step, error: string) => s.tries + 1 < ATTEMPTS && !error.startsWith(MOVED) // trying again by itself would bury that change
  ? new Command({ goto: node, update: { tries: s.tries + 1, seq: s.seq + 1, error } })
  : new Command({ goto: "paused", update: { failedAt: node, error } });
const next = (s: S, goto: Step, update: Partial<S> = {}) => new Command({ goto, update: { tries: 0, seq: s.seq + 1, error: "", ...update } });

function step(node: Step, run: (s: S) => Promise<Command>) {
  return async (s: S): Promise<Command> => {
    try { return await run(s); }
    catch (e: any) {
      if (!(e instanceof AppError)) throw e; // includes LangGraph's own interrupt
      return new Command({ goto: "paused", update: { failedAt: node, error: e.message } });
    }
  };
}

const graph = new StateGraph(State)
  .addNode("analyze", step("analyze", async s => {
    const j = await job(s, "analyze", "analyze");
    return j.status === "completed" ? next(s, "plan") : j.status === "cancelled" ? cancelled() : failed(s, "analyze", j.error!);
  }), { ends: ["plan", "analyze", "paused", END] })
  .addNode("plan", step("plan", async s => {
    const j = await job(s, "plan", "plan");
    return j.status === "completed" ? next(s, "validate", { version: j.planVersion!, tries: s.tries }) : j.status === "cancelled" ? cancelled() : failed(s, "plan", j.error!);
  }), { ends: ["validate", "plan", "paused", END] })
  .addNode("validate", step("validate", async s => {
    const db = await repo.read();
    try { validatePlan(planBody(planAt(db, s.projectId, s.version)), s.projectId, db.editMedia); }
    catch (e: any) { return failed(s, "plan", e.message); }
    return next(s, "render");
  }), { ends: ["render", "plan", "paused"] })
  .addNode("render", step("render", async s => {
    const j = await job(s, "render", "preview", { planVersion: s.version });
    return j.status === "completed" ? next(s, "approval") : j.status === "cancelled" ? cancelled() : failed(s, "render", j.error!);
  }), { ends: ["approval", "render", "paused", END] })
  .addNode("approval", async (s: S) => {
    const decision = interrupt({ approval: s.version }) as Decision;
    // Nothing is composed until the rough cut is approved, and nothing exported until the edit is.
    if (decision.action === "approve") return next(s, decision.stage === "rough" ? "compose" : "exportHD");
    if (decision.action === "changes") return next(s, "revise", { feedback: decision.feedback });
    return cancelled();
  }, { ends: ["compose", "exportHD", "revise", END] })
  .addNode("compose", step("compose", async s => {
    const j = await job(s, "compose", "compose", { planVersion: s.version });
    return j.status === "completed" ? next(s, "validate", { version: j.planVersion! }) : j.status === "cancelled" ? cancelled() : failed(s, "compose", j.error!);
  }), { ends: ["validate", "compose", "paused", END] })
  .addNode("revise", step("revise", async s => {
    const j = await job(s, "revise", "revise", { planVersion: s.version, feedback: s.feedback });
    if (j.status === "completed") return next(s, "validate", { version: j.planVersion! });
    // The last valid version stays; the person rewords the request.
    return next(s, "approval", { error: j.status === "failed" ? j.error! : "" });
  }), { ends: ["validate", "approval", "paused"] })
  .addNode("exportHD", step("exportHD", async s => {
    const j = await job(s, "exportHD", "export", { planVersion: s.version });
    return j.status === "completed" ? new Command({ goto: END, update: { outcome: "exported", error: "" } })
      : j.status === "cancelled" ? cancelled() : failed(s, "exportHD", j.error!);
  }), { ends: ["exportHD", "paused", END] })
  .addNode("paused", async (s: S) => {
    const decision = interrupt({ paused: s.failedAt, error: s.error }) as Decision;
    return decision.action === "retry" ? next(s, s.failedAt as Step) : cancelled();
  }, { ends: ["analyze", "plan", "validate", "render", "compose", "revise", "exportHD", END] })
  .addConditionalEdges(START, s => s.entry, ["analyze", "approval"]);

const compiled = async () => graph.compile({ checkpointer: await checkpointer() });
const config = (thread: string) => ({ configurable: { thread_id: thread } });
const threadOf = (projectId: string, run: number) => `edit:${projectId}:${run}`;

/** One change to a project's workflow at a time. */
const g = globalThis as unknown as { rvLocks?: Map<string, Promise<unknown>> };
function locked<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const locks = (g.rvLocks ??= new Map());
  const result = (locks.get(projectId) ?? Promise.resolve()).catch(() => {}).then(fn);
  locks.set(projectId, result.catch(() => {}));
  return result;
}

interface Waiting { waiting?: string; approval?: number; paused?: Step; error?: string; node?: Step }
async function position(projectId: string) {
  const project = (await repo.read()).editProjects.find(p => p.id === projectId);
  if (!project?.run) return { project, state: undefined, waiting: undefined, next: [] as string[] };
  const snapshot = await (await compiled()).getState(config(threadOf(projectId, project.run)));
  return { project, state: snapshot.values as S, next: snapshot.next as string[], waiting: snapshot.tasks.flatMap(t => t.interrupts)[0]?.value as Waiting | undefined };
}

/** Moves on past every job that has finished. */
async function drive(projectId: string) {
  for (let i = 0; i < 12; i++) {
    const { project, waiting, state, next } = await position(projectId);
    if (!state) return;
    const thread = config(threadOf(projectId, project!.run!));
    if (waiting?.waiting) {
      const j = (await repo.read()).editJobs.find(x => x.id === waiting.waiting);
      if (j && (j.status === "queued" || j.status === "running")) return;
      await (await compiled()).invoke(new Command({ resume: true }), thread);
    } else if (!waiting && next.length) await (await compiled()).invoke(null, thread); // stopped mid-step by a restart
    else return;
  }
}
export const advance = (projectId: string) => locked(projectId, () => drive(projectId));
onJobEnd("workflow", advance);

async function begin(projectId: string, ownerId: string, entry: "analyze" | "approval", version: number) {
  const run = await repo.update(db => { const p = db.editProjects.find(x => x.id === projectId)!; return (p.run = (p.run ?? 0) + 1); });
  const thread = threadOf(projectId, run);
  await (await compiled()).invoke({ projectId, ownerId, thread, entry, version }, config(thread));
}
const resume = async (projectId: string, run: number, decision: Decision) =>
  (await compiled()).invoke(new Command({ resume: decision }), config(threadOf(projectId, run)));

export async function view(who: Principal, projectId: string) {
  owned(await repo.read(), who, projectId);
  await reconcileEdits();
  await advance(projectId);
  const { project, state, waiting } = await position(projectId);
  const db = await repo.read();
  const active = db.editJobs.find(j => j.projectId === projectId && (j.status === "queued" || j.status === "running"));
  const status = !state ? "idle" as const : waiting?.paused ? "paused" as const : waiting?.approval !== undefined ? "awaiting_approval" as const
    : waiting?.waiting ? "working" as const : state.outcome || ("working" as const);
  return {
    status, step: waiting?.paused ?? waiting?.node, version: state?.version || latestVersion(db, projectId) || undefined,
    error: state?.error || undefined, progress: active?.progress, approval: project?.approval,
    stage: db.editPlans.find(p => p.projectId === projectId && p.version === (state?.version || latestVersion(db, projectId)))?.stage,
  };
}

export type Action = { action?: unknown; feedback?: unknown; keep?: unknown; version?: unknown; lines?: unknown };
function correctedLines(input: unknown) {
  const lines = Array.isArray(input) ? input.slice(0, 200).map((l: any) => ({ mediaId: String(l?.mediaId ?? ""), start: Number(l?.start), end: Number(l?.end), text: String(l?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300) })) : [];
  if (!lines.length || lines.some(l => !(l.end > l.start && l.start >= 0 && l.end < 86_400))) throw new AppError("Send the transcript lines with their times");
  return lines; // an emptied line means: cut it
}

export async function act(who: Principal, projectId: string, input: Action) {
  owned(await repo.read(), who, projectId);
  const action = String(input.action ?? "");
  if (action === "cancel") await cancelJobs(who, projectId);
  await reconcileEdits();
  await locked(projectId, async () => {
    await drive(projectId);
    const { project, waiting } = await position(projectId);
    const db = await repo.read();
    const newest = latestVersion(db, projectId);
    const busy = !!waiting?.waiting;
    if (action === "start") {
      if (busy) return; // a second click finds the run already going
      if (!db.editMedia.some(m => m.projectId === projectId && m.role === "raw")) throw new AppError("Upload raw footage first", 409);
      await begin(projectId, who.id, "analyze", 0);
    } else if (action === "cancel") {
      if (waiting && !waiting.waiting) await resume(projectId, project!.run!, { action: "cancel" });
    } else if (action === "retry") {
      if (!waiting?.paused) throw new AppError("Nothing is waiting to be retried", 409);
      await resume(projectId, project!.run!, { action: "retry" });
    } else if (action === "recompose") {
      // Asks the model again for the scenes of the approved rough cut this edit came from. The cuts stay as approved.
      if (busy) throw new AppError("Wait for the current step to finish", 409);
      const edit = newest ? planAt(db, projectId, newest) : undefined;
      if (!edit || edit.stage !== "edit" || Number(input.version) !== newest) throw new AppError("That is not the latest edit. Reload and try again.", 409);
      const from = project!.roughApproval && db.editPlans.find(p => p.projectId === projectId && p.version === project!.roughApproval!.version && p.stage === "rough");
      if (!from || project!.roughApproval!.planHash !== planHash(from)) throw new AppError("The approved rough cut was not found. Plan again from the footage.", 409);
      await begin(projectId, who.id, "approval", from.version);
      const run = (await repo.read()).editProjects.find(p => p.id === projectId)!.run!;
      await resume(projectId, run, { action: "approve", stage: "rough" });
    } else if (action === "changes" || action === "approve" || action === "transcript") {
      if (busy) throw new AppError("Wait for the current step to finish", 409);
      const version = Number(input.version);
      if (!newest || version !== newest) throw new AppError("That is not the latest version. Reload and try again.", 409);
      const feedback = action === "transcript" ? `lines:${JSON.stringify(correctedLines(input.lines))}` : String(input.feedback ?? "").trim();
      if (action === "changes" && feedback.length < 3) throw new AppError("Say what should change");
      const stage = planAt(await repo.read(), projectId, version).stage;
      if (action === "approve") await approve(who, projectId, version);
      if (action === "changes" && feedback !== SAFE_FIXES && !/^(go back|restore|revert)\b/i.test(feedback))
        await repo.update(d => keep(d, who, owned(d, who, projectId), { text: feedback, scope: input.keep, version, key: `said:${projectId}:${version}:${feedback}` }));
      // After an export, or a plan made outside the workflow, a new run starts at the approval step.
      if (waiting?.approval !== version) await begin(projectId, who.id, "approval", version);
      const run = (await repo.read()).editProjects.find(p => p.id === projectId)!.run!;
      if (action === "approve" && stage !== "rough") requireApproval(await repo.read(), projectId, version);
      await resume(projectId, run, action === "approve" ? { action: "approve", ...(stage === "rough" ? { stage } : {}) } : { action: "changes", feedback });
    } else throw new AppError("Unknown action");
    await drive(projectId);
  });
  return view(who, projectId);
}
