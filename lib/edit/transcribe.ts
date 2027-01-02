import { pythonEnv } from "../programs.ts";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { ffmpegPath, run } from "../render/probe.ts";
import { INPUT_GUARD } from "./media.ts";
import { whisperCode } from "./languages.ts";
import { spellEnglish, spellNames } from "./sound.ts";
import type { Transcript } from "./types.ts";

/** Empty when transcription can be attempted, otherwise why not. An English-only model does not fail on Hindi: it
 *  invents English, so that pairing is refused before any work is done. */
export function transcriptionProblem(language = ""): string {
  const { transcribePython: python, transcribeModel: model } = config().edit;
  if (!python) return "Transcription is not configured (TRANSCRIBE_PYTHON is empty)";
  if (!existsSync(python)) return "TRANSCRIBE_PYTHON does not point to a file";
  if (!model) return "No speech model has been chosen. Choose one under Setup";
  if (path.isAbsolute(model) && !existsSync(path.join(model, "model.bin"))) return "The speech model is no longer in its folder. Choose one under Setup";
  if (language && whisperCode(language) !== "en" && model.endsWith(".en")) return `${ENGLISH_ONLY}: ${path.basename(model)} cannot hear Hindi or Hinglish. Set TRANSCRIBE_MODEL to a multilingual model, such as large-v3-turbo, or set the spoken language to English`;
  return "";
}

export const ENGLISH_ONLY = "The speech model only knows English";

/** Raised when decoding changes, so a transcript made by the earlier method is made again. */
export const TRANSCRIBER = 3;

/** Names the person typed for this project, so they can be spelled that way where they are heard. They are not given to
 *  the speech model: as a hint, English names made it translate Hindi into English (35% of words wrong instead of 15%). */
export function vocabularyFor(brief: { brand?: string; context?: string }): string[] {
  const names = (brief.context ?? "").match(/(?<=[\p{Ll}\p{N},;:] )\p{Lu}[\p{L}\p{N}]+(?: \p{Lu}[\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set([brief.brand?.trim() ?? "", ...names].filter(n => n.length > 2))].slice(0, 12);
}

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

export async function transcribe(file: string, work: string, language = "", names: string[] = []): Promise<Transcript> {
  const problem = transcriptionProblem(language), vocabulary = names.join(", ");
  if (problem) return { status: "unavailable", detail: problem, segments: [] };
  const c = config().edit, wav = path.join(work, "speech.wav");
  try {
    await run(ffmpegPath(), ["-v", "error", "-y", ...INPUT_GUARD, "-i", path.resolve(file), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], { timeout: 600_000 });
    const { stdout, stderr } = await run(c.transcribePython, [path.join(process.cwd(), "scripts/transcribe.py"), wav, c.transcribeModel, String(c.threads), whisperCode(language)], {
      timeout: c.transcribeTimeoutSec * 1000, maxBuffer: 20 * 1024 * 1024,
      env: pythonEnv(),
    });
    const fixes: NonNullable<Transcript["fixes"]> = [];
    const segments = (JSON.parse(stdout) as Transcript["segments"]).filter(s => s.text && s.end > s.start).map(s => {
      const named = spellNames(s.words, names), spelled = spellEnglish(named.words);
      if (!named.fixes.length && !spelled.fixes.length) return s;
      fixes.push(...named.fixes, ...spelled.fixes);
      return { ...s, words: spelled.words, text: spelled.words.map(w => w.word).join(" ") };
    });
    const unheard = Number(/unheard=(\d+)/.exec(String(stderr ?? ""))?.[1] ?? 0);
    const missed = unheard ? `; ${unheard} stretch(es) of up to 10 s could not be transcribed and have no captions` : "";
    return { status: "done", model: c.transcribeModel, version: TRANSCRIBER, language, vocabulary, ...(fixes.length ? { fixes } : {}), detail: (segments.length ? `${segments.length} speech segments` : "No speech found") + missed, segments };
  } catch (e: any) {
    const last = String(e?.stderr || e?.message || e).trim().split("\n").pop()!.slice(0, 200);
    return { status: "failed", version: TRANSCRIBER, language, vocabulary, detail: `Transcription failed: ${last}`, segments: [] };
  } finally { rmSync(wav, { force: true }); }
}
