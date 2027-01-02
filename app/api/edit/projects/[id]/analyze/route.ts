import { guarded } from "@/lib/http";
import { startJob } from "@/lib/edit/jobs";
import { AppError } from "@/lib/store";
import { z } from "zod";
const section = z.strictObject({ media: z.string().max(40), from: z.number().min(0), to: z.number().min(0), language: z.string().max(12).optional() });
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const body = await req.text().then(t => t ? JSON.parse(t) : {}), asked = body.section === undefined ? undefined : section.safeParse(body.section);
  if (asked && !asked.success) throw new AppError("Send the footage and the stretch to transcribe again");
  return startJob(who, (await params).id, "analyze", { section: asked?.data });
});
