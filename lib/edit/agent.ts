/** The editing agent: the model looks, calls tools, reads what happened and continues. It works on a copy of one
 *  version; all its changes become a single new version, and nothing changes if it achieves nothing. */
import { runTask } from "../ai/service.ts";
import { data } from "../ai/prompts.ts";
import type { LlmProvider } from "../ai/provider.ts";
import { AppError } from "../store.ts";
import { forModel } from "./recall.ts";
import { runTool, type ToolCall, type Workspace } from "./tools.ts";

export const MAX_STEPS = 6;
const READS = new Set(["timeline", "transcript", "assets"]);

export async function runAgent(request: string, w: Workspace, note: (t: string) => Promise<unknown>, llm?: LlmProvider): Promise<{ trace: string[]; model: string; summary: string }> {
  // What the person asked for counts as said: their own figures and claims are theirs to make.
  w.said = `${w.said} ${request}`;
  const trace: string[] = [], seen = new Set<string>();
  let history = `timeline:\n${runTool(w, blank("timeline"))}`, model = "", summary = "";
  for (let step = 0; step < MAX_STEPS; step++) {
    await note(`Editing agent, step ${step + 1}`);
    const result = await runTask("agent", `Carry out the request.\n${data({ request: request.slice(0, 500), client: forModel(w.ctx.brief?.memory), results: history.slice(-3500) })}`, { provider: llm, project: w.ctx.brief });
    model = result.model;
    summary = result.value.summary;
    const calls = result.value.calls.filter(c => { const k = JSON.stringify(c); if (seen.has(k)) return false; seen.add(k); return true; });
    if (!calls.length) break;
    let wrote = false, failed = false;
    for (const call of calls) {
      let said: string;
      try { said = runTool(w, call); wrote ||= !READS.has(call.tool); }
      catch (e: any) { said = `Failed: ${String(e?.message).slice(0, 200)}`; failed = true; }
      const line = `${call.tool}${call.scene ? ` ${call.scene}` : ""}: ${said}`;
      trace.push(line.slice(0, 200));
      history += `\n${line}`;
    }
    // Finished when it says so and everything it tried worked.
    if (result.value.done && !failed && (wrote || !calls.some(c => READS.has(c.tool)))) break;
  }
  if (!w.changes.length) throw new AppError(`Nothing was changed. ${summary || trace.at(-1) || "The model found nothing it could do with its tools."}`.slice(0, 300), 422);
  return { trace, model, summary };
}

export const blank = (tool: ToolCall["tool"]): ToolCall => ({ tool, scene: 0, template: "", layout: "", title: "", items: [], file: "", value: "", from: 0, to: 0 });
