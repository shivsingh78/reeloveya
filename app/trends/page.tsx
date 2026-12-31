"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, api, Badge, generatedBy, Label, Loading, Title, useData } from "@/components/ui";
import { ImportPanel } from "@/components/import-panel";
import { Watches } from "@/components/watches";

const blank = { url: "", topic: "", observation: "", views: "", likes: "", comments: "", followers: "" };

export default function Trends() {
  const { data, error, reload } = useData();
  const router = useRouter();
  const [f, setF] = useState(blank);
  const [file, setFile] = useState<File>();
  const [rights, setRights] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [topics, setTopics] = useState<Record<string, string>>({});
  const [analyzing, setAnalyzing] = useState("");
  if (!data) return <Loading error={error} />;
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setMsg(""); setBusy(true);
    const form = e.currentTarget;
    try {
      if (file) {
        const body = new FormData();
        body.set("file", file); body.set("topic", f.topic); body.set("observation", f.observation); body.set("rights", rights ? "yes" : "no");
        await api("/api/uploads", { method: "POST", body });
      } else {
        const { url, topic, observation, ...metrics } = f;
        await api("/api/insights", { method: "POST", body: { url, topic, observation, metrics } });
      }
      setF(blank); setFile(undefined); setRights(false); form.reset(); await reload();
    } catch (err: any) { setMsg(err.message); }
    setBusy(false);
  }

  async function generate(topic: string, insightId: string) {
    setMsg("");
    try {
      const s = await api("/api/scripts", { method: "POST", body: { topic, insightId, language: "english", duration: 15, provider: writeWithAi ? "ai" : "template" } });
      router.push(`/studio/${s.id}`);
    } catch (err: any) { setMsg(err.message); }
  }

  const ai = data.ai.ready;
  // A selected local model is always tried, so its error is shown rather than a template.
  const writeWithAi = ai || data.ai.selected === "ollama";
  const generateLabel = writeWithAi || (data.ai.selected === "template" && data.mode === "demo") ? "Generate Script" : "Generate template script";
  async function analyze(insightId: string) {
    setMsg(""); setAnalyzing(insightId);
    try { await api(`/api/insights/${insightId}/analyze`, { method: "POST" }); await reload(); }
    catch (err: any) { setMsg(err.message); }
    setAnalyzing("");
  }

  return (
    <>
      <Title title="Discover Trends" sub="Import permitted public data with Apify, or add what you observed yourself." />
      <ImportPanel data={data} reload={reload} />
      <Watches data={data} reload={reload} />
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <form onSubmit={submit} className="card h-fit space-y-3">
          <h2 className="font-medium">Add an observation</h2>
          <Label text="Instagram Reel or profile URL (optional)"><input className="field" value={f.url} onChange={set("url")} placeholder="https://www.instagram.com/reel/…" disabled={!!file} /></Label>
          <Label text="Topic"><input className="field" value={f.topic} onChange={set("topic")} required maxLength={100} /></Label>
          <Label text="Opening line or observation"><textarea className="field" rows={3} value={f.observation} onChange={set("observation")} maxLength={500} /></Label>
          <fieldset className="grid grid-cols-2 gap-2" disabled={!!file}>
            <legend className="mb-1 text-xs font-medium text-mute">Metrics you can see (all four, or none)</legend>
            {(["views", "likes", "comments", "followers"] as const).map(k => (
              <input key={k} aria-label={k} placeholder={k} type="number" min={0} className="field" value={f[k]} onChange={set(k)} />
            ))}
          </fieldset>
          <Label text="Or upload your own video (MP4, MOV, WebM, max 50 MB)"><input type="file" accept=".mp4,.mov,.webm" className="field" onChange={e => setFile(e.target.files?.[0])} /></Label>
          {file && <label className="flex gap-2 text-sm"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />I have the right to use this video</label>}
          <Alert>{msg}</Alert>
          <button className="btn btn-primary w-full" disabled={busy}>{busy ? "Analyzing…" : "Analyze"}</button>
        </form>
        <ul className="card h-fit divide-y divide-line !py-0">
          {data.insights.map(i => (
            <li key={i.id} className="py-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-words font-medium">{i.topic}</h3>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Badge tone={i.origin === "demo" || i.imported?.synthetic ? "demo" : undefined}>{i.imported ? (i.imported.synthetic ? "Synthetic Apify test data" : `Collected by Apify ${new Date(i.imported.collectedAt).toLocaleDateString()}`) : i.origin === "demo" ? "Synthetic demo data" : i.origin === "upload" ? `Your upload, ${i.uploadInfo}` : "Manual entry"}</Badge>
                    {i.sourceUrl && <a className="text-xs text-accent underline" href={i.sourceUrl} target="_blank" rel="noreferrer">{i.imported ? "source Reel" : `${i.sourceKind} link (not fetched)`}</a>}
                  </div>
                </div>
                <div className="w-24 shrink-0 text-right"><p className="font-display text-3xl font-semibold tabular-nums">{i.score ?? "–"}</p><p className="text-xs text-mute">{i.score !== null ? "trend score" : i.metrics ? "insufficient data" : "no metrics"}</p>{i.score !== null && <div className="mt-1 h-1 rounded bg-raise" aria-hidden><div className="h-1 rounded bg-accent" style={{ width: `${i.score}%` }} /></div>}</div>
              </div>
              {i.observation && <p className="mt-3 break-words text-sm">“{i.observation}”</p>}
              {i.metrics && <p className="mt-2 text-xs tabular-nums text-mute">{(["views", "likes", "comments", "followers"] as const).map(k => `${i.metrics![k]?.toLocaleString() ?? "unknown"} ${k}`).join(", ")}</p>}
              {i.imported && <p className="mt-1 text-xs text-mute">@{i.imported.owner}{i.imported.postedAt && `, posted ${new Date(i.imported.postedAt).toLocaleDateString()}`}{i.imported.missing.length > 0 && `. No score: ${i.imported.missing.join(" and ")} not available.`}</p>}
              <p className="mt-2 text-sm text-mute"><span className="text-fg">Hook (rule-based):</span> {i.hookAnalysis}</p>
              <p className="mt-2 text-sm text-mute"><span className="text-fg">Opportunities:</span> {i.opportunities.join("; ")}</p>
              {i.analysis && <div className="mt-2 space-y-1 text-sm text-mute">
                <p><span className="text-fg">AI analysis:</span> {i.analysis.category}, {i.analysis.hookType}. {i.analysis.pattern} Audience: {i.analysis.audience}.</p>
                <p><span className="text-fg">Original angles:</span> {i.analysis.opportunities.join("; ")}</p>
                {i.analysis.source && <p className="text-xs">{generatedBy(i.analysis.source, i.analysis.model, i.analysis.ms ?? 0, data.costs.aiCalls.find(c => c.task === "analyze" && c.model === i.analysis!.model)?.usd ?? 0)}</p>}</div>}
              {(data.snapshotCounts[i.id] ?? 0) > 1 && <p className="mt-1 text-xs text-mute">{data.snapshotCounts[i.id]} metric snapshots saved</p>}
              {ai && !i.analysis && <button className="btn mr-2 mt-3" disabled={!!analyzing} onClick={() => analyze(i.id)}>{analyzing === i.id ? "Analyzing…" : "Analyze with AI"}</button>}
              {i.imported ? (
                // Ask for the user's own topic so another creator's caption is never copied into a script.
                <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={e => { e.preventDefault(); generate(topics[i.id], i.id); }}>
                  <input aria-label={`Your topic, inspired by ${i.topic}`} className="field" required maxLength={100} placeholder="Your own topic, inspired by this" value={topics[i.id] ?? ""} onChange={e => setTopics({ ...topics, [i.id]: e.target.value })} />
                  <button className="btn shrink-0">{generateLabel}</button>
                </form>
              ) : <button className="btn mt-3" onClick={() => generate(i.topic, i.id)}>{generateLabel}</button>}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
