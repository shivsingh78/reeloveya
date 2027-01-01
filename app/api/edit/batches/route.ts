import { guarded } from "@/lib/http";
import { createBatch, listBatches } from "@/lib/edit/batch";
import { editingProblem } from "@/lib/ai/registry";
import { aiChoice } from "@/lib/env";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => guarded(req, "editor", async who => {
  const ai = aiChoice(), cloud = ai === "openai" || ai === "anthropic" ? { provider: ai, problem: editingProblem({ cloud: { provider: ai } }) } : null;
  return { batches: await listBatches(who), ai, cloud };
});
export const POST = (req: Request) => guarded(req, "editor", async who => createBatch(who, await req.json()));
