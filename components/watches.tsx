"use client";
import { useState } from "react";
import { Alert, api, type State } from "@/components/ui";

export function Watches({ data, reload }: { data: State; reload: () => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [hours, setHours] = useState(24);
  const [msg, setMsg] = useState("");
  if (data.apify.mode === "off") return null;
  const approver = data.me.role === "approver";
  const work = async (fn: () => Promise<unknown>) => { setMsg(""); try { await fn(); await reload(); } catch (e: any) { setMsg(e.message); } };
  return (
    <details className="card mb-4 text-sm">
      <summary className="cursor-pointer font-medium">Monitored profiles: {data.watches.length}</summary>
      <p className="mt-2 text-xs text-mute">Each run imports again and saves a metrics snapshot, within the same spending limits. Runs only while the server is running.</p>
      <ul className="mt-2 divide-y divide-line">
        {data.watches.map(w => <li key={w.id} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0 break-words">{w.url}<span className="block text-xs text-mute">Every {w.intervalHours} hours. {w.lastRunAt ? `Last run ${new Date(w.lastRunAt).toLocaleString()}: ${w.lastMessage}` : "Not run yet"}</span></span>
          {approver && <button className="btn shrink-0" onClick={() => work(() => api(`/api/watches/${w.id}`, { method: "DELETE" }))}>Stop</button>}
        </li>)}
      </ul>
      {approver && <form className="mt-2 flex flex-col gap-2 sm:flex-row" onSubmit={e => { e.preventDefault(); work(async () => { await api("/api/watches", { method: "POST", body: { url, intervalHours: hours } }); setUrl(""); }); }}>
        <input aria-label="Profile URL to monitor" className="field" required value={url} onChange={e => setUrl(e.target.value)} placeholder="https://www.instagram.com/handle/" />
        <select aria-label="How often" className="field sm:w-40" value={hours} onChange={e => setHours(Number(e.target.value))}><option value={6}>Every 6 hours</option><option value={12}>Every 12 hours</option><option value={24}>Daily</option><option value={168}>Weekly</option></select>
        <button className="btn shrink-0">Monitor</button>
      </form>}
      <Alert>{msg}</Alert>
    </details>
  );
}
