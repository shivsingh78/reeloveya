import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { dataDir, repo } from "@/lib/store";
import { authorize, failure } from "@/lib/http";
type Ctx = { params: Promise<{ id: string }> };
export async function GET(req: Request, { params }: Ctx) {
  try { await authorize(req); } catch (e) { return failure(e); }
  const { id } = await params;
  const r = (await repo.read()).renders.find(x => x.id === id);
  const file = r?.file && path.join(dataDir(), "renders", r.file);
  if (!file || !existsSync(file)) return new Response("Video not found", { status: 404 });
  if (new URL(req.url).searchParams.has("poster")) {
    const poster = file.replace(/mp4$/, "jpg");
    if (!existsSync(poster)) return new Response("Poster not found", { status: 404 });
    return new Response(Readable.toWeb(createReadStream(poster)) as ReadableStream, { headers: { "Content-Type": "image/jpeg" } });
  }
  const size = statSync(file).size;
  const headers: Record<string, string> = { "Cache-Control": "private, no-store", "Content-Type": "video/mp4", "Accept-Ranges": "bytes" };
  if (new URL(req.url).searchParams.has("download")) headers["Content-Disposition"] = `attachment; filename="reeloveya-${id}.mp4"`;
  let start = 0, end = size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); }
    else start = Math.max(0, size - Number(m[2]));
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    status = 206; headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = String(end - start + 1);
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, { status, headers });
}
