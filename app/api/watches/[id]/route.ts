import { guarded } from "@/lib/http";
import { removeWatch } from "@/lib/apify/watch";
type Ctx = { params: Promise<{ id: string }> };
export const DELETE = (req: Request, { params }: Ctx) => guarded(req, "approver", async () => removeWatch((await params).id));
