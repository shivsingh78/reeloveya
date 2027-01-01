/** Every model provider the app can use, in one list. Nothing outside this folder knows one from another. */
import { aiChoice, config, providerProblem, type Config } from "../env.ts";
import { AppError } from "../store.ts";
import { anthropicProvider } from "./anthropic.ts";
import { loopbackUrl, ollamaProvider } from "./ollama.ts";
import { openaiProvider } from "./openai.ts";
import type { AiId, Cloud } from "./prefs.ts";
import type { Task } from "./prompts.ts";
import type { LlmProvider } from "./provider.ts";
import { readKey } from "./vault.ts";

export const NAMES: Record<AiId, string> = { ollama: "Ollama", openai: "OpenAI", anthropic: "Anthropic" };
const isCloud = (id: string): id is Cloud => id === "openai" || id === "anthropic";
export const paid = (id: string) => isCloud(id);

/** USD per million tokens [input, output], list prices. OpenAI checked 2026-12-30, Anthropic 2026-12-10. */
const PRICES: Record<string, [number, number]> = {
  "gpt-6-luna": [0.1, 0.5], "gpt-5.4-nano": [0.2, 1.25], "gpt-5.4-mini": [0.75, 4.5], "gpt-6.1-terra": [1, 5],
  "claude-opus-5-6": [4, 20], "claude-opus-5-5": [4, 20], "claude-sonnet-5-6": [2, 10], "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.5, 2.5], // the price of long prompts, so an estimate is never too low
  "claude-haiku-4-5": [1, 5], "claude-fable-5-2": [8, 40],
};
export function knownPrice(model: string, c: Config = config()): [number, number] | undefined {
  for (const entry of c.openai.prices.split(",")) {
    const [name, input, output] = entry.trim().split(":");
    if (name === model && Number(input) >= 0 && Number(output) >= 0) return [Number(input), Number(output)];
  }
  return c.aiPrices[model] ?? PRICES[model];
}
export function priceOf(model: string): [number, number] {
  const p = knownPrice(model);
  if (!p) throw new AppError(`No price known for model ${model}. Enter it on the AI Integrations page, or in OPENAI_PRICES, so spending can be capped.`, 402);
  return p;
}

const EDITING = new Set<Task>(["editplan", "storyboard", "agent", "look"]);
export const isEditing = (task: Task) => EDITING.has(task);
/** Why the chosen model may not help with this video; empty when it may. Money and the person's words each need their own
 *  yes: one for paid help with editing at all, and one for this project and this company. */
export function editingProblem(project?: { cloud?: { provider: string } }, c: Config = config()): string {
  const id = aiChoice(c);
  if (id === "ollama") return "";
  if (!isCloud(id)) return "No AI model is selected (AI Integrations)";
  if (!c.paidEditing) return `${NAMES[id]} is a paid service, and paid help with editing is not switched on (AI Integrations)`;
  const problem = providerProblem(id, c);
  if (problem) return `${NAMES[id]} is not ready. ${problem}`;
  return project?.cloud?.provider === id ? "" : `This project's words may not be sent to ${NAMES[id]}. Its owner can allow it in the editor, under "AI access"`;
}

const keyFor = (id: Cloud, c: Config) => c[id].saved ? readKey(c.storagePath, id, c[id].saved) : Promise.resolve(c[id].key);
export async function cloudProvider(id: Cloud, c: Config = config()): Promise<LlmProvider> {
  const key = await keyFor(id, c);
  return id === "openai" ? openaiProvider(key, c.openai.timeoutSec) : anthropicProvider(key, c.anthropic.timeoutSec);
}

const MAX_OUTPUT = 8000; // includes reasoning tokens
export interface Engine { id: AiId; paid: boolean; models: string[]; maxOutput: number; provider(): Promise<LlmProvider> }
/** What differs between providers. Local inference is free, so it never touches the ledger. */
export function engine(id: AiId, task: Task, strong = false, c: Config = config()): Engine {
  if (id === "ollama") {
    loopbackUrl(c.ollama.baseUrl);
    // Edit planning is followed by a render, so the model is released at once. A storyboard is several calls in a row.
    const edit = task === "editplan";
    return { id, paid: false, models: [c.ollama.model], maxOutput: edit ? 600 : task === "storyboard" ? 1200 : task === "agent" || task === "look" ? 700 : task === "ping" ? 50 : 1500, provider: async () => ollamaProvider(edit ? { ...c.ollama, keepAlive: 0 } : c.ollama) };
  }
  // A model a person chose is the only one used: no other, dearer one steps in when it fails.
  const chosen = c.aiModels[id], o = c.openai;
  const models = chosen ? [chosen] : id === "anthropic" ? [c.anthropic.model] : [...new Set([strong ? o.strongModel : task === "analyze" || isEditing(task) ? o.analysisModel : o.scriptModel, ...(task === "ping" ? [] : [o.strongModel])])];
  return { id, paid: true, models, maxOutput: task === "ping" ? 2000 : MAX_OUTPUT, provider: () => cloudProvider(id, c) };
}
/** The most one request can cost: at most one token per character sent, and the longest answer allowed. */
export const worstCase = (model: string, chars: number, maxOutput: number) => { const [i, o] = priceOf(model); return ((chars + 2000) * i + maxOutput * o) / 1e6; };
