import { guarded } from "@/lib/http";
import { regenerateScene } from "@/lib/scripts";
import { rateLimit } from "@/lib/auth";
type Ctx = { params: Promise<{ id: string; scene: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  rateLimit(`generate:${who.id}`, 15);
  const { id, scene } = await params;
  return regenerateScene(id, Number(scene), (await req.json()).instruction);
});
