import { guarded } from "@/lib/http";
import { look, lookOffer } from "@/lib/edit/look";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; jobId: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => { const p = await params; return lookOffer(who, p.id, p.jobId); });
/** Leaving the page or pressing Stop ends the request to the model too. */
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => { const p = await params; return look(who, p.id, p.jobId, await req.json(), { signal: req.signal }); });
