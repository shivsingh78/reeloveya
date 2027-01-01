import { guarded } from "@/lib/http";
import { startJob } from "@/lib/edit/jobs";
import { AppError } from "@/lib/store";
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const { planVersion, sharp } = await req.json();
  if (!Number.isInteger(planVersion)) throw new AppError("Send the plan version to render");
  return startJob(who, (await params).id, "preview", { planVersion, sharp: sharp === true });
});
