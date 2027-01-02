import { authorize, failure } from "@/lib/http";
import { glimpse, layerStill } from "@/lib/edit/frame";
import { serveFile } from "@/lib/edit/serve";
type Ctx = { params: Promise<{ id: string; mediaId: string }> };
/** Small stills, one still of a moment, or the loudness of a file, for the timeline and the library. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req), { id, mediaId } = await params, q = new URL(req.url).searchParams, kind = q.get("of") === "wave" ? "wave" : "strip";
    if (q.get("of") === "still") return serveFile(req, await layerStill(who, id, mediaId, Number(q.get("t"))), "image/jpeg");
    return serveFile(req, await glimpse(who, id, mediaId, kind), kind === "strip" ? "image/jpeg" : "application/octet-stream");
  } catch (e) { return failure(e); }
}
