import { pythonEnv } from "../programs.ts";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { ffmpegPath, run } from "../render/probe.ts";
import { INPUT_GUARD } from "./media.ts";
import { TRANSCRIBER, whisperCode } from "./languages.ts";
import { clock, doubts, repairWords } from "./transcript-check.ts";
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

export { TRANSCRIBER };

/** Names the person typed for this project, so they can be spelled that way where they are heard. They are not given to
 *  the speech model: as a hint, English names made it translate Hindi into English (35% of words wrong instead of 15%). */
export function vocabularyFor(brief: { brand?: string; context?: string }): string[] {
  const names = (brief.context ?? "").match(/(?<=[\p{Ll}\p{N},;:] )\p{Lu}[\p{L}\p{N}]+(?: \p{Lu}[\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set([brief.brand?.trim() ?? "", ...names].filter(n => n.length > 2))].slice(0, 12);
}

/** A model that does not speak the language returns little or invented text. Too little coverage of the
 *  audible speech means the words cannot be trusted for captions or for cutting. */
export function reliability(made: Transcript, silences: [number, number][], duration: number): Transcript {
  if (made.status !== "done") return made;
  const checked = repairWords(made.segments, duration), warnings = [...(made.warnings ?? []), ...checked.warnings];
  warnings.push(...doubts({ ...made, segments: checked.segments, warnings }, silences, duration));
  warnings.sort((a, b) => a.start - b.start);
  const missing = warnings.filter(w => w.kind === "missing" || w.kind === "no-words");
  const t: Transcript = { ...made, segments: checked.segments, ...(warnings.length ? { warnings } : {}),
    detail: made.detail + (missing.length ? `. Not complete: check ${missing.map(w => `${clock(w.start)} to ${clock(w.end)}`).join(", ")}` : "") };
  const audible = duration - silences.reduce((n, [s, e]) => n + (e - s), 0);
  const covered = t.segments.reduce((n, s) => n + (s.words.length ? s.words.reduce((m, w) => m + Math.min(1, w.end - w.start), 0) : s.end - s.start), 0);
  const spoken = t.segments.reduce((n, s) => n + s.end - s.start, 0);
  if (audible < 8 || Math.max(covered, spoken) >= audible * 0.45) return t;
  return {
    status: "unreliable", model: t.model, version: t.version, segments: [],
    detail: `The words were discarded: model ${t.model} matched only ${Math.round((Math.max(covered, spoken) / audible) * 100)}% of the audible sound. The speech may be in a language it does not know; set TRANSCRIBE_MODEL to a multilingual model that is already downloaded.`,
  };
}

export async function transcribe(file: string, work: string, language = "", names: string[] = [], section?: [number, number]): Promise<Transcript> {
  const problem = transcriptionProblem(language), vocabulary = names.join(", ");
  if (problem) return { status: "unavailable", detail: problem, segments: [] };
  const c = config().edit, wav = path.join(work, "speech.wav");
  try {
    await run(ffmpegPath(), ["-v", "error", "-y", ...INPUT_GUARD, ...(section ? ["-ss", String(section[0]), "-t", String(section[1] - section[0])] : []), "-i", path.resolve(file), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], { timeout: 600_000 });
    const { stdout } = await run(c.transcribePython, [path.join(process.cwd(), "scripts/transcribe.py"), wav, c.transcribeModel, String(c.threads), whisperCode(language)], {
      timeout: c.transcribeTimeoutSec * 1000, maxBuffer: 20 * 1024 * 1024,
      env: pythonEnv(),
    });
    const fixes: NonNullable<Transcript["fixes"]> = [];
    const said = JSON.parse(stdout), result: { language?: string; segments: Transcript["segments"]; gaps?: { start: number; end: number }[]; retried?: { start: number; end: number; how: string; language: string }[] } = Array.isArray(said) ? { segments: said } : said;
    const warnings: NonNullable<Transcript["warnings"]> = [
      ...(result.gaps ?? []).map(g => ({ kind: "missing" as const, ...g, note: "This passage could not be transcribed, even when tried again. It has no captions" })),
      ...(result.retried ?? []).filter(r => r.language !== result.language).map(r => ({ kind: "language" as const, start: r.start, end: r.end, note: `Only readable as another language (${r.language})` })),
    ];
    // Times of a section count from its start; everything stored counts from the start of the recording.
    const from = section?.[0] ?? 0, later = <T extends { start: number; end: number }>(x: T): T => ({ ...x, start: x.start + from, end: x.end + from });
    warnings.forEach((w, i) => warnings[i] = later(w));
    const segments = result.segments.map(s => ({ ...later(s), words: s.words.map(later) })).filter(s => s.text && s.end > s.start).map(s => {
      const named = spellNames(s.words, names), spelled = spellEnglish(named.words);
      if (!named.fixes.length && !spelled.fixes.length) return s;
      fixes.push(...named.fixes, ...spelled.fixes);
      return { ...s, words: spelled.words, text: spelled.words.map(w => w.word).join(" ") };
    });
    return { status: "done", model: c.transcribeModel, version: TRANSCRIBER, language, vocabulary, ...(result.language ? { heard: result.language } : {}), ...(warnings.length ? { warnings } : {}), ...(fixes.length ? { fixes } : {}), detail: segments.length ? `${segments.length} speech segments` : "No speech found", segments };
  } catch (e: any) {
    const last = String(e?.stderr || e?.message || e).trim().split("\n").pop()!.slice(0, 200);
    return { status: "failed", version: TRANSCRIBER, language, vocabulary, detail: `Transcription failed: ${last}`, segments: [] };
  } finally { rmSync(wav, { force: true }); }
}
