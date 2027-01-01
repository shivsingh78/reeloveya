"use client";
import { useCallback, useEffect, useState } from "react";
import type { Asset, Audit, AiCall, Database, ScriptStatus, RenderStatus } from "@/lib/types";
import type { ProviderStatus } from "@/lib/env";

export type State = Omit<Database, "spend" | "users" | "aiCalls" | "audit" | "snapshots" | "assets" | "editProjects" | "editMedia" | "editAnalyses" | "editReferences" | "editPlans" | "editJobs" | "clients" | "clientStyles" | "editMemory" | "batches"> & {
  assets: Omit<Asset, "cacheKey">[]; audit: Audit[]; snapshotCounts: Record<string, number>;
  demoProfiles: string[]; providers: ProviderStatus[]; mode: "demo" | "live";
  ai: { selected: "ollama" | "openai" | "anthropic" | "template" | "invalid"; model: string; ready: boolean; detail: string };
  me: { email: string; role: "editor" | "approver"; open?: boolean };
  costs: { month: number; budget: number; maxVideo: number; byProvider: Record<string, number>; aiCalls: AiCall[] };
  apify: { mode: "off" | "synthetic" | "live"; problem: string; maxPosts: number; maxImportUsd: number; monthlyUsd: number; monthSpentUsd: number };
};

export async function api<T = any>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const form = init?.body instanceof FormData;
  const res = await fetch(url, {
    method: init?.method ?? "GET", cache: "no-store",
    headers: init?.body && !form ? { "Content-Type": "application/json" } : undefined,
    body: form ? (init!.body as FormData) : init?.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && location.pathname !== "/login") location.assign("/login");
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function useData() {
  const [data, setData] = useState<State>();
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try { setData(await api<State>("/api/state")); setError(""); }
    catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const busy = data?.renders.some(r => r.status === "queued" || r.status === "rendering") || data?.imports.some(j => j.status === "running");
  useEffect(() => { if (!busy) return; const t = setInterval(reload, 2000); return () => clearInterval(t); }, [busy, reload]);
  return { data, error, reload };
}

export const Title = ({ title, sub, children }: { title: string; sub: string; children?: React.ReactNode }) => (
  <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1><p className="mt-1 text-sm text-mute">{sub}</p></div>
    {children}
  </header>
);
const tones: Record<string, string> = {
  APPROVED: "text-emerald-300 border-emerald-800", completed: "text-emerald-300 border-emerald-800",
  REJECTED: "text-rose-300 border-rose-900", failed: "text-rose-300 border-rose-900",
  IN_REVIEW: "text-amber-300 border-amber-800", rendering: "text-amber-300 border-amber-800", queued: "text-amber-300 border-amber-800",
  demo: "text-amber-200 border-amber-800/70",
};
export const Badge = ({ tone, children }: { tone?: ScriptStatus | RenderStatus | "demo"; children: React.ReactNode }) => (
  <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${tones[tone ?? ""] ?? "border-line text-mute"}`}>{children}</span>
);
export const generatedBy = (source: "ollama" | "openai" | "anthropic" | "template", model: string | undefined, ms: number, usd: number) =>
  `${source === "template" ? "Template, no AI model" : source === "ollama" ? `Ollama ${model}, on this computer` : `${source === "openai" ? "OpenAI" : "Anthropic"} ${model}`}. ${ms < 100 ? "Under 0.1" : (ms / 1000).toFixed(1)} s. External API cost $${usd.toFixed(usd ? 4 : 2)}.`;
export const Alert = ({ children }: { children?: React.ReactNode }) => children
  ? <p role="alert" className="rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">{children}</p> : null;
export const Empty = ({ children }: { children: React.ReactNode }) => <div className="card text-sm text-mute">{children}</div>;
export const Loading = ({ error }: { error?: string }) => error ? <Alert>{error}</Alert> : <p className="text-sm text-mute">Loading…</p>;
export const Label = ({ text, children }: { text: string; children: React.ReactNode }) => (
  <label className="block"><span className="mb-1 block text-xs font-medium text-mute">{text}</span>{children}</label>
);
