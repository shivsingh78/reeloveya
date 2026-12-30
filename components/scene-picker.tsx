"use client";
import { useState } from "react";
import { Alert, api, type State } from "@/components/ui";
import type { Candidate } from "@/lib/stock/pexels";

/** Chooses a scene background: motion graphics (default), a company asset or a Pexels result. */
export function ScenePicker({ label, value, query, data, reload, onChange }: { label: string; value?: string; query: string; data: State; reload: () => Promise<void>; onChange: (id?: string) => void }) {
  const [found, setFound] = useState<Omit<Candidate, "download">[]>();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const pexels = data.providers.find(p => p.id === "pexels")?.state === "configured";
  const assets = data.assets.filter(a => a.kind !== "audio");
  const selected = assets.find(a => a.id === value);
  const work = async (fn: () => Promise<void>) => { setMsg(""); setBusy(true); try { await fn(); } catch (e: any) { setMsg(e.message); } setBusy(false); };

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <select aria-label={label} className="field" value={value ?? ""} onChange={e => onChange(e.target.value || undefined)}>
          <option value="">{label}: motion graphics</option>
          {assets.map(a => <option key={a.id} value={a.id}>{a.label} ({a.source})</option>)}
        </select>
        {pexels && <button type="button" className="btn shrink-0" disabled={busy} onClick={() => work(async () => setFound(await api(`/api/stock?kind=video&q=${encodeURIComponent(query)}`)))}>Search Pexels</button>}
      </div>
      {selected && <div className="flex items-center gap-3 text-xs text-mute">
        {selected.kind === "image"
          ? <img src={`/api/assets/${selected.id}/file`} alt="" className="h-20 w-12 rounded object-cover" />
          : <video src={`/api/assets/${selected.id}/file`} muted className="h-20 w-12 rounded object-cover" preload="metadata" />}
        <span className="min-w-0">{selected.license}{selected.sourceUrl && <> <a className="text-accent underline" href={selected.sourceUrl} target="_blank" rel="noreferrer">Source, {selected.author}</a></>}</span>
      </div>}
      {found && <div>
        <p className="mb-1 text-xs text-mute">{found.length ? "Choose a clip. " : "No suitable vertical clips. "}<a className="text-accent underline" href="https://www.pexels.com" target="_blank" rel="noreferrer">Videos provided by Pexels</a></p>
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {found.map(c => <li key={c.id} className="shrink-0">
            <button type="button" disabled={busy} className="block rounded border border-line hover:border-accent" onClick={() => work(async () => {
              const asset = await api("/api/assets", { method: "POST", body: { candidateId: c.id } });
              await reload(); onChange(asset.id); setFound(undefined);
            })}><img src={c.preview} alt={`Clip by ${c.author}`} className="h-32 w-20 rounded object-cover" /></button>
            <a className="block w-20 truncate text-[11px] text-mute underline" href={c.pageUrl} target="_blank" rel="noreferrer">{c.author}</a>
          </li>)}
        </ul>
      </div>}
      <Alert>{msg}</Alert>
    </div>
  );
}
