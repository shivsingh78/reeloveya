import { guarded } from "@/lib/http";
import { addInsight } from "@/lib/insights";
import { saveUpload } from "@/lib/uploads";
import { AppError } from "@/lib/store";
export const POST = (req: Request) => guarded(req, "editor", async () => {
  const form = await req.formData().catch(() => { throw new AppError("Expected a file upload"); });
  if (form.get("rights") !== "yes") throw new AppError("Confirm you have the right to use this video");
  const topic = String(form.get("topic") ?? "");
  if (!topic.trim()) throw new AppError("Topic is required");
  const up = await saveUpload(form.get("file"), [".mp4", ".mov", ".webm"], "video");
  return addInsight({ topic, observation: form.get("observation") }, up);
});
