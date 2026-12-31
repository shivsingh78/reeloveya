import { guarded } from "@/lib/http";
import { startJob } from "@/lib/edit/jobs";
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => startJob(who, (await params).id, "analyze"));
