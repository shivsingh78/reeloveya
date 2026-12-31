/** Asks the configured model for the storyboard, a few beats at a time. A failure leaves those beats to the plain
 *  fallback and is reported with the plan, scene by scene; it never stops the edit and is never hidden. */
import { runTask } from "../ai/service.ts";
import { data } from "../ai/prompts.ts";
import type { LlmProvider } from "../ai/provider.ts";
import { aiChoice } from "../env.ts";
import { direct, piecesOf, type Context, type Source } from "./director.ts";
import { accept, BATCH, request, type BeatChoice, type Chosen } from "./storyboard.ts";
import type { AiReport, EditPlan, PlanBody } from "./types.ts";

/** Editing never spends money unless this is switched on, even when a paid provider writes the scripts. */
export const directorProblem = () => aiChoice() === "ollama" || (aiChoice() === "openai" && process.env.EDIT_ALLOW_PAID_AI === "true") ? ""
  : aiChoice() === "openai" ? "AI_PROVIDER is openai and EDIT_ALLOW_PAID_AI is not true" : "No model is selected (AI_PROVIDER)";

/** What every earlier scene used, so that later ones do not repeat it. */
interface Used { templates: string[]; pictures: Set<string>; titles: Set<string> }
const copy = (u: Used): Used => ({ templates: [...u.templates], pictures: new Set(u.pictures), titles: new Set(u.titles) });

export async function storyboard(rough: PlanBody, sources: Source[], ctx: Context, note: (t: string) => Promise<unknown>, llm?: LlmProvider): Promise<{ body: PlanBody; planner: EditPlan["planner"]; ai?: AiReport }> {
  const started = Date.now(), beats = piecesOf(rough);
  const said = beats.flatMap(c => c.captions.map(q => q.text)).join(" ");
  const problem = directorProblem();
  const ai: AiReport = { calls: 0, asked: beats.length, accepted: 0, retried: 0, failures: problem ? [problem] : [], fallback: [] };
  const chosen: Chosen[] = [];
  let used: Used = { templates: [], pictures: new Set(), titles: new Set() }, model: string | undefined, inARow = 0;

  const ask = async (numbers: number[], notes?: Map<number, string>) => {
    ai.calls++;
    const out = new Map<number, BeatChoice>();
    try {
      const result = await runTask("storyboard", `Direct these beats.\n${data(request(numbers, beats, ctx, used.templates, notes))}`, { provider: llm });
      model = result.model;
      for (const b of result.value.beats) if (numbers.includes(b.n - 1) && !out.has(b.n - 1)) out.set(b.n - 1, b);
      inARow = 0;
    } catch (e: any) {
      inARow++;
      ai.failures.push(`Scenes ${numbers[0] + 1} to ${numbers.at(-1)! + 1}: ${String(e?.message).slice(0, 200)}`);
    }
    return out;
  };
  /** Judges a batch in order, starting from what earlier batches used. */
  const judge = (numbers: number[], choices: Map<number, BeatChoice>) => {
    const now = copy(used), out: Chosen[] = [];
    for (const i of numbers) {
      let one = accept(choices.get(i), beats[i], i, said, ctx, now.templates, now.pictures);
      const title = one.scene.title?.toLowerCase();
      if (!one.refused && title && now.titles.has(title)) {
        one = accept({ ...choices.get(i)!, template: "talk" }, beats[i], i, said, ctx, now.templates, now.pictures);
        one.refused = one.scene.reason = "The same title was already shown";
      }
      if (title && !one.refused) now.titles.add(title);
      one.scene.assets?.forEach(id => now.pictures.add(id));
      now.templates.push(one.scene.layout === "card" ? `${one.scene.template}:card` : one.scene.template);
      out.push(one);
    }
    return { out, now };
  };

  for (let from = 0; from < beats.length; from += BATCH) {
    const numbers = beats.slice(from, from + BATCH).map((_, i) => from + i);
    let choices = new Map<number, BeatChoice>();
    // One slow or broken answer does not cost the other scenes theirs; two in a row means the model is not usable now.
    const working = !problem && inARow < 2;
    if (working) {
      await note(`Directing scenes ${from + 1} to ${from + numbers.length} of ${beats.length}`);
      choices = await ask(numbers);
    }
    let result = judge(numbers, choices);
    const wrong = numbers.filter((_, k) => result.out[k].refused);
    if (choices.size && wrong.length) {
      await note(`Asking again about ${wrong.length} scene(s) that were refused`);
      ai.retried += wrong.length;
      const second = await ask(wrong, new Map(wrong.map(i => [i, result.out[i - from].refused!])));
      if (second.size) {
        const again = judge(numbers, new Map([...choices, ...second]));
        // Kept only when it helps: a new answer can also collide with its neighbours.
        if (again.out.filter(o => o.refused).length <= result.out.filter(o => o.refused).length) result = again;
      }
    }
    if (!choices.size) result.out.forEach(o => { o.refused = o.scene.reason = problem ? "No model was asked" : working ? "The model did not answer, so rules chose this scene" : "Not asked: the model had failed twice in a row"; });
    chosen.push(...result.out);
    used = result.now;
  }
  ai.fallback = chosen.flatMap((c, i) => c.refused ? [{ scene: i + 1, why: c.refused.slice(0, 120) }] : []);
  ai.accepted = beats.length - ai.fallback.length;

  const body = direct(rough, sources, ctx, i => chosen[i]);
  const source = model ? (aiChoice() === "openai" ? "openai" as const : "ollama" as const) : "fallback" as const;
  const failed = ai.failures.length ? ` ${ai.failures.length} model call(s) failed. ${ai.failures[0]}` : "";
  const why = !model ? `Rules chose every scene, not a model.${failed || " The model returned nothing."}`
    : `${ai.accepted} of ${beats.length} scenes chosen by ${model}.${ai.fallback.length ? ` Rules chose scene ${ai.fallback.map(f => f.scene).join(", ")}.` : ""}${failed}`;
  if (ai.fallback.length) body.limitations = [why.slice(0, 300), ...body.limitations].slice(0, 30);
  return { body, planner: { source, model, ms: Date.now() - started, note: why.slice(0, 300) }, ai };
}
