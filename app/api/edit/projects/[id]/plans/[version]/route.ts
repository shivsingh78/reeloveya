import { guarded } from "@/lib/http";
import { owned } from "@/lib/edit/service";
import { AppError, repo } from "@/lib/store";
type Ctx = { params: Promise<{ id: string; version: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const { id, version } = await params;
  const db = await repo.read();
  owned(db, who, id);
  const plan = db.editPlans.find(p => p.projectId === id && p.version === Number(version));
  if (!plan) throw new AppError("Plan version not found", 404);
  return plan;
});
