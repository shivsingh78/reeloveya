import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppError, dataDir, newId } from "./store.ts";
import { ffprobePath, run } from "./render/probe.ts";

const MAX = 50 * 1024 * 1024;
export async function saveUpload(file: unknown, exts: string[], need: "audio" | "video") {
  if (!(file instanceof File) || !file.size) throw new AppError("Choose a file to upload");
  if (file.size > MAX) throw new AppError("File must be 50 MB or smaller");
  const ext = path.extname(file.name).toLowerCase();
  if (!exts.includes(ext)) throw new AppError(`Allowed file types: ${exts.join(", ")}`);
  const stored = `${newId()}${ext}`;
  const full = path.join(dataDir(), "uploads", stored);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, Buffer.from(await file.arrayBuffer()));
  try {
    const { stdout } = await run(ffprobePath(), ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", full]);
    const d = JSON.parse(stdout);
    const s = d.streams?.find((x: any) => x.codec_type === need);
    if (!s) throw new Error("wrong type");
    const secs = Number(d.format?.duration || 0).toFixed(1);
    return { file: stored, name: file.name.slice(0, 80), info: need === "video" ? `${s.width}×${s.height}, ${secs}s` : `${secs}s` };
  } catch {
    rmSync(full, { force: true });
    throw new AppError(`That file is not a readable ${need} file`);
  }
}
