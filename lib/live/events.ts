/** What changed in a project, told to whoever is watching it. An event is a hint to look again: the store stays the only
 *  truth, so a missed event costs nothing once the watcher reloads. No words, briefs or file names are ever in one. */
import type { Database } from "../types.ts";

export type LiveType = "timeline.updated" | "analysis.completed" | "job.queued" | "job.progress" | "preview.ready" | "export.ready" | "job.completed" | "job.failed" | "job.cancelled" | "project.updated";
export interface LiveEvent { id: string; type: LiveType; projectId: string; at: string; data: Record<string, unknown> }
type Listener = (e: LiveEvent) => void;

// Shared by every copy of this module that a development server loads.
const g = globalThis as unknown as { rvLive?: { boot: string; seq: number; listeners: Map<string, Set<Listener>> } };
const live = (g.rvLive ??= { boot: Date.now().toString(36), seq: 0, listeners: new Map() });
export const position = () => `${live.boot}-${live.seq}`;

export function subscribe(projectId: string, listener: Listener): () => void {
  const all = live.listeners.get(projectId) ?? new Set();
  if (all.size >= 30) throw new Error("Too many open editors for this project");
  live.listeners.set(projectId, all.add(listener));
  return () => { all.delete(listener); if (!all.size) live.listeners.delete(projectId); };
}
const ends = globalThis as unknown as { rvEnds?: Set<() => void> };
/** An open stream would keep a stopping server waiting for ever. Each one is closed as soon as it is told to stop. */
export function untilShutdown(end: () => void): () => void {
  const all = ends.rvEnds ??= (() => { const set = new Set<() => void>(); for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { for (const f of [...set]) f(); }); return set; })();
  all.add(end);
  return () => { all.delete(end); };
}
export const watchers = (projectId: string) => live.listeners.get(projectId)?.size ?? 0;

type Seen = { jobs: Map<string, { projectId: string; kind: string; status: string; progress: string; version?: number }>; projects: Map<string, { version: number; by: string; rest: string }> };
/** The few facts of the store that a watcher cares about. */
export function look(db: Database): Seen {
  const projects: Seen["projects"] = new Map();
  for (const p of db.editProjects) projects.set(p.id, { version: 0, by: "", rest: `${p.updatedAt}|${p.approval?.version ?? ""}|${p.roughApproval?.version ?? ""}|${JSON.stringify(p.sharing ?? "")}|${p.cloud?.provider ?? ""}|` });
  for (const p of db.editPlans) { const x = projects.get(p.projectId); if (x && p.version > x.version) { x.version = p.version; x.by = p.planner.source; } }
  for (const m of [...db.editMedia, ...db.editAnalyses, ...db.editReferences]) { const x = projects.get(m.projectId); if (x) x.rest += `${m.id}${m.createdAt};`; }
  return { projects, jobs: new Map(db.editJobs.map(j => [j.id, { projectId: j.projectId, kind: j.kind, status: j.status, progress: j.progress, version: j.planVersion }])) };
}

/** The desktop program shows progress on the taskbar and says when something is ready. It learns kinds and ids only. */
function tellDesktop(before: Seen, after: Seen) {
  if (process.env.REELOVEYA_DESKTOP !== "1" || !process.send) return;
  const active = (s: string) => s === "queued" || s === "running";
  const ended = [...after.jobs].filter(([id, j]) => active(before.jobs.get(id)?.status ?? "") && ["completed", "failed"].includes(j.status)).map(([, j]) => ({ kind: j.kind, ok: j.status === "completed", project: j.projectId }));
  const changed = ended.length || [...after.jobs].some(([id, j]) => before.jobs.get(id)?.status !== j.status);
  if (changed) process.send({ type: "jobs", busy: [...after.jobs.values()].filter(j => active(j.status)).length, ended });
}

/** Compares two looks and tells the watchers. Called after the change is saved, from the one place that saves. */
export function announce(before: Seen, after: Seen) {
  tellDesktop(before, after);
  const send = (type: LiveType, projectId: string, data: LiveEvent["data"]) => {
    const e: LiveEvent = { id: `${live.boot}-${++live.seq}`, type, projectId, at: new Date().toISOString(), data };
    for (const l of [...(live.listeners.get(projectId) ?? [])]) try { l(e); } catch (x: any) { console.error("live listener failed:", x?.message); }
  };
  for (const [id, p] of after.projects) {
    const old = before.projects.get(id);
    if (!old) continue;
    if (p.version !== old.version) send("timeline.updated", id, { version: p.version, by: p.by });
    else if (p.rest !== old.rest) send("project.updated", id, {});
  }
  for (const [id, j] of after.jobs) {
    const old = before.jobs.get(id), data = { job: id, kind: j.kind, status: j.status, progress: j.progress, ...(j.version ? { version: j.version } : {}) };
    if (old?.status === j.status) { if (old.progress !== j.progress) send("job.progress", j.projectId, data); continue; }
    if (j.status === "queued") send("job.queued", j.projectId, data);
    else if (j.status === "running") send("job.progress", j.projectId, data);
    else if (j.status === "failed") send("job.failed", j.projectId, data);
    else if (j.status === "cancelled") send("job.cancelled", j.projectId, data);
    else send(j.kind === "analyze" ? "analysis.completed" : j.kind === "preview" ? "preview.ready" : j.kind === "export" ? "export.ready" : "job.completed", j.projectId, data);
  }
}
