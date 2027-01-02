"use client";
import { SPOKEN } from "@/lib/edit/languages";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, api, Empty, Label, Loading, Title } from "@/components/ui";

interface Row { id: string; name: string; status: string; createdAt: string; client?: string; total: number; open: number; toReview: number; failed: number; exported: number }
interface Data { batches: Row[]; ai: string; cloud: { provider: "openai" | "anthropic"; problem: string } | null }

export default function Batches() {
  const router = useRouter(), [d, setD] = useState<Data>(), [clients, setClients] = useState<{ id: string; name: string }[]>([]), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { api<Data>("/api/edit/batches").then(setD).catch(e => setMsg(e.message)); api("/api/edit/clients").then(setClients).catch(e => setMsg(e.message)); }, []);
  const company = d?.cloud?.provider === "openai" ? "OpenAI" : "Anthropic";
  return (
    <>
      <Title title="Many videos at once" sub="Each video is cut, captioned, rendered and checked by itself. You then look at the results, correct what you like and approve."><Link href="/editor" className="btn">All projects</Link></Title>
      <div className="mb-3"><Alert>{msg}</Alert></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <form className="card space-y-3" onSubmit={async e => {
          e.preventDefault(); setBusy(true); setMsg("");
          try { const b = await api("/api/edit/batches", { method: "POST", body: Object.fromEntries(new FormData(e.currentTarget)) }); router.push(`/editor/batches/${b.id}`); } catch (x: any) { setMsg(x.message); setBusy(false); }
        }}>
          <h2 className="font-medium">New batch</h2>
          <Label text="Name"><input name="name" className="field" maxLength={80} required /></Label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Label text="Client"><select name="clientId" aria-label="Client" className="field"><option value="">None</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Label>
            <Label text="Spoken language"><select name="language" aria-label="Spoken language" className="field">{[...SPOKEN].sort((a, b) => Number(b.id === "hi-en") - Number(a.id === "hi-en")).map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></Label>
            <Label text="Target length in seconds"><input name="targetSec" type="number" min={5} max={600} className="field" placeholder="Keep all" /></Label>
            <Label text="Brand name on screen"><input name="brand" className="field" maxLength={40} placeholder="None" /></Label>
          </div>
          <Label text="About the business and the audience"><textarea name="context" className="field" rows={2} maxLength={600} /></Label>
          <Label text="Editing instructions for all of them"><textarea name="instructions" className="field" rows={2} maxLength={600} placeholder="Fast pace, big captions at the bottom" /></Label>
          {d?.cloud && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="cloud" value={d.cloud.provider} className="mt-1" disabled={!!d.cloud.problem} />
            <span>Let {company} plan these videos<span className="block text-xs text-mute">{d.cloud.problem ? `Not ready: ${d.cloud.problem}. Rules are used.` : `Sends the words, the brief and names of pictures of every video in this batch. Never video, sound or stills. Each request is paid from the budget. Without it, rules are used.`}</span></span></label>}
          {d?.ai === "ollama" && <p className="text-xs text-mute">Scenes are planned by the model on this computer. Nothing is sent out.</p>}
          {d?.ai === "template" && <p className="text-xs text-mute">No AI is chosen, so rules plan the scenes. Choose one under Settings, AI Integrations.</p>}
          <p className="text-xs text-mute">A batch goes on without stopping at the rough cut. Nothing is exported until you approve that video.</p>
          <button className="btn btn-primary w-full" disabled={busy}>Create batch</button>
        </form>
        <div>
          {!d ? <Loading /> : !d.batches.length ? <Empty>No batches yet.</Empty> : <ul className="space-y-3">{d.batches.map(b => (
            <li key={b.id}><Link href={`/editor/batches/${b.id}`} className="card block hover:border-accent"><h2 className="break-words font-medium">{b.name}</h2>
              <p className="mt-1 text-xs text-mute">{[b.client, `${b.total} ${b.total === 1 ? "video" : "videos"}`, b.status === "paused" ? "paused" : b.open ? `${b.open} in work` : "", b.toReview ? `${b.toReview} to look at` : "", b.exported ? `${b.exported} exported` : "", b.failed ? `${b.failed} failed` : ""].filter(Boolean).join(", ")}</p></Link></li>
          ))}</ul>}
        </div>
      </div>
    </>
  );
}
