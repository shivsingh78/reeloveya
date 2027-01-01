import { authorize, failure } from "@/lib/http";
import { clipFrame } from "@/lib/edit/frame";
import { serveFile } from "@/lib/edit/serve";
type Ctx = { params: Promise<{ id: string }> };
/** The picture under the captions and graphics, at one moment of one clip. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req), q = new URL(req.url).searchParams;
    return serveFile(req, await clipFrame(who, (await params).id, Number(q.get("v")), q.get("clip") ?? "", Number(q.get("t"))), "image/jpeg");
  } catch (e) { return failure(e); }
}
