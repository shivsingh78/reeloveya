import { guarded } from "@/lib/http";
import { actBatch, viewBatch } from "@/lib/edit/batch";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => viewBatch(who, (await params).id));
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => actBatch(who, (await params).id, await req.json()));
