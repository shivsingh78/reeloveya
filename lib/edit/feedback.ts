/** Reads feedback with rules first; asks the local model only for what the rules could not read. */
import { runTask } from "../ai/service.ts";
import { data as block } from "../ai/prompts.ts";
import type { LlmProvider } from "../ai/provider.ts";
import { aiChoice } from "../env.ts";
import { AppError } from "../store.ts";
import { parseFeedback, type Op } from "./revise.ts";
import { planDuration } from "./timeline.ts";
import type { PlanBody } from "./types.ts";

type Raw = { op: string; clips: string[]; value: string; from: number; to: number };
const one = <T extends string>(v: string, allowed: readonly T[]) => (allowed as readonly string[]).includes(v) ? (v as T) : undefined;

/** A model's suggestion becomes an operation only if every part of it is one we allow. */
export function fromModel(r: Raw): Op | undefined {
  const clips = r.clips.filter(c => /^c\d+$/.test(c));
  if (r.op === "removeClips") return clips.length ? { op: "removeClips", clips } : undefined;
  if (r.op === "cutRange") return r.to > r.from ? { op: "cutRange", from: r.from, to: r.to } : undefined;
  if (r.op === "move") return clips[0] ? { op: "move", clip: clips[0], to: Math.max(0, Math.round(r.to)) } : undefined;
  if (r.op === "targetDuration") return r.to >= 3 ? { op: "targetDuration", seconds: r.to } : undefined;
  if (r.op === "speed") return Number(r.value) >= 0.75 && Number(r.value) <= 2 ? { op: "speed", value: Number(r.value), clips } : undefined;
  if (r.op === "captions") {
    if (r.value === "off" || r.value === "on") return { op: "captions", enabled: r.value === "on" };
    if (r.value === "large" || r.value === "medium") return { op: "captions", size: r.value };
    const position = one(r.value, ["top", "middle", "bottom"] as const);
    return position ? { op: "captions", position } : undefined;
  }
  if (r.op === "transition") { const type = one(r.value, ["cut", "fade", "crossfade"] as const); return type ? { op: "transition", type, clips } : undefined; }
  if (r.op === "zoom") { const value = one(r.value, ["none", "punch", "slow"] as const); return value ? { op: "zoom", value, clips } : undefined; }
  if (r.op === "color") { const preset = one(r.value, ["none", "natural", "warm", "cool", "punchy"] as const); return preset ? { op: "color", preset } : undefined; }
  if (r.op === "framing") { const value = one(r.value, ["fit", "crop"] as const); return value ? { op: "framing", value, clips } : undefined; }
  return undefined;
}

export async function interpret(text: string, plan: PlanBody, llm?: LlmProvider): Promise<{ ops: Op[]; unread: string[]; model?: string }> {
  const duration = planDuration(plan.clips);
  const read = parseFeedback(text, duration);
  if (!read.unread.length || aiChoice() !== "ollama") return read;
  try {
    const request = {
      feedback: read.unread.join(". ").slice(0, 400), seconds: Math.round(duration),
      clips: plan.clips.slice(0, 30).map(c => ({ id: c.id, seconds: Math.round((c.end - c.start) * 10) / 10, speech: c.captions.map(q => q.text).join(" ").slice(0, 60) })),
    };
    const result = await runTask("editpatch", `Interpret this feedback.\n${block(request)}`, { provider: llm });
    const ops = result.value.ops.map(fromModel).filter(o => !!o);
    return ops.length ? { ops: [...read.ops, ...ops], unread: [], model: result.model } : read;
  } catch (e: any) {
    if (read.ops.length) return read;
    throw new AppError(`The request was not understood, and the local model failed: ${String(e?.message).slice(0, 150)}`, 502);
  }
}
