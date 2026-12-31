import path from "node:path";
import { authorize, failure } from "@/lib/http";
import { projectDir } from "@/lib/edit/render";
import { serveFile } from "@/lib/edit/serve";
import { owned } from "@/lib/edit/service";
import { repo } from "@/lib/store";
type Ctx = { params: Promise<{ id: string; jobId: string }> };
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req);
    const { id, jobId } = await params;
    const db = await repo.read();
    owned(db, who, id);
    const job = db.editJobs.find(j => j.id === jobId && j.projectId === id && (j.kind === "preview" || j.kind === "export") && j.status === "completed");
    if (!job?.file) return new Response("Preview not found", { status: 404 });
    const res = serveFile(req, path.join(projectDir(id), `${job.kind}s`, path.basename(job.file)), "video/mp4");
    if (new URL(req.url).searchParams.has("download")) res.headers.set("Content-Disposition", `attachment; filename="reeloveya-${job.kind}-v${job.planVersion}.mp4"`);
    return res;
  } catch (e) { return failure(e); }
}
