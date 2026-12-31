import { createHash } from "node:crypto";
import { AppError, log, newId, now, repo } from "./store.ts";
import { aiChoice, config } from "./env.ts";
import { demoScriptProvider } from "./providers/demo-script.ts";
import { assertAi, runTask } from "./ai/service.ts";
import { data as block } from "./ai/prompts.ts";
import { copiesSource } from "./ai/originality.ts";
import type { LlmProvider } from "./ai/provider.ts";
import { segmentKey } from "./voice/segments.ts";
import { beats } from "./timing.ts";
import type { Database, Language, Script, ScriptContent } from "./types.ts";

export const DURATIONS = [10, 15, 30, 60];
export const LANGUAGES: Language[] = ["english", "hindi", "hinglish"];
export const contentHash = (c: ScriptContent) => createHash("sha256").update(JSON.stringify(c)).digest("hex");

const text = (v: unknown, name: string, max: number) => {
  if (typeof v !== "string" || !v.trim()) throw new AppError(`${name} is required`);
  if (v.length > max) throw new AppError(`${name} must be ${max} characters or fewer`);
  return v.trim();
};
const assetRef = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function validateContent(c: any): ScriptContent {
  if (!LANGUAGES.includes(c?.language)) throw new AppError("Unknown language");
  if (!DURATIONS.includes(c.duration)) throw new AppError("Duration must be 10, 15, 30 or 60 seconds");
  if (!Array.isArray(c.scenes) || c.scenes.length < 1 || c.scenes.length > 10) throw new AppError("A script needs 1 to 10 scenes");
  return {
    hook: text(c.hook, "Hook", 120), cta: text(c.cta, "Call to action", 80),
    duration: c.duration, language: c.language, hookAssetId: assetRef(c.hookAssetId), ctaAssetId: assetRef(c.ctaAssetId),
    scenes: c.scenes.map((s: any) => ({
      narration: text(s?.narration, "Narration", 160),
      visual: text(s?.visual, "Scene description", 200),
      onScreenText: text(s?.onScreenText, "On-screen text", 60),
      stockQuery: typeof s?.stockQuery === "string" ? s.stockQuery.trim().slice(0, 80) || undefined : undefined,
      assetId: assetRef(s?.assetId),
    })),
  };
}

/** Lines written by other people, which generated scripts must not reuse. */
const sourceLines = (db: Database) => db.insights.flatMap(i => [i.observation, ...(i.imported?.caption.split("\n") ?? [])]).filter(Boolean);
const spokenAndShown = (c: { hook: string; cta: string; scenes: { narration: string; onScreenText: string }[] }) => [c.hook, c.cta, ...c.scenes.flatMap(s => [s.narration, s.onScreenText])];
const DEVANAGARI = /[\u0900-\u097F]/;
/** Small models sometimes ignore the requested language. */
function languageProblem(language: Language, lines: string[]) {
  if (language === "hindi" && lines.some(l => !DEVANAGARI.test(l))) return "Write the spoken text in Hindi using Devanagari script";
  if (language === "hinglish" && lines.some(l => DEVANAGARI.test(l))) return "Write Hinglish in Latin letters, not Devanagari";
  return "";
}
const SCENES: Record<number, number> = { 10: 2, 15: 3, 30: 5, 60: 8 };

export interface CreateInput { topic?: unknown; language?: any; duration?: any; insightId?: string; provider?: "ai" | "template"; strength?: "standard" | "strong" }
export async function createScript(input: CreateInput, llm?: LlmProvider) {
  const topic = text(input.topic, "Topic", 100);
  if (!LANGUAGES.includes(input.language)) throw new AppError("Unknown language");
  if (!DURATIONS.includes(input.duration)) throw new AppError("Duration must be 10, 15, 30 or 60 seconds");
  const language: Language = input.language, duration: number = input.duration;
  const useAi = (input.provider ?? (aiChoice() === "template" ? "template" : "ai")) === "ai";
  const started = Date.now();
  let content: ScriptContent, providerName = demoScriptProvider.name;
  let generation: Script["generation"];
  if (useAi) {
    assertAi(); // never fall back to the template silently
    const db = await repo.read();
    const insight = db.insights.find(i => i.id === input.insightId);
    // Only derived patterns are sent, never the source caption.
    const request = { topic, language, seconds: duration, scenes: SCENES[duration], brand: db.settings.brandName, brandBrief: db.settings.brief, pattern: insight?.analysis && { hookType: insight.analysis.hookType, structure: insight.analysis.pattern, audience: insight.analysis.audience } };
    const result = await runTask("script", `Write one script. Language: ${language} (hindi = Devanagari; hinglish = Hindi in Latin letters). Narration must be speakable within the time limit.\n${block(request)}`, {
      strong: input.strength === "strong", provider: llm,
      check: v => copiesSource(spokenAndShown(v), sourceLines(db)) ? "The script reuses wording from a source post" : languageProblem(language, [v.hook, ...v.scenes.map((s: { narration: string }) => s.narration)]),
    });
    content = validateContent({ ...result.value, duration, language });
    providerName = `${result.source === "ollama" ? "Ollama" : "AI"} model ${result.model}, prompt ${result.promptVersion}`;
    generation = { source: result.source, model: result.model, ms: result.ms, usd: result.usd };
  } else {
    content = await demoScriptProvider.generate({ topic, language, duration });
    generation = { source: "template", ms: Date.now() - started, usd: 0 };
  }
  return repo.update(db => {
    const script: Script = {
      id: newId(), createdAt: now(), updatedAt: now(), topic, insightId: input.insightId,
      status: "DRAFT", version: 1, content, provider: providerName, generation, history: [],
    };
    db.scripts.unshift(script);
    log(db, `Script drafted: ${topic}`);
    return script;
  });
}

