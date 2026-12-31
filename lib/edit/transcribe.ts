import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { ffmpegPath, run } from "../render/probe.ts";
import { INPUT_GUARD } from "./media.ts";
import type { Transcript } from "./types.ts";

/** Empty when transcription can be attempted, otherwise why not. */
export function transcriptionProblem(): string {
  const { transcribePython: python } = config().edit;
  if (!python) return "Transcription is not configured (TRANSCRIBE_PYTHON is empty)";
  if (!existsSync(python)) return "TRANSCRIBE_PYTHON does not point to a file";
  return "";
}

/** Raised when decoding changes, so a transcript discarded by the earlier method is tried again. */
export const TRANSCRIBER = 2;

/** A model that does not speak the language returns little or invented text. Too little coverage of the
 *  audible speech means the words cannot be trusted for captions or for cutting. */
export function reliability(t: Transcript, silences: [number, number][], duration: number): Transcript {
  if (t.status !== "done") return t;
  const audible = duration - silences.reduce((n, [s, e]) => n + (e - s), 0);
  const covered = t.segments.reduce((n, s) => n + (s.words.length ? s.words.reduce((m, w) => m + Math.min(1, w.end - w.start), 0) : s.end - s.start), 0);
  const spoken = t.segments.reduce((n, s) => n + s.end - s.start, 0);
  if (audible < 8 || Math.max(covered, spoken) >= audible * 0.45) return t;
  return {
    status: "unreliable", model: t.model, version: t.version, segments: [],
    detail: `The words were discarded: model ${t.model} matched only ${Math.round((Math.max(covered, spoken) / audible) * 100)}% of the audible sound. The speech may be in a language it does not know; set TRANSCRIBE_MODEL to a multilingual model that is already downloaded.`,
  };
}

export async function transcribe(file: string, work: string, language = ""): Promise<Transcript> {
  const problem = transcriptionProblem();
  if (problem) return { status: "unavailable", detail: problem, segments: [] };
  const c = config().edit, wav = path.join(work, "speech.wav");
  try {
    await run(ffmpegPath(), ["-v", "error", "-y", ...INPUT_GUARD, "-i", path.resolve(file), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], { timeout: 600_000 });
    const { stdout, stderr } = await run(c.transcribePython, [path.join(process.cwd(), "scripts/transcribe.py"), wav, c.transcribeModel, String(c.threads), language], {
      timeout: c.transcribeTimeoutSec * 1000, maxBuffer: 20 * 1024 * 1024,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, HF_HOME: process.env.HF_HOME, HF_HUB_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", PYTHONDONTWRITEBYTECODE: "1" } as unknown as NodeJS.ProcessEnv,
    });
    const segments = (JSON.parse(stdout) as Transcript["segments"]).filter(s => s.text && s.end > s.start);
    const unheard = Number(/unheard=(\d+)/.exec(String(stderr ?? ""))?.[1] ?? 0);
    const missed = unheard ? `; ${unheard} stretch(es) of up to 10 s could not be transcribed and have no captions` : "";
    return { status: "done", model: c.transcribeModel, version: TRANSCRIBER, language, detail: (segments.length ? `${segments.length} speech segments` : "No speech found") + missed, segments };
  } catch (e: any) {
    const last = String(e?.stderr || e?.message || e).trim().split("\n").pop()!.slice(0, 200);
    return { status: "failed", version: TRANSCRIBER, language, detail: `Transcription failed: ${last}`, segments: [] };
  } finally { rmSync(wav, { force: true }); }
}
