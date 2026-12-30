import { guarded } from "@/lib/http";
import { editScript } from "@/lib/scripts";
import { AppError } from "@/lib/store";
type Ctx = { params: Promise<{ id: string }> };
export const PUT = (req: Request, { params }: Ctx) => guarded(req, "editor", async () => {
  const { version, ...content } = await req.json();
  if (!Number.isInteger(version)) throw new AppError("Send the script version you edited");
  return editScript((await params).id, content, version);
});
