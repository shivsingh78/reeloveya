"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, api, Empty, Label, Loading, Title } from "@/components/ui";
import type { EditProject } from "@/lib/edit/types";

export default function Editor() {
  const router = useRouter();
  const [projects, setProjects] = useState<EditProject[]>();
  const [language, setLanguage] = useState("hi");
  const [name, setName] = useState(""), [clients, setClients] = useState<{ id: string; name: string }[]>([]), [clientId, setClientId] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<EditProject[]>("/api/edit/projects").then(setProjects).catch(e => setMsg(e.message)); api("/api/edit/clients").then(setClients).catch(e => setMsg(e.message)); }, []);
  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg("");
    try { const p = await api<EditProject>("/api/edit/projects", { method: "POST", body: { name, language, clientId } }); router.push(`/editor/${p.id}`); }
    catch (err: any) { setMsg(err.message); setBusy(false); }
  }
  return (
    <>
      <Title title="AI Video Editor" sub="Upload your own footage, describe or attach a style, and get an edited preview. Originals are never changed."><div className="flex flex-wrap gap-2"><Link href="/editor/batches" className="btn">Many videos at once</Link><Link href="/editor/clients" className="btn">Clients and styles</Link></div></Title>
      <form onSubmit={create} className="card mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1"><Label text="Project name"><input className="field" value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></Label></div>
        <Label text="Spoken language"><select className="field" value={language} onChange={e => setLanguage(e.target.value)}><option value="hi">Hindi or Hinglish</option><option value="en">English</option><option value="">Detect automatically</option></select></Label>
        {clients.length > 0 && <Label text="Client"><select aria-label="Client" className="field" value={clientId} onChange={e => setClientId(e.target.value)}><option value="">None</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Label>}
        <p className="text-xs text-mute">Output: vertical 9:16 reel, 1080×1920.</p>
        <button className="btn btn-primary" disabled={busy}>Create project</button>
      </form>
      <div className="mb-3"><Alert>{msg}</Alert></div>
      {!projects ? <Loading /> : projects.length === 0 ? <Empty>No editing projects yet. Name one above to start.</Empty> : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.map(p => (
            <li key={p.id}><Link href={`/editor/${p.id}`} className="card block hover:border-accent">
              <h2 className="break-words font-medium">{p.name}</h2>
              {p.clientId && <p className="text-xs text-mute">{clients.find(c => c.id === p.clientId)?.name}</p>}
              <p className="mt-1 text-xs text-mute">{p.aspect}, updated {new Date(p.updatedAt).toLocaleString()}</p>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
