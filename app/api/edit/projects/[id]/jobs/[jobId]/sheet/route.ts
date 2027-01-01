import { authorize, failure } from "@/lib/http";
import { sheetFile } from "@/lib/edit/jobs";
import { serveFile } from "@/lib/edit/serve";
import { owned } from "@/lib/edit/service";
import { repo } from "@/lib/store";
type Ctx = { params: Promise<{ id: string; jobId: string }> };
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req), { id, jobId } = await params, db = await repo.read(), n = Number(new URL(req.url).searchParams.get("n") ?? 1);
    owned(db, who, id);
    const job = db.editJobs.find(j => j.id === jobId && j.projectId === id && j.kind === "preview" && j.status === "completed");
    if (!job?.info?.sheets?.[n - 1]) return new Response("Not found", { status: 404 });
    return serveFile(req, sheetFile(job, n), "image/jpeg");
  } catch (e) { return failure(e); }
}
