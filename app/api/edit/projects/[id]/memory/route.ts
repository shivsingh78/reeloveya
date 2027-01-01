import { guarded } from "@/lib/http";
import { projectMemory } from "@/lib/edit/memory";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => projectMemory(who, (await params).id));
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => projectMemory(who, (await params).id, await req.json()));
