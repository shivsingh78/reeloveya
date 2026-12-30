import { config, providerProblem, type Config } from "../env.ts";

export type ApifyConfig = Config["apify"] & { mode: "off" | "synthetic" | "live"; problem: string; monthlyUsd: number };
export function apifyConfig(): ApifyConfig {
  const c = config();
  const problem = providerProblem("apify", c);
  const mode = !problem ? "live" : c.mode === "demo" && c.apify.synthetic ? "synthetic" : "off";
  return { ...c.apify, mode, problem, monthlyUsd: c.monthlyBudget };
}
