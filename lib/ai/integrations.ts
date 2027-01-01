/** The AI Integrations page: what is connected, what that is based on, and the changes a person can make there. */
import { existsSync, realpathSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { Principal } from "../auth.ts";
import { monthSpend } from "../billing.ts";
import { aiChoice, config, providerProblem } from "../env.ts";
import { tokenFile, writeToken } from "../mcp/access.ts";
import { AppError, now, repo } from "../store.ts";
import type { AiCall } from "../types.ts";
import { loopbackUrl, ollamaHealth } from "./ollama.ts";
import { changePrefs, CLOUD, readPrefs, type AiId, type AiPrefs, type Check, type Cloud } from "./prefs.ts";
import { LlmError } from "./provider.ts";
import { PROMPTS } from "./prompts.ts";
import { cloudProvider, engine, knownPrice, NAMES, worstCase } from "./registry.ts";
import { runTask } from "./service.ts";
import { dropKey, saveKey, vault } from "./vault.ts";

const isCloud = (v: unknown): v is Cloud => CLOUD.includes(v as Cloud);
const dir = () => config().storagePath;
const given = (k: string) => !!process.env[k]?.trim();
/** Where the company explains its keys and says who may use its service. */
const PAGES: Record<Cloud, { keys: string; terms: string }> = {
  openai: { keys: "https://platform.openai.com/api-keys", terms: "https://openai.com/policies" },
  anthropic: { keys: "https://platform.claude.com/settings/keys", terms: "https://www.anthropic.com/legal/commercial-terms" },
};
const SUGGESTED: Record<Cloud, string[]> = { openai: ["gpt-6-luna", "gpt-5.4-mini", "gpt-6.1-terra"], anthropic: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"] };

export type Level = "off" | "unproven" | "key" | "works" | "failing";
/** Only what was seen since the key was saved counts. A saved key proves nothing, an accepted key proves the key, and only
 *  an answer from a model proves that the model answers. */
function evidence(id: AiId, model: string, problem: string, check: Check | undefined, since: string, calls: AiCall[]): { level: Level; text: string; at?: string } {
  if (problem) return { level: "off", text: problem };
  const mine = calls.filter(c => c.provider === id && c.at >= since && c.kind !== "cancelled"), good = mine.findLast(c => c.ok && c.model === model), other = mine.findLast(c => c.ok), last = mine.at(-1);
  const newest = [check && { at: check.at, ok: check.ok, check: true, text: check.detail }, last && { at: last.at, ok: last.ok, check: false, text: last.error ?? "" }].filter(x => !!x).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  if (newest && !newest.ok) return { level: "failing", text: newest.text, at: newest.at };
  if (good) return { level: "works", text: `${good.model} answered a request`, at: good.at };
  if (other) return { level: "key", text: `${other.model} answered a request. ${model} has not been tried`, at: other.at };
  if (check?.ok) return { level: "key", text: `${check.detail}. No model has answered yet`, at: check.at };
  return { level: "unproven", text: id === "ollama" ? "Not checked yet" : "Key saved, never checked" };
}

export async function overview(who: Principal) {
  const c = config(), prefs = readPrefs(c.storagePath), db = await repo.read(), choice = aiChoice(c), month = now().slice(0, 7), kind = await vault(), local = await ollamaHealth();
  const calls = db.aiCalls, recent = calls.filter(x => x.at.startsWith(month));
  const usage = (id: AiId) => { const mine = recent.filter(x => x.provider === id); return { requests: mine.length, failed: mine.filter(x => !x.ok).length, input: mine.reduce((n, x) => n + x.inputTokens, 0), output: mine.reduce((n, x) => n + x.outputTokens, 0), usd: db.spend.filter(s => s.provider === id && s.at.startsWith(month)).reduce((n, s) => n + s.usd, 0) }; };
  const model = (id: AiId) => engineModel(id);
  const clouds = CLOUD.map(id => {
    const key = prefs.keys[id], check = prefs.checks[id], now_ = model(id), blocked = providerProblem(id, c), price = knownPrice(now_, c);
    const names = [...new Set([now_, ...SUGGESTED[id], ...(check?.models ?? [])])];
    return {
      id, name: NAMES[id], paid: true, selected: choice === id, blocked, model: now_, price: price ?? null,
      key: { saved: key?.at ?? "", environment: !!c[id].key }, pages: PAGES[id],
      models: names.map(m => ({ id: m, price: knownPrice(m, c) ?? null, listed: check?.models?.includes(m) ?? null })),
      evidence: evidence(id, now_, !key && !c[id].key ? "No API key" : blocked, check, key?.at ?? "", calls), usage: usage(id),
      most: price ? { test: worstCase(now_, PROMPTS.ping.system.length + 20, 2000), edit: worstCase(now_, PROMPTS.storyboard.system.length + 3000, 8000) } : null,
      average: average(calls.filter(x => x.provider === id && x.model === now_ && x.ok && x.task !== "ping")),
    };
  });
  const ollama = {
    id: "ollama" as const, name: "Ollama", paid: false, selected: choice === "ollama", blocked: "", model: c.ollama.model, price: [0, 0] as [number, number],
    models: [...new Set([c.ollama.model, ...(prefs.checks.ollama?.models ?? [])])].map(m => ({ id: m, price: [0, 0] as [number, number], listed: null })),
    evidence: evidence("ollama", c.ollama.model, local.running && local.modelInstalled ? "" : local.detail, prefs.checks.ollama, "", calls), usage: usage("ollama"), most: null, average: null,
  };
  const dirs = c.mcpMediaDirs, token = existsSync(tokenFile());
  return {
    mode: c.mode, choice, canChange: who.role === "approver", providers: [ollama, ...clouds],
    vault: kind ? { id: kind.id, label: kind.label } : null,
    limits: { monthly: c.monthlyBudget, request: c.requestUsd ?? null, perDay: c.requestsPerDay ?? null, spent: monthSpend(db), paidEditing: c.paidEditing, chosen: { monthly: prefs.monthlyUsd ?? null } },
    /** Set by the server's environment, which the app may only make stricter. */
    fixed: { monthly: given("MONTHLY_API_BUDGET_USD") ? process.env.MONTHLY_API_BUDGET_USD!.trim() : "", paidEditing: given("EDIT_ALLOW_PAID_AI"), mcp: given("MCP_ENABLED"), mediaDirs: given("MCP_MEDIA_DIRS"), provider: !prefs.provider && given("AI_PROVIDER") },
    recent: calls.slice(-15).reverse().map(({ id, at, task, provider, model, inputTokens, outputTokens, usd, ok, error, ms }) => ({ id, at, task, provider, model, inputTokens, outputTokens, usd, ok, error, ms })),
    mcp: {
      enabled: c.mcpEnabled, token, dirs: dirs.map(d => ({ path: d, found: folder(d) })), seen: prefs.agent ?? null,
      commands: { program: process.env.REELOVEYA_MCP_PROGRAM || path.join(process.cwd(), "node_modules", ".bin", "tsx"), script: process.env.REELOVEYA_MCP_SCRIPT || path.join(process.cwd(), "scripts", "mcp.ts"), wsl: !!process.env.WSL_DISTRO_NAME, folder: dir() },
    },
  };
}
const engineModel = (id: AiId) => engine(id, "storyboard").models[0];
const average = (list: AiCall[]) => list.length ? { requests: list.length, usd: list.reduce((n, c) => n + c.usd, 0) / list.length } : null;
const folder = (d: string) => { try { return statSync(d).isDirectory(); } catch { return false; } };

const amount = (v: unknown, max: number, what: string): number | undefined => {
  if (v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new AppError(`${what} must be between 0 and ${max}`);
  return n;
};
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
/** Changes only what is named. */
export async function change(input: Record<string, unknown>) {
  const edits: ((p: AiPrefs) => void)[] = [];
  const has = (k: string) => Object.hasOwn(input, k);
  if (has("provider")) {
    const v = input.provider;
    if (v !== "template" && v !== "ollama" && !isCloud(v)) throw new AppError("Unknown provider");
    if (isCloud(v)) { const why = providerProblem(v); if (why) throw new AppError(`${NAMES[v]} cannot be used yet. ${why}`, 409); }
    edits.push(p => { p.provider = v; });
  }
  if (has("model")) {
    const { id, name, price } = (input.model ?? {}) as { id?: AiId; name?: string; price?: unknown[] };
    if (!(id === "ollama" || isCloud(id)) || !MODEL.test(name ?? "")) throw new AppError("Unknown model");
    const prices = price?.map(x => amount(x, 1000, "A price"));
    if (id !== "ollama" && !knownPrice(name!) && !(prices?.length === 2 && prices.every(x => x !== undefined))) throw new AppError(`No price is known for ${name}. Enter its price per million tokens, so spending can be limited.`, 409);
    edits.push(p => { p.models[id] = name; if (prices?.length === 2 && !knownPrice(name!)) p.prices[name!] = prices as [number, number]; });
  }
  if (has("monthlyUsd")) { const n = amount(input.monthlyUsd, 10_000, "The monthly budget"); edits.push(p => { p.monthlyUsd = n; }); }
  if (has("requestUsd")) { const n = amount(input.requestUsd, 100, "The limit for one request"); edits.push(p => { p.requestUsd = n; }); }
  if (has("requestsPerDay")) { const n = amount(input.requestsPerDay, 10_000, "The number of requests"); edits.push(p => { p.requestsPerDay = n === undefined ? undefined : Math.floor(n); }); }
  for (const k of ["paidEditing", "mcp"] as const) if (has(k)) {
    if (typeof input[k] !== "boolean") throw new AppError("Say yes or no");
    edits.push(p => { p[k] = input[k] as boolean; });
  }
  if (has("mediaDirs")) { const dirs = allowed(input.mediaDirs); edits.push(p => { p.mediaDirs = dirs; }); }
  if (!edits.length) throw new AppError("Nothing to change");
  changePrefs(dir(), p => edits.forEach(f => f(p)));
}
function allowed(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 10) throw new AppError("Give up to 10 folders");
  const home = realpathSync(dir());
  return [...new Set(v.map(x => String(x).trim()).filter(Boolean).map(d => {
    if (!path.isAbsolute(d) || d.includes("\0") || !folder(d)) throw new AppError(`This is not a folder on this computer: ${d.slice(0, 200)}`);
    const real = realpathSync(d), up = path.relative(real, home);
    if (path.dirname(real) === real) throw new AppError("A whole drive cannot be approved. Choose a folder in it.");
    // Accounts, tokens and other people's projects are in there.
    if (!up || !up.startsWith("..") && !path.isAbsolute(up) || !path.relative(home, real).startsWith("..") && !path.isAbsolute(path.relative(home, real))) throw new AppError("This folder holds the app's own data and cannot be approved.");
    return real;
  }))];
}

export async function connect(id: unknown, secret: unknown) {
  if (!isCloud(id)) throw new AppError("Unknown provider");
  const key = typeof secret === "string" ? secret.trim() : "";
  if (!/^[\x21-\x7e]{16,400}$/.test(key)) throw new AppError("This does not look like an API key");
  if (id === "openai" && key.startsWith("sk-ant-")) throw new AppError("This is an Anthropic key");
  // Sign-in tokens of a subscription are for the company's own apps.
  if (/^sk-ant-(oat|ort|sid)/.test(key)) throw new AppError("This is a sign-in token of a Claude subscription, which is only for Anthropic's own apps. Use an API key, or let your Claude app edit through MCP.");
  const by = await saveKey(dir(), id, key);
  changePrefs(dir(), p => { p.keys[id] = { vault: by, at: now() }; delete p.checks[id]; });
}
/** Forgets the key here. Only the company can make the key itself invalid. */
export async function disconnect(id: unknown) {
  if (!isCloud(id)) throw new AppError("Unknown provider");
  const key = readPrefs(dir()).keys[id];
  if (key) await dropKey(dir(), id, key.vault);
  changePrefs(dir(), p => { delete p.keys[id]; delete p.checks[id]; if (p.provider === id) p.provider = "template"; });
}

/** Free: asks which models there are, which also shows whether the key is accepted. No project data is sent. */
export async function check(id: unknown, signal?: AbortSignal) {
  if (id !== "ollama" && !isCloud(id)) throw new AppError("Unknown provider");
  const c = config();
  let result: Check;
  try {
    if (id === "ollama") {
      const res = await fetch(new URL("/api/tags", loopbackUrl(c.ollama.baseUrl)), { redirect: "error", signal: AbortSignal.timeout(3000) }).catch(() => { throw new LlmError("Ollama is not running. Start it with: ollama serve"); });
      const models: string[] = ((await res.json().catch(() => null)) as any)?.models?.map((m: any) => String(m.name)).slice(0, 100) ?? [];
      const there = models.some(m => m === c.ollama.model || m === `${c.ollama.model}:latest`);
      result = { at: now(), ok: there, detail: there ? "Running, and the model is downloaded" : `Running, but ${c.ollama.model} is not downloaded`, models };
    } else {
      const why = providerProblem(id, c);
      if (!c[id].saved && !c[id].key) throw new AppError(why || "No API key", 409);
      if (c[id].enabled === false || c.mode !== "live") throw new AppError(`${NAMES[id]} may not be contacted. ${why}`, 409);
      const models = await (await cloudProvider(id, c)).models!(signal), mine = engineModel(id);
      result = { at: now(), ok: models.includes(mine), detail: models.includes(mine) ? "The key is accepted" : `The key is accepted, but ${mine} is not among its models`, models };
    }
  } catch (e) {
    if (!(e instanceof LlmError)) throw e;
    result = { at: now(), ok: false, detail: e.message, models: readPrefs(dir()).checks[id]?.models };
  }
  changePrefs(dir(), p => { p.checks[id] = result; });
  return { ok: result.ok, detail: result.detail };
}
/** One real, tiny request to the model. With a paid provider it costs money, within the limits. */
export async function trial(id: unknown, signal?: AbortSignal) {
  if (id !== "ollama" && !isCloud(id)) throw new AppError("Unknown provider");
  const why = isCloud(id) ? providerProblem(id) : "";
  if (why) throw new AppError(`${NAMES[id]} is not ready. ${why}`, 409);
  const r = await runTask("ping", "Are you ready?", { use: id, signal });
  return { ok: true, detail: `${r.model} answered in ${(r.ms / 1000).toFixed(1)} s, $${r.usd.toFixed(5)}` };
}

export function mcpToken(who: Principal, on: boolean) {
  if (on) writeToken(who.id); else rmSync(tokenFile(), { force: true });
}
/** Remembers which AI app called last. It shows that the app is connected, not that its model works well. */
export function sawAgent(name: string, tool: string) {
  const old = readPrefs(dir()).agent;
  if (old?.name === name && Date.now() - Date.parse(old.at) < 30_000) return;
  changePrefs(dir(), p => { p.agent = { name, tool, at: now() }; });
}
