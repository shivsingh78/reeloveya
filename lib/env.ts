/** Central, server-only configuration. Read on each call; never serialise the result to clients. */
import path from "node:path";

type Env = Record<string, string | undefined>;
const flag = (v?: string) => v?.toLowerCase() === "true";
const num = (v: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER) => {
  const n = Number(v);
  return v?.trim() && Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
};

export type ProviderState = "configured" | "disabled" | "unavailable" | "mock";
export interface ProviderStatus { id: string; name: string; state: ProviderState; detail: string }

export function config(env: Env = process.env) {
  const mode: "demo" | "live" = env.APP_MODE === "live" ? "live" : "demo";
  const monthlyBudget = num(env.MONTHLY_API_BUDGET_USD, 0);
  const maxVideoCost = num(env.MAX_VIDEO_COST_USD, 0);
  const s = (k: string, fallback = "") => env[k]?.trim() || fallback;
  return {
    mode, monthlyBudget, maxVideoCost,
    appUrl: s("APP_URL", "http://localhost:3100"), authSecret: s("AUTH_SECRET"), databaseUrl: s("DATABASE_URL"),
    storagePath: path.resolve(s("REELOVEYA_DATA_DIR", s("STORAGE_PATH", "./data"))),
    usdInr: num(env.USD_INR_RATE, 88) || 88,
    apify: {
      enabled: flag(env.APIFY_ENABLED), token: s("APIFY_API_TOKEN"), authorizedBy: s("APIFY_AUTHORIZED_BY"),
      synthetic: env.APIFY_SYNTHETIC !== "false",
      reelActor: s("APIFY_ACTOR_ID", "apify~instagram-reel-scraper"), profileActor: s("APIFY_PROFILE_ACTOR_ID", "apify~instagram-profile-scraper"),
      maxPosts: Math.max(1, Math.floor(num(env.APIFY_MAX_RESULTS, 20, 50))),
      usdPerResult: num(env.APIFY_USD_PER_RESULT, 0.0026, 1) || 0.0026,
      maxImportUsd: num(env.APIFY_MAX_USD_PER_IMPORT, 0.1, 5),
      timeoutSec: num(env.APIFY_TIMEOUT_SEC, 120, 300) || 120,
      minIntervalSec: num(env.APIFY_MIN_INTERVAL_SEC, mode === "live" ? 30 : 0, 3600),
      maxPerDay: Math.floor(num(env.APIFY_MAX_IMPORTS_PER_DAY, 20, 500)),
      cacheHours: num(env.APIFY_CACHE_HOURS, mode === "live" ? 6 : 0, 168),
      allowed: s("APIFY_ALLOWED_HANDLES").toLowerCase().split(",").map(x => x.trim()).filter(Boolean),
    },
    aiProvider: s("AI_PROVIDER").toLowerCase(),
    ollama: {
      baseUrl: s("OLLAMA_BASE_URL", "http://127.0.0.1:11434"), model: s("OLLAMA_MODEL", "qwen3:4b-instruct"),
      timeoutSec: num(env.OLLAMA_TIMEOUT_SEC, 600, 1800) || 600, numCtx: Math.max(2048, Math.floor(num(env.OLLAMA_NUM_CTX, 4096, 8192))),
      numThread: Math.floor(num(env.OLLAMA_NUM_THREAD, 0, 64)), // 0 = Ollama decides
    },
    openai: {
      enabled: flag(env.OPENAI_ENABLED), key: s("OPENAI_API_KEY"),
      analysisModel: s("OPENAI_ANALYSIS_MODEL", "gpt-6-luna"), scriptModel: s("OPENAI_SCRIPT_MODEL", "gpt-5.4-mini"),
      strongModel: s("OPENAI_FALLBACK_MODEL", "gpt-6.1-terra"),
      prices: s("OPENAI_PRICES"), timeoutSec: num(env.OPENAI_TIMEOUT_SEC, 60, 300) || 60,
    },
    sarvam: {
      enabled: flag(env.SARVAM_ENABLED), key: s("SARVAM_API_KEY"),
      model: s("SARVAM_TTS_MODEL", "bulbul:v3"), voice: s("SARVAM_TTS_VOICE", "shubh"),
    },
    pexels: { enabled: flag(env.PEXELS_ENABLED), key: s("PEXELS_API_KEY") },
    meta: { enabled: flag(env.META_ENABLED) },
    render: {
      ffmpeg: s("FFMPEG_PATH"), ffprobe: s("FFPROBE_PATH"),
      concurrency: Math.max(1, Math.floor(num(env.RENDER_CONCURRENCY, 1, 2))),
      timeoutSec: num(env.RENDER_TIMEOUT_SECONDS, 600, 3600) || 600,
    },
    edit: {
      maxFileBytes: (num(env.EDIT_MAX_FILE_MB, 500, 4000) || 500) * 1024 * 1024,
      maxDurationSec: num(env.EDIT_MAX_DURATION_SEC, 600, 7200) || 600,
      maxFiles: Math.max(1, Math.floor(num(env.EDIT_MAX_FILES, 10, 30))),
      threads: Math.max(1, Math.floor(num(env.EDIT_FFMPEG_THREADS, 4, 64))),
      // Optional local transcription. Empty means unavailable; nothing is ever downloaded.
      transcribePython: s("TRANSCRIBE_PYTHON"), transcribeModel: s("TRANSCRIBE_MODEL", "small.en"),
      transcribeTimeoutSec: num(env.TRANSCRIBE_TIMEOUT_SEC, 900, 3600) || 900,
    },
    mcpEnabled: flag(env.MCP_ENABLED),
    // The only folders an AI app may import from. Empty means none.
    mcpMediaDirs: s("MCP_MEDIA_DIRS").split(":").map(x => x.trim()).filter(Boolean),
  };
}
export type Config = ReturnType<typeof config>;

