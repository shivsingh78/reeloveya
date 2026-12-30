import { guarded } from "@/lib/http";
import { addCompanyAsset, importPexels } from "@/lib/assets";
import { AppError } from "@/lib/store";
export const POST = (req: Request) => guarded(req, "editor", async () => {
  if ((req.headers.get("content-type") ?? "").startsWith("application/json")) return importPexels((await req.json()).candidateId);
  const form = await req.formData().catch(() => { throw new AppError("Expected a file upload"); });
  if (form.get("rights") !== "yes") throw new AppError("Confirm the company may use this file");
  return addCompanyAsset(form.get("file"));
});
