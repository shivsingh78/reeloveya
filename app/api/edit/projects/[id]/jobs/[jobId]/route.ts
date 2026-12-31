import { guarded } from "@/lib/http";
import { retryJob } from "@/lib/edit/jobs";
import { owned } from "@/lib/edit/service";
import { AppError, repo } from "@/lib/store";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; jobId: string }> };
export const GET = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const { id, jobId } = await params;
  const db = await repo.read();
  owned(db, who, id);
  const job = db.editJobs.find(j => j.id === jobId && j.projectId === id);
  if (!job) throw new AppError("Job not found", 404);
  return job;
});
/** Retry a failed job. */
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const { id, jobId } = await params;
  return retryJob(who, id, jobId);
});
