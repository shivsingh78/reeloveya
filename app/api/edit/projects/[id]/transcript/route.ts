import { guarded } from "@/lib/http";
import { changeTranscript } from "@/lib/edit/transcript-service";
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => changeTranscript(who, (await params).id, await req.json()));
