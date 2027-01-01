import { mkdtempSync } from "node:fs";
import path from "node:path";

const PREFIXES = ["AI_", "OLLAMA_", "APP_", "APIFY_", "OPENAI_", "ANTHROPIC_", "SARVAM_", "PEXELS_", "META_", "MONTHLY_", "MAX_VIDEO", "DATABASE_URL", "AUTH_SECRET", "MCP_", "STORAGE_", "RENDER_", "EDIT_", "TRANSCRIBE_"];
/** Every test starts from a clean configuration, so real credentials in the shell are never used. */
export function env(vars: Record<string, string> = {}) {
  for (const k of Object.keys(process.env)) if (PREFIXES.some(p => k.startsWith(p))) delete process.env[k];
  Object.assign(process.env, vars);
}
export function tempData(name: string) {
  env();
  // Inside the project so renders behave as they do with ./data.
  process.env.REELOVEYA_DATA_DIR = mkdtempSync(path.join(process.cwd(), `.e2e-data-${name}-`));
  return process.env.REELOVEYA_DATA_DIR;
}
export const LIVE = { APP_MODE: "live", AUTH_SECRET: "x".repeat(40), MONTHLY_API_BUDGET_USD: "1", MAX_VIDEO_COST_USD: "0.5" };
export const until = async (fn: () => Promise<boolean>, tries = 100) => { for (let i = 0; i < tries; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
