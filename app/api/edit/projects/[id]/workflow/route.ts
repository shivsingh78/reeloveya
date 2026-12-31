import { guarded } from "@/lib/http";
import { act, view } from "@/lib/edit/workflow";
type Ctx = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => view(who, (await params).id));
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => act(who, (await params).id, await req.json()));
