import { readdirSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { ffmpegPath, run } from "../render/probe.ts";
import { INPUT_GUARD } from "./media.ts";
import type { MediaAnalysis } from "./types.ts";

/** Optional OpenCV face track, sampled every two seconds, used to keep a face in frame when cropping. */
export async function findSubject(file: string, duration: number, work: string): Promise<Pick<MediaAnalysis, "subject" | "subjectNote" | "faces">> {
  const { transcribePython: python, threads } = config().edit;
  if (!python) return { subjectNote: "Subject-aware framing is not configured." };
  const every = Math.max(2, duration / 150);
  try {
    await run(ffmpegPath(), ["-v", "error", "-y", "-threads", String(threads), ...INPUT_GUARD, "-i", path.resolve(file), "-an", "-vf", `fps=1/${every},scale=640:-2`, "-q:v", "4", path.join(work, "face-%04d.jpg")], { timeout: 600_000 });
    const names = readdirSync(work).filter(f => /^face-\d+\.jpg$/.test(f)).sort();
    if (!names.length) return { subjectNote: "No frames to look at." };
    const { stdout } = await run(python, [path.join(process.cwd(), "scripts/subject.py"), ...names.map(n => path.join(work, n))], { timeout: 180_000 });
    const r = JSON.parse(stdout);
    if (r.error) return { subjectNote: String(r.error).slice(0, 100) };
    const ok = (f: unknown): f is [number, number, number] => Array.isArray(f) && f.length === 3 && f.every(n => typeof n === "number" && n >= 0 && n <= 1);
    const faces = (r.faces as unknown[]).map((f, i) => ({ f, t: Math.round(Math.min(duration, (i + 0.5) * every) * 100) / 100 })).filter((x): x is { f: [number, number, number]; t: number } => ok(x.f));
    // Believed only when most frames agree that there is a face.
    if (faces.length * 2 < names.length) return { subjectNote: "No face was found consistently." };
    const mid = (i: number) => faces.map(x => x.f[i]).sort((a, b) => a - b)[Math.floor(faces.length / 2)];
    return { subject: { cx: mid(0), cy: mid(1), size: mid(2) }, faces: faces.map(x => ({ t: x.t, cx: x.f[0] })) };
  } catch (e: any) {
    console.error("face detection failed:", String(e?.stderr || e?.message || e).trim().split("\n").pop()!.slice(0, 200));
    return { subjectNote: "Face detection failed." };
  }
}
