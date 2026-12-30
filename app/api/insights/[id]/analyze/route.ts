import { guarded } from "@/lib/http";
import { analyzeInsight } from "@/lib/insights";
import { rateLimit } from "@/lib/auth";
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  rateLimit(`generate:${who.id}`, 15);
  return analyzeInsight((await params).id);
});
