import { guarded } from "@/lib/http";
import { reconcileEdits } from "@/lib/edit/jobs";
import { projectDetail, updateBrief } from "@/lib/edit/service";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const { id } = await params;
  await reconcileEdits();
  return projectDetail(who, id);
});
export const PATCH = (req: Request, { params }: { params: Promise<{ id: string }> }) => guarded(req, "editor", async who => updateBrief(who, (await params).id, await req.json()));
