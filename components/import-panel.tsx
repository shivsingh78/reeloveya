"use client";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, api, Label, type State } from "@/components/ui";

const tone = { running: "text-amber-300", completed: "text-emerald-300", insufficient: "text-amber-300", failed: "text-rose-300" };
const heading = { running: "Importing", completed: "Imported", insufficient: "Insufficient data", failed: "Import failed" };

export function ImportPanel({ data, reload }: { data: State; reload: () => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [msg, setMsg] = useState("");
  const [sending, setSending] = useState(false);
  const { apify } = data;
  const job = data.imports[0];
  const running = sending || job?.status === "running";

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(""); setSending(true);
    try { await api("/api/imports", { method: "POST", body: { url } }); setUrl(""); await reload(); }
    catch (err: any) { setMsg(err.message); }
    setSending(false);
  }

  if (apify.mode === "off") return (
    <section className="card mb-4 text-sm">
      <h2 className="font-medium">Import from Instagram</h2>
      <p className="mt-1 text-mute">{apify.problem || "Apify import is off."} Add observations manually below.</p>
    </section>
  );
  return (
    <form onSubmit={submit} className="card mb-4 space-y-3">
      <h2 className="font-medium">Import from Instagram with Apify</h2>
      <p className={`text-xs ${apify.mode === "synthetic" ? "text-amber-200" : "text-mute"}`}>
        {apify.mode === "synthetic"
          ? "Synthetic test mode: responses are made up, nothing contacts Instagram or Apify, and nothing is charged."
          : `Live, paid collection. Only import accounts the company is authorized to collect. Spent this month: $${apify.monthSpentUsd.toFixed(4)} of $${apify.monthlyUsd}. Up to ${apify.maxPosts} Reels per profile.`}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1"><Label text="Public profile or Reel URL to import"><input className="field" value={url} onChange={e => setUrl(e.target.value)} required placeholder="https://www.instagram.com/…" /></Label></div>
        <button className="btn btn-primary" disabled={running}>{running && <Loader2 size={16} className="animate-spin" aria-hidden />}{running ? "Importing…" : "Import"}</button>
      </div>
      <Alert>{msg}</Alert>
      {job && !msg && <p role="status" className="text-sm"><span className={`font-medium ${tone[job.status]}`}>{heading[job.status]}.</span> <span className="text-mute">{job.message}{job.synthetic ? " (synthetic)" : ""}</span></p>}
    </form>
  );
}
