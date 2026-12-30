/**
 * Tool contracts for a future MCP server. No server is exposed yet.
 * There is deliberately no approve tool: an MCP client can request work, never authorise it.
 */
import { z } from "zod";
import { createScript, editScript, assertRenderable, DURATIONS } from "../scripts.ts";
import { analyzeInsight } from "../insights.ts";
import { enqueueRender } from "../render/queue.ts";
import { config } from "../env.ts";
import { rateLimit, type Principal } from "../auth.ts";
import { AppError, newId, now, repo } from "../store.ts";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const language = z.enum(["english", "hindi", "hinglish"]);
interface Tool<S extends z.ZodType = z.ZodType> { description: string; input: S; writes: boolean; run(args: z.infer<S>, who: Principal): Promise<unknown> }
const tool = <S extends z.ZodType>(t: Tool<S>) => t;
const find = async <K extends "scripts" | "renders">(kind: K, key: string) => {
  const found = ((await repo.read())[kind] as { id: string }[]).find(x => x.id === key);
  if (!found) throw new AppError("Not found", 404);
  return found as any;
};

export const TOOLS = {
  analyze_content: tool({ description: "AI analysis of a saved post", writes: true, input: z.strictObject({ post_id: id }), run: a => analyzeInsight(a.post_id) }),
  discover_trends: tool({
    description: "Saved posts ranked by trend score", writes: false, input: z.strictObject({ limit: z.number().int().min(1).max(50).default(10) }),
    run: async a => (await repo.read()).insights.filter(i => i.score !== null).sort((x, y) => y.score! - x.score!).slice(0, a.limit).map(i => ({ id: i.id, topic: i.topic, score: i.score, source: i.origin, synthetic: i.origin === "demo" || !!i.imported?.synthetic })),
  }),
  generate_script: tool({
    description: "Create a DRAFT script", writes: true,
    input: z.strictObject({ topic: z.string().min(1).max(100), language, duration: z.number().refine(n => DURATIONS.includes(n)), post_id: id.optional() }),
    run: a => createScript({ topic: a.topic, language: a.language, duration: a.duration, insightId: a.post_id }),
  }),
  get_approval_status: tool({ description: "Script status and version", writes: false, input: z.strictObject({ script_id: id }), run: async a => { const s = await find("scripts", a.script_id); return { status: s.status, version: s.version, approvedAt: s.approval?.at ?? null }; } }),
  generate_video: tool({
    description: "Render an already approved script", writes: true, input: z.strictObject({ script_id: id, quality: z.enum(["preview", "final"]).default("preview") }),
    run: async a => { assertRenderable(await find("scripts", a.script_id)); const r = await enqueueRender(a.script_id, a.quality); return { job_id: r.id, status: r.status }; },
  }),
  edit_scene: tool({
    description: "Change one scene; the script returns to DRAFT", writes: true,
    input: z.strictObject({ script_id: id, scene: z.number().int().min(0).max(9), narration: z.string().min(1).max(160).optional(), on_screen_text: z.string().min(1).max(60).optional() }),
    run: async a => {
      const s = await find("scripts", a.script_id);
      if (!s.content.scenes[a.scene]) throw new AppError("Scene not found", 404);
      const scenes = s.content.scenes.map((x: any, i: number) => (i === a.scene ? { ...x, narration: a.narration ?? x.narration, onScreenText: a.on_screen_text ?? x.onScreenText } : x));
      const next = await editScript(a.script_id, { ...s.content, scenes });
      return { status: next.status, version: next.version };
    },
  }),
  get_job_status: tool({ description: "Render job status", writes: false, input: z.strictObject({ job_id: id }), run: async a => { const r = await find("renders", a.job_id); return { status: r.status, error: r.error ?? null, duration: r.duration ?? null }; } }),
  get_video_preview: tool({
    description: "Link to a finished video. Opening it requires a signed-in session", writes: false, input: z.strictObject({ job_id: id }),
    run: async a => { const r = await find("renders", a.job_id); if (r.status !== "completed") throw new AppError("The video is not ready", 409); return { url: `${config().appUrl}/api/renders/${r.id}/file` }; },
  }),
} satisfies Record<string, Tool<any>>;

export const toolSchemas = () => Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: z.toJSONSchema(t.input, { io: "input" }) }));

/** The only entry point a transport may use. `who` must come from an authenticated session. */
export async function callTool(name: string, args: unknown, who: Principal | null) {
  if (!config().mcpEnabled) throw new AppError("MCP is disabled", 403);
  if (!who) throw new AppError("Authentication required", 401);
  if (!Object.hasOwn(TOOLS, name)) throw new AppError("Unknown tool", 404);
  const t = TOOLS[name as keyof typeof TOOLS] as Tool<any>;
  rateLimit(`mcp:${who.id}:${t.writes ? "write" : "read"}`, t.writes ? 10 : 60);
  const parsed = t.input.safeParse(args);
  if (!parsed.success) throw new AppError(`Invalid arguments: ${parsed.error.issues[0].message}`);
  if (t.writes) await repo.update(db => { db.audit.push({ id: newId(), at: now(), actor: `mcp:${who.email}`, action: name, scriptId: (parsed.data as any).script_id ?? "", version: 0, hash: "" }); });
  return t.run(parsed.data, who);
}
