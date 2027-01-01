import { guarded } from "@/lib/http";
import { changeClient, clientDetail, removeClient } from "@/lib/edit/memory";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => clientDetail(who, (await params).id));
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => changeClient(who, (await params).id, await req.json()));
export const DELETE = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => removeClient(who, (await params).id));
