"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, api, Badge, Empty, Label, Loading, Title, useData } from "@/components/ui";

export default function Studio() {
  const { data, error } = useData();
  const router = useRouter();
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState("english");
  const [duration, setDuration] = useState(15);
  const [msg, setMsg] = useState("");
  const [writer, setWriter] = useState("");
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading error={error} />;
  const { ai } = data;
  const local = ai.selected === "ollama";
  const defaultWriter = local || (data.mode === "live" && ai.ready) ? "ai" : "template";

  async function create(e: React.FormEvent) {
    e.preventDefault(); setMsg(""); setBusy(true);
    const provider = writer || defaultWriter;
    try { const s = await api("/api/scripts", { method: "POST", body: { topic, language, duration, provider: provider === "template" ? "template" : "ai", strength: provider === "strong" ? "strong" : "standard" } }); router.push(`/studio/${s.id}`); }
    catch (err: any) { setMsg(err.message); setBusy(false); }
  }

  return (
    <>
      <Title title="Content Studio" sub="Scripts need approval before any video is rendered." />
      <form onSubmit={create} className="card mb-6 grid gap-3 sm:grid-cols-[1fr_9rem_8rem_auto] sm:items-end">
        <Label text="Topic"><input className="field" value={topic} onChange={e => setTopic(e.target.value)} required maxLength={100} placeholder="e.g. Instagram hooks for cafés" /></Label>
        <Label text="Language"><select className="field" value={language} onChange={e => setLanguage(e.target.value)}><option value="english">English</option><option value="hindi">Hindi</option><option value="hinglish">Hinglish</option></select></Label>
        <Label text="Duration"><select className="field" value={duration} onChange={e => setDuration(Number(e.target.value))}>{[10, 15, 30, 60].map(d => <option key={d} value={d}>{d} seconds</option>)}</select></Label>
        <button className="btn btn-primary" disabled={busy}>{busy ? "Drafting…" : "Draft script"}</button>
        <div className="sm:col-span-4">{data.mode === "live" || local
          ? <Label text="Written by"><select className="field sm:max-w-xs" value={writer || defaultWriter} onChange={e => setWriter(e.target.value)}>
              <option value="ai" disabled={!local && !ai.ready}>{local ? `Local model, ${ai.model}` : "AI model, economical"}</option>
              {!local && <option value="strong" disabled={!ai.ready}>AI model, stronger (costs more)</option>}
              <option value="template">Demo template (no AI)</option></select></Label>
          : <p className="text-xs text-mute">Scripts come from a demo template adapter, not an AI model. Edit them freely.</p>}
          {local && <p className={`mt-1 text-xs ${ai.ready ? "text-mute" : "text-amber-300"}`}>{ai.ready ? "Runs on this computer at no external cost. It can take a few minutes." : ai.detail}</p>}<Alert>{msg}</Alert></div>
      </form>
      {data.scripts.length === 0 ? <Empty>No scripts yet.</Empty> : (
        <ul className="space-y-2">
          {data.scripts.map(s => (
            <li key={s.id}><Link href={`/studio/${s.id}`} className="card flex items-center justify-between gap-3 hover:border-accent">
              <span className="min-w-0"><span className="block truncate font-medium">{s.topic}</span>
                <span className="flex gap-3 text-xs capitalize text-mute"><span>Version {s.version}</span><span>{s.content.language}</span><span>{s.content.duration} sec</span></span></span>
              <Badge tone={s.status}>{s.status.replace("_", " ")}</Badge>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
