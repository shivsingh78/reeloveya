import { authorize, failure } from "@/lib/http";
import { mediaFile } from "@/lib/edit/service";
import { serveFile } from "@/lib/edit/serve";
type Ctx = { params: Promise<{ id: string; mediaId: string }> };
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req);
    const { id, mediaId } = await params;
    const frame = new URL(req.url).searchParams.get("frame");
    const { file, type } = await mediaFile(who, id, mediaId, frame === null ? undefined : Number(frame));
    return serveFile(req, file, type);
  } catch (e) { return failure(e); }
}
