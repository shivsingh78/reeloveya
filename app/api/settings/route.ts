import { guarded } from "@/lib/http";
import { AppError, repo } from "@/lib/store";
export const PUT = (req: Request) => guarded(req, "approver", async () => {
  const b = await req.json();
  const brandName = String(b.brandName ?? "").trim().slice(0, 30), handleName = String(b.handle ?? "").trim().slice(0, 30);
  if (!brandName || !handleName) throw new AppError("Brand name and handle are required");
  if (!/^#[0-9a-f]{6}$/i.test(b.accent)) throw new AppError("Accent must be a hex colour");
  if (!["noto", "poppins"].includes(b.font)) throw new AppError("Unknown font");
  if (!["reveal", "static", "off"].includes(b.captions)) throw new AppError("Unknown caption style");
  return repo.update(db => {
    if (b.logoAssetId && !db.assets.some(a => a.id === b.logoAssetId && a.kind === "image")) throw new AppError("The logo must be an uploaded image");
    return (db.settings = { brandName, handle: handleName, accent: b.accent, font: b.font, captions: b.captions, logoAssetId: b.logoAssetId || undefined, brief: String(b.brief ?? "").trim().slice(0, 600) });
  });
});
