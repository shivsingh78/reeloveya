import { authorize, failure, json } from "@/lib/http";
import { rateLimit } from "@/lib/auth";
import { config } from "@/lib/env";
import { nudge } from "@/lib/edit/batch";
import { addMedia } from "@/lib/edit/service";
import { AppError } from "@/lib/store";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** The body is the file itself. The custom header cannot be sent cross-site without a preflight. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const origin = req.headers.get("origin");
    if ((origin && new URL(origin).host !== req.headers.get("host")) || req.headers.get("x-reeloveya-upload") !== "1")
      throw new AppError("Cross-origin request blocked", 403);
    const who = await authorize(req, "editor", config().edit.maxFileBytes);
    rateLimit(`upload:${who.id}`, 30);
    const q = new URL(req.url).searchParams;
    const media = await addMedia(who, (await params).id, { name: q.get("name") ?? "", role: q.get("role") ?? "raw", rights: q.get("rights") === "yes" }, req.body);
    if (media.role === "raw") void nudge(); // a batch may be waiting for this file
    return json(media);
  } catch (e) { return failure(e); }
}
