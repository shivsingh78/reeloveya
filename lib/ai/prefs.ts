/** What a person chose on the AI Integrations page. Never a secret: keys are in the vault. A small file of its own, so that
 *  the configuration can be read at once, whichever store holds the projects. */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export type Cloud = "openai" | "anthropic";
export type AiId = "ollama" | Cloud;
export const CLOUD: Cloud[] = ["openai", "anthropic"];
export interface Check { at: string; ok: boolean; detail: string; models?: string[] }
export interface AiPrefs {
  provider?: AiId | "template";
  models: Partial<Record<AiId, string>>;
  /** USD per million tokens [input, output], typed by a person for models this app has no price for. */
  prices: Record<string, [number, number]>;
  monthlyUsd?: number; requestUsd?: number; requestsPerDay?: number;
  paidEditing?: boolean;
  mcp?: boolean; mediaDirs?: string[];
  keys: Partial<Record<Cloud, { vault: string; at: string }>>;
  checks: Partial<Record<AiId, Check>>;
  /** The folder of the speech model chosen in the desktop app. */
  speechModel?: string; setupDone?: boolean;
  agent?: { name: string; tool: string; at: string };
}
const empty = (): AiPrefs => ({ models: {}, prices: {}, keys: {}, checks: {} });
const fileIn = (dir: string) => path.join(dir, "ai-settings.json");
const g = globalThis as unknown as { rvPrefs?: { file: string; stamp: string; value: AiPrefs } };

export function readPrefs(dir: string): AiPrefs {
  const file = fileIn(dir);
  let stamp: string;
  try { const s = statSync(file); stamp = `${s.mtimeMs}-${s.size}-${s.ino}`; } catch { return empty(); }
  if (g.rvPrefs?.file === file && g.rvPrefs.stamp === stamp) return structuredClone(g.rvPrefs.value);
  let value = empty();
  // A damaged file means nothing is allowed, which is the safe side.
  try { value = { ...empty(), ...JSON.parse(readFileSync(file, "utf8")) }; } catch { console.error("ai-settings.json cannot be read; AI settings are at their defaults"); }
  g.rvPrefs = { file, stamp, value };
  return structuredClone(value);
}
/** One step, without waiting in between, so two changes cannot lose each other. */
export function changePrefs(dir: string, fn: (p: AiPrefs) => void): AiPrefs {
  const p = readPrefs(dir);
  fn(p);
  mkdirSync(dir, { recursive: true });
  const file = fileIn(dir);
  writeFileSync(`${file}.tmp`, JSON.stringify(p, null, 1), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  delete g.rvPrefs;
  return p;
}
