import { guarded } from "@/lib/http";
import { resetVoiceSegment } from "@/lib/scripts";
type Ctx = { params: Promise<{ id: string; segment: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async () => {
  const { id, segment } = await params;
  return resetVoiceSegment(id, Number(segment));
});
