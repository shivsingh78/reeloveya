import { readFileSync } from "node:fs";
import path from "node:path";
import { authorize, failure } from "@/lib/http";
import { assetPath } from "@/lib/assets";
import { AppError, repo } from "@/lib/store";
type Ctx = { params: Promise<{ id: string }> };
const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".wav": "audio/wav" };
export async function GET(req: Request, { params }: Ctx) {
  try {
    await authorize(req);
    const { id } = await params;
    const asset = (await repo.read()).assets.find(a => a.id === id);
    if (!asset) throw new AppError("Asset not found", 404);
    return new Response(new Uint8Array(readFileSync(assetPath(asset.file))), { headers: { "Content-Type": TYPES[path.extname(asset.file)] ?? "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" } });
  } catch (e) { return failure(e); }
}
