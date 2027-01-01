"use client";
import { desktop as shell } from "@/components/desktop";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Label, Loading, Title } from "@/components/ui";
import type { overview } from "@/lib/ai/integrations";

type Data = Awaited<ReturnType<typeof overview>> & { result?: { ok: boolean; detail: string } };
type Provider = Data["providers"][number];
const LEVEL: Record<Provider["evidence"]["level"], [string, string]> = {
  off: ["Not connected", "text-mute"], unproven: ["Not checked", "text-amber-200"], key: ["Key accepted", "text-sky-300"], works: ["Working", "text-emerald-300"], failing: ["Problem", "text-rose-300"],
};
const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(5) : n.toFixed(2)}`, when = (at?: string) => at ? new Date(at).toLocaleString() : "";
const priced = (p: readonly number[] | null) => p ? `$${p[0]} in, $${p[1]} out` : "price unknown";

export default function Integrations() {
  const [data, setData] = useState<Data>(), [error, setError] = useState(""), [busy, setBusy] = useState(""), [said, setSaid] = useState("");
  const stop = useRef<AbortController>(null);
  const send = useCallback(async (method: string, body?: unknown, what = "save") => {
    setError(""); setSaid(""); setBusy(what);
    const c = stop.current = new AbortController();
    try {
      const res = await fetch("/api/ai", { method, signal: c.signal, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      const d = await res.json().catch(() => ({}));
      if (res.status === 401) location.assign("/login");
      if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`);
      setData(d);
      if (d.result) { if (d.result.ok) setSaid(d.result.detail); else setError(d.result.detail); }
      return true;
    } catch (e: any) { setError(c.signal.aborted ? "Stopped. A request that was already sent may still be charged." : e.message); return false; } finally { setBusy(""); }
  }, []);
  useEffect(() => { void send("GET", undefined, "load"); }, [send]);
  if (!data) return <Loading error={error} />;
  const off = !data.canChange || !!busy, patch = (b: object) => send("PATCH", b), act = (action: string, provider?: string, more?: object) => send("POST", { action, provider, ...more }, `${action}:${provider ?? ""}`);

  return <>
    <Title title="AI Integrations" sub="Who helps with editing, what it may cost, and what may leave this computer."><Link className="btn" href="/settings">All settings</Link></Title>
    <div className="mb-4 space-y-2" aria-live="polite"><Alert>{error}</Alert>{said && <p role="status" className="rounded-lg border border-emerald-900 px-3 py-2 text-sm text-emerald-300">{said}</p>}
      {!data.canChange && <p className="text-sm text-amber-200">Only an approver can change these settings.</p>}
      {data.mode === "demo" && <p className="text-sm text-amber-200">The app runs in demo mode, so paid services are never contacted. They need APP_MODE=live on the server.</p>}</div>

    <section className="card mb-4">
      <h2 className="font-medium">Who helps</h2>
      <p className="mt-1 text-sm text-mute">Editing by hand never asks a model. Nothing switches from one service to another by itself.</p>
      <fieldset disabled={off} className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="sr-only">AI for scripts and editing</legend>
        {[{ id: "template", name: "No AI", note: "Rules and templates, free" }, ...data.providers.map(p => ({ id: p.id, name: p.name, note: p.paid ? "API key, paid per use" : "On this computer, free" }))].map(p =>
          <label key={p.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${data.choice === p.id ? "border-accent" : "border-line"}`}>
            <input type="radio" name="provider" className="mt-1" checked={data.choice === p.id} onChange={() => patch({ provider: p.id })} /><span>{p.name}<span className="block text-xs text-mute">{p.note}</span></span></label>)}
      </fieldset>
      {data.choice === "invalid" && <p className="mt-2 text-sm text-rose-300">AI_PROVIDER on the server has an unknown value. Choose one here.</p>}
    </section>

    <div className="grid gap-4 lg:grid-cols-2">
      {data.providers.map(p => <ProviderCard key={`${p.id}-${p.model}-${"key" in p ? p.key.saved : ""}`} p={p} data={data} off={off} busy={busy} act={act} patch={patch} stop={() => stop.current?.abort()} />)}
      <Limits key={JSON.stringify(data.limits.chosen) + data.limits.request + data.limits.perDay} data={data} off={off} patch={patch} />
      <Apps data={data} off={off} act={act} patch={patch} />
    </div>

    <section className="card mt-4">
      <h2 className="font-medium">Latest requests</h2>
      {data.recent.length ? <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-xs tabular-nums"><thead className="text-mute"><tr>{["When", "For", "Model", "Tokens in", "Tokens out", "Time", "Cost", "Result"].map(h => <th key={h} className="whitespace-nowrap py-1 pr-4 font-medium">{h}</th>)}</tr></thead>
        <tbody>{data.recent.map(c => <tr key={c.id} className="border-t border-line align-top"><td className="whitespace-nowrap py-1.5 pr-4">{when(c.at)}</td><td className="pr-4">{c.task}</td><td className="pr-4">{c.model}</td><td className="pr-4">{c.inputTokens}</td><td className="pr-4">{c.outputTokens}</td><td className="whitespace-nowrap pr-4">{c.ms !== undefined ? `${(c.ms / 1000).toFixed(1)} s` : ""}</td><td className="pr-4">{usd(c.usd)}</td><td className={c.ok ? "text-emerald-300" : "text-rose-300"}>{c.ok ? "Answered" : c.error}</td></tr>)}</tbody></table></div>
        : <p className="mt-2 text-sm text-mute">No model has been asked yet.</p>}
      <p className="mt-2 text-xs text-mute">Tokens are as reported by the service. Costs are worked out from list prices; the company&apos;s own bill is what counts. When an answer never arrived, the highest possible cost is counted.</p>
    </section>
  </>;
}

function ProviderCard({ p, data, off, busy, act, patch, stop }: { p: Provider; data: Data; off: boolean; busy: string; act: (a: string, id?: string, more?: object) => Promise<boolean>; patch: (b: object) => Promise<boolean>; stop: () => void }) {
  const [key, setKey] = useState(""), [other, setOther] = useState(false), [name, setName] = useState(""), [inn, setInn] = useState(""), [out, setOut] = useState("");
  const cloud = "key" in p ? p : undefined, [label, tone] = LEVEL[p.evidence.level], running = busy === `test:${p.id}` || busy === `check:${p.id}`;
  return <section className="card space-y-3 text-sm" aria-label={p.name}>
    <div className="flex items-start justify-between gap-3"><h2 className="font-medium">{p.name}</h2><span className={`shrink-0 ${tone}`}>{label}</span></div>
    <p className="break-words text-mute">{p.evidence.text}{p.evidence.at && `, ${when(p.evidence.at)}`}.</p>

    {cloud && (cloud.key.saved
      ? <div className="flex flex-wrap items-center justify-between gap-2"><span>API key saved {when(cloud.key.saved)}</span><button type="button" className="btn" disabled={off} onClick={() => act("disconnect", p.id)}>Disconnect</button></div>
      : data.vault
        ? <form className="flex items-end gap-2" onSubmit={async e => { e.preventDefault(); const k = key; setKey(""); await act("connect", p.id, { key: k }); }}>
            <div className="min-w-0 flex-1"><Label text={`${p.name} API key`}><input className="field" type="password" autoComplete="off" spellCheck={false} value={key} disabled={off} onChange={e => setKey(e.target.value)} /></Label></div>
            <button className="btn" disabled={off || key.trim().length < 16}>{busy === `connect:${p.id}` ? "Saving…" : "Save key"}</button></form>
        : <p className="text-amber-200">This computer offers no protected place for keys, and a key is never saved unprotected. Set {p.id.toUpperCase()}_API_KEY on the server instead.</p>)}
    {cloud && <p className="text-xs text-mute">{cloud.key.environment && "The server's environment also holds a key; remove it there. "}{data.vault && !cloud.key.saved && `Kept by ${data.vault.label}. It is never shown again. `}
      {cloud.key.saved && "Disconnecting deletes the key here. To make it useless everywhere, delete it at the company too. "}<a className="underline" href={cloud.pages.keys} target="_blank" rel="noreferrer">Manage keys</a>, <a className="underline" href={cloud.pages.terms} target="_blank" rel="noreferrer">who may use it</a>. You need an account that meets the company&apos;s age and country rules.</p>}

    <Label text="Model"><select aria-label="Model" className="field" disabled={off} value={other ? "" : p.model} onChange={e => { if (!e.target.value) return setOther(true); setOther(false); void patch({ model: { id: p.id, name: e.target.value } }); }}>
      {p.models.map(m => <option key={m.id} value={m.id} disabled={!m.price && m.id !== p.model}>{m.id}{p.paid ? ` (${priced(m.price)})` : ""}{m.listed === false ? ", not offered to this key" : ""}</option>)}
      <option value="">{p.paid ? "Another model, with its price…" : "Another model…"}</option></select></Label>
    {p.paid && <p className="text-xs text-mute">Prices are per million tokens. {p.most && `One editing request costs at most ${usd(p.most.edit)}.`} {p.average && `So far ${usd(p.average.usd)} on average, over ${p.average.requests} requests.`}</p>}
    {other && <form className="grid grid-cols-2 gap-2" onSubmit={async e => { e.preventDefault(); if (await patch({ model: { id: p.id, name, ...(p.paid ? { price: [inn, out] } : {}) } })) setOther(false); }}>
      <div className="col-span-2"><Label text="Model name"><input className="field" required value={name} onChange={e => setName(e.target.value)} /></Label></div>
      {p.paid && <><Label text="USD per million tokens in"><input className="field" required inputMode="decimal" value={inn} onChange={e => setInn(e.target.value)} /></Label><Label text="USD per million tokens out"><input className="field" required inputMode="decimal" value={out} onChange={e => setOut(e.target.value)} /></Label></>}
      <button className="btn col-span-2" disabled={off}>Use this model</button></form>}

    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn" disabled={off || (!!cloud && !cloud.key.saved && !cloud.key.environment)} onClick={() => act("check", p.id)}>{busy === `check:${p.id}` ? "Checking…" : "Check connection"}</button>
      <button type="button" className="btn" disabled={off || p.evidence.level === "off"} onClick={() => act("test", p.id)}>{busy === `test:${p.id}` ? "Waiting for the model…" : p.most ? `Ask the model (up to ${usd(p.most.test)})` : "Ask the model"}</button>
      {running && <button type="button" className="btn" onClick={stop}>Stop</button>}
    </div>
    <p className="text-xs text-mute">{p.paid ? "Checking is free and sends nothing from your projects. Asking the model is a real, paid request with a made-up question." : "Ollama must be installed and running. Reeloveya never downloads a model."}</p>
    <p className="text-xs tabular-nums text-mute">This month: {p.usage.requests} requests{p.usage.failed > 0 && `, ${p.usage.failed} failed`}, {p.usage.input} tokens in, {p.usage.output} out{p.paid && `, ${usd(p.usage.usd)}`}.</p>
  </section>;
}

function Limits({ data, off, patch }: { data: Data; off: boolean; patch: (b: object) => Promise<boolean> }) {
  const l = data.limits, [monthly, setMonthly] = useState(String(l.chosen.monthly ?? "")), [request, setRequest] = useState(String(l.request ?? "")), [perDay, setPerDay] = useState(String(l.perDay ?? ""));
  return <section className="card space-y-3 text-sm" aria-label="Spending limits">
    <h2 className="font-medium">Spending limits</h2>
    <p>{l.monthly > 0 ? `${usd(l.spent)} of ${usd(l.monthly)} used this month.` : "No budget, so paid requests are blocked."}</p>
    {data.fixed.monthly && <p className="text-xs text-amber-200">The server sets MONTHLY_API_BUDGET_USD={data.fixed.monthly}. Here it can only be made lower. Remove that line to decide it here.</p>}
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void patch({ monthlyUsd: monthly, requestUsd: request, requestsPerDay: perDay }); }}>
      <Label text="Most per month, all paid services (USD)"><input className="field" inputMode="decimal" value={monthly} disabled={off} onChange={e => setMonthly(e.target.value)} /></Label>
      <div className="grid grid-cols-2 gap-2"><Label text="Most for one AI request (USD)"><input className="field" inputMode="decimal" placeholder="No limit" value={request} disabled={off} onChange={e => setRequest(e.target.value)} /></Label>
        <Label text="AI requests per day"><input className="field" inputMode="numeric" placeholder="No limit" value={perDay} disabled={off} onChange={e => setPerDay(e.target.value)} /></Label></div>
      <button className="btn" disabled={off}>Save limits</button>
    </form>
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={l.paidEditing} disabled={off || data.fixed.paidEditing} onChange={e => patch({ paidEditing: e.target.checked })} />
      <span>Let a paid service help edit videos<span className="block text-xs text-mute">Each project also needs its owner&apos;s permission, given in the editor.{data.fixed.paidEditing && " Set by EDIT_ALLOW_PAID_AI on the server."}</span></span></label>
    <p className="text-xs text-mute">The highest possible cost is set aside before each request. A request that could pass a limit is not sent.</p>
  </section>;
}

function Apps({ data, off, act, patch }: { data: Data; off: boolean; act: (a: string) => Promise<boolean>; patch: (b: object) => Promise<boolean> }) {
  const m = data.mcp, [dirs, setDirs] = useState(m.dirs.map(d => d.path).join("\n")), c = m.commands;
  const desktop = JSON.stringify({ mcpServers: { reeloveya: c.wsl ? { command: "wsl.exe", args: ["-e", c.program, c.script] } : { command: c.program, args: [c.script] } } }, null, 2);
  const line = (ok: boolean, text: string) => <li className="flex gap-2"><span className={ok ? "text-emerald-300" : "text-amber-300"}>{ok ? "Done" : "To do"}</span><span className="min-w-0 break-words">{text}</span></li>;
  return <section className="card space-y-3 text-sm lg:col-span-2" aria-label="Your own AI app">
    <h2 className="font-medium">Your own AI app, with your subscription</h2>
    <p className="text-mute">Apps such as Claude Code, Claude Desktop and Codex can edit here through MCP. You sign in to them yourself, under their rules and limits. Reeloveya never sees that sign-in and cannot measure what it uses.</p>
    <ul className="space-y-1">
      {line(m.enabled, m.enabled ? "The connection is on" : "Switch the connection on")}
      {line(m.token, m.token ? "This computer account has an access token" : "Create an access token")}
      {line(m.dirs.length > 0 && m.dirs.every(d => d.found), m.dirs.length ? m.dirs.map(d => `${d.path}${d.found ? "" : " (not found)"}`).join(", ") : "Approve a folder to import videos from (optional)")}
      {line(!!m.seen, m.seen ? `${m.seen.name} last called ${when(m.seen.at)} (${m.seen.tool}). This shows the connection, not how good its model is` : "No AI app has called yet")}
    </ul>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn" disabled={off || data.fixed.mcp} onClick={() => patch({ mcp: !m.enabled })}>{m.enabled ? "Switch off" : "Switch on"}</button>
      <button type="button" className="btn" disabled={off} onClick={() => act("token")}>{m.token ? "Replace token" : "Create token"}</button>
      {m.token && <button type="button" className="btn" disabled={off} onClick={() => act("revoke")}>Revoke token</button>}
    </div>
    {data.fixed.mcp && <p className="text-xs text-mute">Set by MCP_ENABLED on the server.</p>}
    <form className="space-y-2" onSubmit={e => { e.preventDefault(); void patch({ mediaDirs: dirs.split("\n").map(x => x.trim()).filter(Boolean) }); }}>
      <Label text="Folders an AI app may import from, one on each line"><textarea className="field" rows={2} value={dirs} disabled={off || data.fixed.mediaDirs} onChange={e => setDirs(e.target.value)} /></Label>
      {data.fixed.mediaDirs ? <p className="text-xs text-mute">Set by MCP_MEDIA_DIRS on the server.</p> : <div className="flex flex-wrap gap-2"><button className="btn" disabled={off}>Save folders</button>{shell() && <button type="button" className="btn" disabled={off} onClick={async () => { const p = await shell()!.pickFolder("media"); if (p) setDirs(x => [...x.split("\n").filter(Boolean), p].join("\n")); }}>Choose a folder</button>}</div>}
    </form>
    <details><summary className="cursor-pointer">How to connect an app</summary><div className="mt-2 space-y-2 text-xs">
      <p>Claude Code:</p><pre className="overflow-x-auto rounded-lg bg-bg p-2">{`claude mcp add --scope user reeloveya -- "${c.program}" "${c.script}"`}</pre>
      <p>Codex:</p><pre className="overflow-x-auto rounded-lg bg-bg p-2">{`codex mcp add reeloveya -- "${c.program}" "${c.script}"`}</pre>
      <p>Claude Desktop, in its configuration file:</p><pre className="overflow-x-auto rounded-lg bg-bg p-2">{desktop}</pre>
      <p className="text-mute">Any other app that can start a local MCP server (stdio) uses the same program. Apps that only accept web addresses cannot connect. An app counts as tested here only once its name appears above.</p></div></details>
  </section>;
}
