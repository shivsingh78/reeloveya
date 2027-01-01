import { authorize, failure } from "@/lib/http";
import { glimpse } from "@/lib/edit/frame";
import { serveFile } from "@/lib/edit/serve";
type Ctx = { params: Promise<{ id: string; mediaId: string }> };
/** Small stills or the loudness of a file, for the timeline and the library. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req), { id, mediaId } = await params, kind = new URL(req.url).searchParams.get("of") === "wave" ? "wave" : "strip";
    return serveFile(req, await glimpse(who, id, mediaId, kind), kind === "strip" ? "image/jpeg" : "application/octet-stream");
  } catch (e) { return failure(e); }
}
