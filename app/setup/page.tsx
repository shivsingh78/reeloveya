"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert, api, Loading, Title } from "@/components/ui";
import { desktop } from "@/components/desktop";
import type { setupState } from "@/lib/desktop/setup";

type State = Awaited<ReturnType<typeof setupState>>;
const size = (n: number) => n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`;
const TONE = { ok: ["Ready", "text-emerald-300"], warn: ["Check", "text-amber-300"], bad: ["Problem", "text-rose-300"] } as const;

export default function Setup() {
  const router = useRouter(), [s, setS] = useState<State>(), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [pc, setPc] = useState<{ version: string; gpu: string; hardware: boolean }>();
  const load = useCallback(() => api<State>("/api/desktop/setup").then(setS).catch(e => setMsg(e.message)), []);
  useEffect(() => { void load(); void desktop()?.info().then(setPc); }, [load]);
  const running = s?.speech.fetching?.running;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => api("/api/desktop/setup?progress").then(({ fetching }) => { if (fetching?.running) setS(x => x && { ...x, speech: { ...x.speech, fetching } }); else void load(); }).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [running, load]);
  const act = async (body: object) => { setBusy(true); setMsg(""); try { setS(await api<State>("/api/desktop/setup", { method: "POST", body })); setBusy(false); return true; } catch (e: any) { setMsg(e.message); setBusy(false); return false; } };
  if (!s) return <Loading error={msg} />;
  const f = s.speech.fetching, stuck = s.rows.some(r => r.state === "bad");
  return (
    <>
      <Title title={s.done ? "Setup" : "Welcome to Reeloveya"} sub="A look at this computer, and two choices you can change at any time." />
      <div className="mb-3"><Alert>{msg}</Alert></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 text-sm" aria-label="This computer">
          <h2 className="font-medium">1. This computer</h2>
          <ul className="space-y-2">{s.rows.map(r => <li key={r.id} data-check={r.id} data-state={r.state} className="flex gap-3"><span className={`w-16 shrink-0 ${TONE[r.state][1]}`}>{TONE[r.state][0]}</span><span className="min-w-0 break-words">{r.title}<span className="block text-xs text-mute">{r.detail}</span></span></li>)}
            {pc && <li className="flex gap-3"><span className="w-16 shrink-0 text-mute">Info</span><span>Graphics<span className="block text-xs text-mute">{pc.gpu}. {pc.hardware ? "It speeds up this window." : "Not used by this window."} Videos are rendered by the processor.</span></span></li>}</ul>
          <div className="flex flex-wrap gap-2"><button className="btn" disabled={busy} onClick={load}>Look again</button>
            {desktop() && <button className="btn" disabled={busy} onClick={async () => { const r = await desktop()!.chooseWorkspace(); if (r.error) setMsg(r.error); }}>Keep work elsewhere</button>}
            {desktop() && <button className="btn" onClick={() => void desktop()!.openLogs()}>Open the log folder</button>}</div>
          <p className="text-xs text-mute">Another work folder starts empty or opens the work already in it. What you have now stays where it is. Removing the app never removes your work.</p>
        </section>
        <section className="card space-y-3 text-sm" aria-label="Speech recognition">
          <h2 className="font-medium">2. Speech recognition (optional)</h2>
          <p className="text-mute">Needed for captions and for cutting by what is said. It runs on this computer; your recordings are not sent anywhere. Without it you can still cut and add text by hand.</p>
          <ul className="space-y-2">{s.speech.models.map(m => (
            <li key={m.id} data-model={m.id} className="rounded-lg border border-line p-3">
              <p className="font-medium">{m.title} <span className="font-normal text-mute">{size(m.bytes)}{m.chosen ? ", in use" : m.installed ? ", downloaded" : ""}</span></p>
              <p className="text-xs text-mute">{m.about} Uses about {m.memoryGb} GB of memory while it listens.{m.memoryGb * 3 > s.memoryGb ? " That is much for this computer." : ""} From {m.from}.</p>
              {f?.id === m.id && f.running ? <div className="mt-2"><div className="h-2 overflow-hidden rounded-full bg-raise" role="progressbar" aria-label={`Downloading ${m.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor((f.done / f.total) * 100)}><div className="h-full bg-indigo" style={{ width: `${(f.done / f.total) * 100}%` }} /></div><p className="mt-1 text-xs">{size(f.done)} of {size(f.total)} <button className="btn ml-2" onClick={() => act({ action: "stop" })}>Stop</button></p></div>
                : <div className="mt-2 flex flex-wrap gap-2">{!m.installed && <button className="btn" disabled={busy || running} onClick={() => act({ action: "fetch", model: m.id })}>Download {size(m.bytes)}</button>}{m.installed && !m.chosen && <button className="btn" disabled={busy} onClick={() => act({ action: "use", model: m.id })}>Use this one</button>}{m.installed && <button className="btn" disabled={busy || running} onClick={() => act({ action: "remove", model: m.id })}>Delete</button>}</div>}
              {f?.id === m.id && f.error && <p className="mt-1 text-xs text-amber-300">{f.error}</p>}
            </li>))}</ul>
          {desktop() && <button className="btn" disabled={busy} onClick={async () => { const p = await desktop()!.pickFolder("model"); if (p) await act({ action: "use", model: p }); }}>Use a model I already have</button>}
          {s.speech.chosen && !s.speech.models.some(m => m.chosen) && <p className="break-words text-xs">In use: {s.speech.chosen}</p>}
        </section>
        <section className="card space-y-3 text-sm lg:col-span-2" aria-label="AI">
          <h2 className="font-medium">3. AI help (optional)</h2>
          <p className="text-mute">{s.ai ? `${s.ai === "ollama" ? "Ollama, on this computer," : s.ai === "openai" ? "OpenAI" : "Anthropic"} is chosen.` : "No AI is chosen, so rules plan the scenes."} A service with your own key, a model on this computer, or an AI app you already use can help. Nothing is sent and nothing costs money until you allow it.</p>
          <div className="flex flex-wrap gap-2"><Link className="btn" href="/settings/ai">AI Integrations</Link>
            <button className="btn btn-primary" disabled={busy || stuck} onClick={async () => { if (await act({ action: "done" })) router.push("/editor"); }}>{s.done ? "Back to the editor" : "Start editing"}</button></div>
          {stuck && <p className="text-amber-300">Something above has to work first.</p>}
        </section>
      </div>
    </>
  );
}
