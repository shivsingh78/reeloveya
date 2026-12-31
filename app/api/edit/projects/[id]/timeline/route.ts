import { guarded } from "@/lib/http";
import { applyTimeline } from "@/lib/edit/live-timeline";
import { operations } from "@/lib/mcp/editor-schema";
import { AppError } from "@/lib/store";
type Ctx = { params: Promise<{ id: string }> };
/** The same operations an AI app has, for the person at the editor. */
export const POST = (req: Request, { params }: Ctx) => guarded(req, "editor", async who => {
  const { base_version, operations: list } = await req.json(), parsed = operations.safeParse(list);
  if (!Number.isInteger(base_version) || !parsed.success) throw new AppError("Send base_version and valid operations");
  return applyTimeline(who, (await params).id, base_version, parsed.data, { source: "person" });
});
