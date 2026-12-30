import { guarded } from "@/lib/http";
import { addInsight } from "@/lib/insights";
export const POST = (req: Request) => guarded(req, "editor", async () => addInsight(await req.json()));
