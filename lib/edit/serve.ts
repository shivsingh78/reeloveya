import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";

/** A private file with byte ranges, so the browser can seek. */
export function serveFile(req: Request, file: string, type: string): Response {
  if (!existsSync(file)) return new Response("Not found", { status: 404 });
  const size = statSync(file).size;
  const headers: Record<string, string> = { "Cache-Control": "private, no-store", "Content-Type": type, "Accept-Ranges": "bytes" };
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
