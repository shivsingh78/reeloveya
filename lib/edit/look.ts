/** One look at the finished video by a model that can see, asked for by a person. What it says is an opinion: it is shown
 *  beside the measurements, never counted in the score and never acted on by itself. */
import { existsSync, readFileSync } from "node:fs";
import type { Principal } from "../auth.ts";
import { aiChoice, config } from "../env.ts";
import { engine, NAMES, paid, editingProblem, worstCase } from "../ai/registry.ts";
import { runTask } from "../ai/service.ts";
import type { LlmProvider } from "../ai/provider.ts";
import { data, PROMPTS } from "../ai/prompts.ts";
import { AppError, now, repo } from "../store.ts";
import type { Database } from "../types.ts";
import { sheetFile } from "./jobs.ts";
import { owned } from "./service.ts";
import type { EditJob } from "./types.ts";

/** Room for the tokens of one picture, which are not counted by its characters. */
export const PICTURE = 6000;
const previewOf = (db: Database, who: Principal, projectId: string, jobId: string): EditJob => {
  owned(db, who, projectId);
  const j = db.editJobs.find(x => x.id === jobId && x.projectId === projectId && x.kind === "preview" && x.status === "completed");
  if (!j?.info?.sheets?.length || !existsSync(sheetFile(j, 1))) throw new AppError("There are no stills of this preview. Render it again first.", 409);
  return j;
};

/** Who would look, what it would cost at most, and why it cannot be done. Nothing is sent to find out. */
export async function lookOffer(who: Principal, projectId: string, jobId: string) {
  const db = await repo.read(), j = previewOf(db, who, projectId, jobId), id = aiChoice(), stills = j.info!.sheets!.reduce((n, s) => n + s.scenes.length, 0);
  if (id === "template" || id === "invalid") return { stills, problem: "No AI model is selected (AI Integrations)" };
  const cloud = paid(id), problem = cloud ? editingProblem({ cloud: { provider: id } }) : "";
  let most: number | undefined;
  // Two answers at most: the second only when the first was not usable.
  if (cloud && !problem) { const ai = engine(id, "look", false, config()); most = 2 * ai.models.reduce((n, m) => n + worstCase(m, PROMPTS.look.system.length + 2000 + PICTURE * j.info!.sheets!.length, ai.maxOutput), 0); }
  return { stills, provider: id, name: NAMES[id], cloud, most, problem };
}

export async function look(who: Principal, projectId: string, jobId: string, input: { to?: unknown }, options: { provider?: LlmProvider; signal?: AbortSignal } = {}) {
  const offer = await lookOffer(who, projectId, jobId);
  if (offer.problem || !offer.provider) throw new AppError(offer.problem ?? "No model", 409);
  // The yes names the company, so that a yes given for one is never used for another.
  if (offer.cloud && input.to !== offer.provider) throw new AppError(`Stills are sent to ${offer.name} only when you say so each time`, 403);
  const db = await repo.read(), j = previewOf(db, who, projectId, jobId), sheets = j.info!.sheets!, known = new Set(sheets.flatMap(s => s.scenes));
  const at = now(), { value, model, usd } = await runTask("look", data({ pictures: sheets.map((s, i) => ({ picture: i + 1, scenes_left_to_right_then_down: s.scenes })) }), {
    provider: options.provider, signal: options.signal, project: { id: projectId, ...(offer.cloud ? { cloud: { provider: offer.provider } } : {}) },
    images: sheets.map((_, i) => ({ mime: "image/jpeg" as const, data: readFileSync(sheetFile(j, i + 1)).toString("base64") })),
    check: v => v.notes.every((n: { scene: number }) => known.has(n.scene)) ? "" : `There is no such scene. The scenes are ${[...known].join(", ")}`,
  });
  return repo.update(d => {
    const job = d.editJobs.find(x => x.id === jobId);
    if (!job?.info) throw new AppError("The preview is gone", 404);
    job.info = { ...job.info, look: { at, by: who.id, provider: offer.provider!, model, usd, stills: offer.stills, notes: value.notes } };
    return job.info.look!;
  });
}
