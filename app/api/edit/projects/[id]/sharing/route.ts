import { guarded } from "@/lib/http";
import { setSharing } from "@/lib/mcp/editor-tools";
type Ctx = { params: Promise<{ id: string }> };
/** Consent is given here, by a signed-in person. The MCP token does not open this route. */
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => setSharing(who, (await params).id, await req.json()));
