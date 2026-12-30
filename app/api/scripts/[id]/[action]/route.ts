import { guarded } from "@/lib/http";
import { transition } from "@/lib/scripts";
import { enqueueRender } from "@/lib/render/queue";
import { AppError } from "@/lib/store";
type Ctx = { params: Promise<{ id: string; action: string }> };
export async function POST(req: Request, { params }: Ctx) {
  const { id, action } = await params;
  const decision = action === "approve" || action === "reject";
  return guarded(req, decision ? "approver" : "editor", async who => {
    if (action === "render") {
      const body = await req.json().catch(() => ({}));
      return enqueueRender(id, body.quality === "preview" ? "preview" : "final");
    }
    if (action !== "submit" && !decision) throw new AppError("Unknown action", 404);
    const body = await req.json();
    return transition(id, action as "submit" | "approve" | "reject", body.version, who.email, body.note);
  });
}
