import { guarded } from "@/lib/http";
import { addReference, removeReference } from "@/lib/edit/service";
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => addReference(who, (await params).id, await req.json()));
export const DELETE = (req: Request, { params }: Ctx) => guarded(req, "editor", async who =>
  removeReference(who, (await params).id, new URL(req.url).searchParams.get("ref") ?? ""));
