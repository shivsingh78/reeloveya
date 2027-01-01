"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, api, Label, Loading, Title, useData } from "@/components/ui";
import type { Settings } from "@/lib/types";

const tone = { configured: "text-emerald-300", mock: "text-amber-200", disabled: "text-mute", unavailable: "text-rose-300" };
const money = (n: number) => `$${n.toFixed(4)}`;

export default function SettingsPage() {
  const { data, error, reload } = useData();
  const [form, setForm] = useState<Settings>();
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState(false);
  const [file, setFile] = useState<File>();
  const [rights, setRights] = useState(false);
  useEffect(() => { if (data && !form) setForm(data.settings); }, [data, form]);
  if (!data || !form) return <Loading error={error} />;
  const approver = data.me.role === "approver";
  const set = (patch: Partial<Settings>) => { setOk(false); setForm({ ...form, ...patch }); };

  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg(""); setOk(false);
    try { await api("/api/settings", { method: "PUT", body: form }); setOk(true); await reload(); } catch (err: any) { setMsg(err.message); }
  }
  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setMsg("");
    const el = e.currentTarget, body = new FormData();
    body.set("file", file!); body.set("rights", rights ? "yes" : "no");
    try { await api("/api/assets", { method: "POST", body }); el.reset(); setFile(undefined); setRights(false); await reload(); } catch (err: any) { setMsg(err.message); }
  }

  return (
    <>
      <Title title="Settings" sub="Brand kit, company assets, providers and spending.">
        {data.me.open
          ? <p className="text-xs text-amber-200">Demo mode without accounts: anyone on this computer can approve.</p>
          : <button className="btn" onClick={async () => { await api("/api/auth/logout", { method: "POST" }); location.assign("/login"); }}>Sign out {data.me.email}</button>}
      </Title>
      <div className="mb-4"><Alert>{msg}</Alert></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={save} className="card space-y-3">
          <h2 className="font-medium">Brand kit (used in new renders)</h2>
          <Label text="Brand name"><input className="field" value={form.brandName} maxLength={30} required onChange={e => set({ brandName: e.target.value })} /></Label>
          <Label text="Handle"><input className="field" value={form.handle} maxLength={30} required onChange={e => set({ handle: e.target.value })} /></Label>
          <div className="grid gap-3 sm:grid-cols-3">
            <Label text="Accent colour"><input type="color" className="field h-11" value={form.accent} onChange={e => set({ accent: e.target.value })} /></Label>
            <Label text="Video font"><select className="field" value={form.font} onChange={e => set({ font: e.target.value as Settings["font"] })}><option value="noto">Noto Sans</option><option value="poppins">Poppins</option></select></Label>
            <Label text="Captions"><select className="field" value={form.captions} onChange={e => set({ captions: e.target.value as Settings["captions"] })}><option value="reveal">Word reveal</option><option value="static">Static</option><option value="off">Off</option></select></Label>
          </div>
          <Label text="Logo (upload an image below)"><select className="field" value={form.logoAssetId ?? ""} onChange={e => set({ logoAssetId: e.target.value || undefined })}><option value="">Brand name as text</option>{data.assets.filter(a => a.kind === "image").map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></Label>
          <Label text="Business brief for the AI writer"><textarea className="field" rows={3} maxLength={600} value={form.brief} onChange={e => set({ brief: e.target.value })} placeholder="Audience, offer, tone, things never to claim" /></Label>
          <button className="btn btn-primary" disabled={!approver}>Save brand kit</button>{ok && <span role="status" className="ml-3 text-sm text-emerald-300">Saved</span>}
          {!approver && <p className="text-xs text-mute">Only an approver can change the brand kit.</p>}
        </form>
        <section className="card">
          <div className="mb-2 flex items-center justify-between gap-3"><h2 className="font-medium">Providers, {data.mode} mode</h2><Link className="btn" href="/settings/ai">AI Integrations</Link></div>
          <p className="text-xs text-mute">Selected AI writer: {data.ai.selected === "ollama" ? `Ollama, ${data.ai.model}` : data.ai.selected === "openai" ? `OpenAI, ${data.ai.model}` : data.ai.selected === "anthropic" ? `Anthropic, ${data.ai.model}` : data.ai.selected === "template" ? "Template" : "Invalid AI_PROVIDER value"}</p>
          <ul className="divide-y divide-line">
            {data.providers.map(p => <li key={p.id} className="flex justify-between gap-3 py-3 text-sm"><span className="min-w-0">{p.name}<span className="block break-words text-xs text-mute">{p.detail}</span></span><span className={`shrink-0 capitalize ${tone[p.state]}`}>{p.state}</span></li>)}
          </ul>
        </section>
        <form onSubmit={upload} className="card h-fit space-y-3">
          <h2 className="font-medium">Company assets: {data.assets.filter(a => a.source === "company").length}</h2>
          <input aria-label="Asset file" type="file" accept=".png,.jpg,.jpeg,.webp,.mp4,.mov,.webm" className="field" onChange={e => setFile(e.target.files?.[0])} />
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />The company may use this file in its videos</label>
          <button className="btn" disabled={!file}>Upload asset</button>
          <ul className="space-y-1 text-xs text-mute">{data.assets.filter(a => a.kind !== "audio").slice(0, 8).map(a => <li key={a.id} className="break-words">{a.label}, {a.source}, {a.width}×{a.height}</li>)}</ul>
        </form>
        <section className="card h-fit">
          <h2 className="font-medium">Spending this month</h2>
          <p className="mt-2 font-display text-3xl font-semibold tabular-nums">{money(data.costs.month)}</p>
          <p className="text-xs text-mute">{data.costs.budget > 0 ? `of a ${money(data.costs.budget)} budget, ${money(data.costs.maxVideo)} per video` : "No budget set, so paid calls are blocked."} Figures are estimates from list prices.</p>
          <ul className="mt-3 text-sm tabular-nums">{Object.entries(data.costs.byProvider).map(([k, v]) => <li key={k} className="flex justify-between py-1 capitalize"><span>{k}</span><span>{money(v)}</span></li>)}</ul>
          {data.costs.aiCalls.length > 0 && <ul className="mt-3 space-y-1 border-t border-line pt-3 text-xs text-mute">{data.costs.aiCalls.map(c => <li key={c.id} className="break-words">{c.task}, {c.model}, {c.inputTokens} in and {c.outputTokens} out, {c.ms !== undefined && `${(c.ms / 1000).toFixed(1)} s, `}{money(c.usd)}{!c.ok && `, failed: ${c.error}`}</li>)}</ul>}
        </section>
      </div>
    </>
  );
}
