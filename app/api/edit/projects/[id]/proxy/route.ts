import { authorize, failure, json } from "@/lib/http";
import { playable } from "@/lib/edit/frame";
import { serveFile } from "@/lib/edit/serve";
type Ctx = { params: Promise<{ id: string }> };
/** Footage in a form the editor can play at once. 202 while it is being prepared. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req), q = new URL(req.url).searchParams;
    const file = await playable(who, (await params).id, q.get("media") ?? "");
    if (!file) return json({ preparing: true }, 202);
    return q.has("check") ? json({ ready: true }) : serveFile(req, file, "video/mp4");
  } catch (e) { return failure(e); }
}
