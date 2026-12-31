/** Asks the configured model for the storyboard, a few beats at a time. Any failure leaves those beats to the
 *  plain fallback and is reported; it never stops the edit. */
import { runTask } from "../ai/service.ts";
import { data } from "../ai/prompts.ts";
import type { LlmProvider } from "../ai/provider.ts";
import { aiChoice } from "../env.ts";
import { direct, piecesOf, type Context, type Source } from "./director.ts";
import { accept, BATCH, request, type BeatChoice, type Chosen } from "./storyboard.ts";
import type { EditPlan, PlanBody } from "./types.ts";

/** Editing never spends money unless this is switched on, even when a paid provider writes the scripts. */
export const directorProblem = () => aiChoice() === "ollama" || (aiChoice() === "openai" && process.env.EDIT_ALLOW_PAID_AI === "true") ? ""
  : aiChoice() === "openai" ? "AI_PROVIDER is openai and EDIT_ALLOW_PAID_AI is not true" : "No model is selected (AI_PROVIDER)";

export async function storyboard(rough: PlanBody, sources: Source[], ctx: Context, note: (t: string) => Promise<unknown>, llm?: LlmProvider): Promise<{ body: PlanBody; planner: EditPlan["planner"] }> {
  const started = Date.now(), beats = piecesOf(rough);
  const said = beats.flatMap(c => c.captions.map(q => q.text)).join(" ");
  const choices = new Map<number, BeatChoice>();
  const previous: string[] = [];
  let model: string | undefined, error = directorProblem();
  for (let from = 0; !error && from < beats.length; from += BATCH) {
    await note(`Directing scenes ${from + 1} to ${Math.min(beats.length, from + BATCH)} of ${beats.length}`);
    try {
      const result = await runTask("storyboard", `Direct these beats.\n${data(request(beats, from, beats, ctx, previous))}`, { provider: llm });
      model = result.model;
      for (const b of result.value.beats) if (b.n > from && b.n <= from + BATCH) { choices.set(b.n - 1, b); previous.push(b.template); }
    } catch (e: any) { error = String(e?.message).slice(0, 200); }
  }
  const used: string[] = [];
  let refused = 0;
  const body = direct(rough, sources, ctx, (i, beat): Chosen | undefined => {
    if (!choices.size) return undefined;
    const chosen = accept(choices.get(i), beat, i, said, ctx, used);
    if (chosen.scene.reason !== "Chosen by the model from what is said") refused++;
    used.push(chosen.scene.layout === "card" ? `${chosen.scene.template}:card` : chosen.scene.template);
    return chosen;
  });
  const source = choices.size ? (model && aiChoice() === "openai" ? "openai" as const : "ollama" as const) : "fallback" as const;
  const why = !choices.size ? `Plain fallback scenes: ${error || "the model returned nothing"}.`
    : `Scenes chosen by ${model}.${refused ? ` ${refused} of ${beats.length} were refused and use the plain fallback.` : ""}${error ? ` Stopped early: ${error}.` : ""}`;
  if (!choices.size || error) body.limitations = [why, ...body.limitations].slice(0, 30);
  return { body, planner: { source, model, ms: Date.now() - started, note: why.slice(0, 300) } };
}
