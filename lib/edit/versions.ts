/** Immutable plan versions and the approval that goes with exactly one of them. */
import { createHash } from "node:crypto";
import type { Principal } from "../auth.ts";
import { AppError, log, newId, now, repo } from "../store.ts";
import type { Database } from "../types.ts";
import { remember } from "./memory.ts";
import { planBody } from "./plan.ts";
import { owned } from "./service.ts";
import type { EditPlan, PlanBody } from "./types.ts";

/** Key order must not matter: PostgreSQL reorders the keys of stored JSON. */
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().filter(k => (v as any)[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(",")}}`
  : JSON.stringify(v);
export const planHash = (plan: EditPlan) => createHash("sha256").update(stable(planBody(plan))).digest("hex");

export const latestVersion = (db: Database, projectId: string) => Math.max(0, ...db.editPlans.filter(p => p.projectId === projectId).map(p => p.version));
export function planAt(db: Database, projectId: string, version: number): EditPlan {
  const plan = db.editPlans.find(p => p.projectId === projectId && p.version === version);
  if (!plan) throw new AppError("Plan version not found", 404);
  return plan;
}

/** Adds the next version. Any earlier approval stops counting. Run inside repo.update. */
export function addPlan(db: Database, projectId: string, body: PlanBody, extra: Pick<EditPlan, "planner" | "ai" | "parentVersion" | "changes" | "feedback" | "key" | "memory">): EditPlan {
  const existing = extra.key ? db.editPlans.find(p => p.projectId === projectId && p.key === extra.key) : undefined;
  if (existing) return existing;
  const plan: EditPlan = { ...body, ...extra, id: newId(), version: latestVersion(db, projectId) + 1, createdAt: now() };
  db.editPlans.push(plan);
  const project = db.editProjects.find(p => p.id === projectId)!;
  delete project.approval;
  project.updatedAt = now();
  log(db, `Editing plan v${plan.version} created: ${project.name}`, project.ownerId);
  return plan;
}

/** Approval names one version, its exact contents, and needs a preview the user could have watched. */
export async function approve(who: Principal, projectId: string, version: number) {
  return repo.update(db => {
    const project = owned(db, who, projectId);
    const plan = planAt(db, projectId, version);
    if (!db.editJobs.some(j => j.projectId === projectId && j.kind === "preview" && j.planVersion === version && j.status === "completed"))
      throw new AppError("Watch a finished preview of this version before approving it", 409);
    const approval = { version, planHash: planHash(plan), by: who.id, at: now() };
    // The rough cut is approved to compose on it; only a finished edit can be approved for export.
    if (plan.stage === "rough") project.roughApproval = approval; else project.approval = approval;
    if (plan.stage !== "rough") remember(db, project, plan);
    log(db, `${plan.stage === "rough" ? "Rough cut" : "Edit"} v${version} approved: ${project.name}`, project.ownerId);
    return approval;
  });
}

export function requireApproval(db: Database, projectId: string, version: number) {
  const approval = db.editProjects.find(p => p.id === projectId)?.approval;
  if (!approval || planAt(db, projectId, version).stage === "rough" || approval.version !== version || approval.planHash !== planHash(planAt(db, projectId, version)))
    throw new AppError("Only the approved version can be exported. Approve it first.", 409);
}