const find = (db: Database, id: string) => {
  const s = db.scripts.find(x => x.id === id);
  if (!s) throw new AppError("Script not found", 404);
  return s;
};

/** Any content change creates a new version and voids approval. */
function revise(s: Script, content: ScriptContent) {
  s.history.push({ version: s.version, at: s.updatedAt, content: s.content });
  s.content = content; s.version += 1; s.status = "DRAFT"; s.updatedAt = now();
  delete s.approval; delete s.reviewNote;
}

export function editScript(id: string, next: unknown, expectedVersion?: number) {
  return repo.update(db => {
    const s = find(db, id);
    if (expectedVersion !== undefined && s.version !== expectedVersion) throw new AppError("The script changed since you opened it. Reload and try again.", 409);
    const content = validateContent(next);
    for (const ref of [content.hookAssetId, content.ctaAssetId, ...content.scenes.map(x => x.assetId)])
      if (ref && !db.assets.some(a => a.id === ref && a.kind !== "audio")) throw new AppError("Unknown scene asset");
    content.narrationFile = s.content.narrationFile;
    content.narrationName = s.content.narrationName;
    if (contentHash(content) === contentHash(s.content)) return s;
    revise(s, content);
    log(db, `Script edited (v${s.version}), approval required: ${s.topic}`);
    return s;
  });
}

/** AI rewrite of one scene. Creates a new version that needs approval. */
export async function regenerateScene(id: string, index: number, instruction: unknown, llm?: LlmProvider) {
  assertAi();
  const db = await repo.read();
  const s = find(db, id);
  const scene = s.content.scenes[index];
  if (!scene) throw new AppError("Scene not found", 404);
  const result = await runTask("scene", `Rewrite scene ${index + 1}. Language: ${s.content.language}.\n${block({ topic: s.topic, hook: s.content.hook, scenes: s.content.scenes.map(x => x.narration), instruction: String(instruction ?? "").slice(0, 200) })}`, {
    provider: llm, check: v => copiesSource([v.narration, v.onScreenText], sourceLines(db)) ? "The scene reuses wording from a source post" : languageProblem(s.content.language, [v.narration]),
  });
  const scenes = s.content.scenes.map((x, i) => (i === index ? { ...result.value, assetId: x.assetId } : x));
  await editScript(id, { ...s.content, scenes }, s.version);
  return repo.update(d => {
    const script = find(d, id);
    script.generation = { source: result.source, model: result.model, ms: result.ms, usd: result.usd };
    return script;
  });
}

export function setNarration(id: string, file: string | undefined, name?: string) {
  return repo.update(db => {
    const s = find(db, id);
    revise(s, { ...s.content, narrationFile: file, narrationName: name });
    log(db, `Narration ${file ? "added" : "removed"}, approval required: ${s.topic}`);
    return s;
  });
}

/** Drops one cached voice segment of the approved script so the next render re-generates it. Text is unchanged. */
export function resetVoiceSegment(id: string, index: number) {
  return repo.update(db => {
    const s = find(db, id);
    assertRenderable(s);
    const beat = beats(s.content)[index];
    if (!beat) throw new AppError("Segment not found", 404);
    const { model, voice } = config().sarvam;
    const key = segmentKey(beat.spoken, s.content.language, model, voice);
    db.assets = db.assets.filter(a => a.cacheKey !== key);
    s.voiceRevision = (s.voiceRevision ?? 0) + 1;
    return s;
  });
}

export type Action = "submit" | "approve" | "reject";
export function transition(id: string, action: Action, version: number, actor = "system", note?: string) {
  return repo.update(db => {
    const s = find(db, id);
    if (s.version !== version) throw new AppError("The script changed since you opened it. Reload and review again.", 409);
    const need = action === "submit" ? "DRAFT" : "IN_REVIEW";
    if (s.status !== need) throw new AppError(`Cannot ${action} a script that is ${s.status}`, 409);
    s.status = action === "submit" ? "IN_REVIEW" : action === "approve" ? "APPROVED" : "REJECTED";
    const hash = contentHash(s.content);
    if (action === "approve") s.approval = { version: s.version, hash, at: now() };
    if (action === "reject") s.reviewNote = String(note ?? "").slice(0, 300);
    s.updatedAt = now();
    db.audit.push({ id: newId(), at: now(), actor, action, scriptId: s.id, version: s.version, hash, note: s.reviewNote });
    log(db, `Script ${action === "submit" ? "sent for review" : action === "approve" ? "approved" : "rejected"}: ${s.topic}`);
    return s;
  });
}

export function assertRenderable(s: Script) {
  if (s.status !== "APPROVED" || s.approval?.version !== s.version || s.approval.hash !== contentHash(s.content))
    throw new AppError("Rendering needs approval of the current script version", 403);
}