export type AiChoice = "ollama" | "openai" | "template" | "invalid";
/** Which writer is selected. Without AI_PROVIDER: OpenAI in live mode, templates in demo mode, as before. */
export function aiChoice(c: Config = config()): AiChoice {
  if (!c.aiProvider) return c.mode === "live" ? "openai" : "template";
  return c.aiProvider === "ollama" || c.aiProvider === "openai" || c.aiProvider === "template" ? c.aiProvider : "invalid";
}

export type ProviderId = "apify" | "openai" | "sarvam" | "pexels";
/** Why a paid provider may not be used. Fails closed. */
export function providerProblem(id: ProviderId, c: Config = config()): string {
  const p = c[id];
  if (!p.enabled) return `${id.toUpperCase()}_ENABLED is not true`;
  const missing: string[] = [];
  if (c.mode !== "live") missing.push("APP_MODE=live");
  if (id === "apify" ? !c.apify.token : !(p as { key: string }).key) missing.push(id === "apify" ? "APIFY_API_TOKEN" : `${id.toUpperCase()}_API_KEY`);
  if (id === "apify" && !c.apify.authorizedBy) missing.push("APIFY_AUTHORIZED_BY");
  if (id !== "pexels" && !(c.monthlyBudget > 0)) missing.push("MONTHLY_API_BUDGET_USD above 0");
  if (id === "sarvam" && !(c.maxVideoCost > 0)) missing.push("MAX_VIDEO_COST_USD above 0");
  return missing.length ? `Missing: ${missing.join(", ")}` : "";
}

export function providerStatuses(c: Config = config()): ProviderStatus[] {
  const paid = (id: ProviderId, name: string, fallback: string): ProviderStatus => {
    const problem = providerProblem(id, c);
    if (!problem) return { id, name, state: "configured", detail: "Credentials set. Not verified against the live service." };
    if (c[id].enabled) return { id, name, state: "unavailable", detail: problem };
    return { id, name, state: "disabled", detail: fallback };
  };
  const apify = paid("apify", "Apify (Instagram data)", "Manual entry and uploads only");
  if (c.mode === "demo" && c.apify.synthetic) Object.assign(apify, { state: "mock", detail: "Synthetic responses. Nothing contacts Apify or Instagram." });
  const openai = paid("openai", "OpenAI (analysis and scripts)", "Template scripts, rule-based analysis");
  const choice = aiChoice(c);
  if (choice === "template" && c.mode === "demo") Object.assign(openai, { state: "mock", detail: "Demo templates. No AI model is called." });
  else if (c.aiProvider && choice !== "openai") Object.assign(openai, { state: "disabled", detail: `Not selected (AI_PROVIDER=${c.aiProvider})` });
  return [apify, openai,
    paid("sarvam", "Sarvam AI (voiceover)", "Upload your own narration, or the video is silent"),
    paid("pexels", "Pexels (stock media)", "Motion graphics and company-owned assets"),
    { id: "meta", name: "Meta Instagram API", state: "disabled", detail: "No adapter implemented" },
  ];
}
