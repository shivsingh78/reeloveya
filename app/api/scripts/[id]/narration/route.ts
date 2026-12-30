import { guarded } from "@/lib/http";
import { setNarration } from "@/lib/scripts";
import { saveUpload } from "@/lib/uploads";
import { AppError, repo } from "@/lib/store";
type Ctx = { params: Promise<{ id: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async () => {
  const { id } = await params;
  if (!(await repo.read()).scripts.some(s => s.id === id)) throw new AppError("Script not found", 404);
  const form = await req.formData().catch(() => { throw new AppError("Expected a file upload"); });
  const up = await saveUpload(form.get("file"), [".mp3", ".wav", ".m4a"], "audio");
  return setNarration(id, up.file, up.name);
});
export const DELETE = (req: Request, { params }: Ctx) => guarded(req, "editor", async () => setNarration((await params).id, undefined));
