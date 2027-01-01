"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PlanSummary } from "@/lib/edit/types";

/** Asking for changes in words, with everything that was asked and done so far. Each answer is a version that can be opened. */
export function Assistant({ versions, shown, maker, working, step, rough, can, client, num, onSend, onCancel, onOpen, children }: {
  versions: PlanSummary[]; shown?: number; maker: (p: PlanSummary) => string; working: boolean; step: string; rough: boolean; can: boolean; client: boolean; num: string;
  onSend: (text: string, keep: string) => Promise<boolean>; onCancel: () => void; onOpen: (v: number) => void; children?: React.ReactNode;
}) {
  const [text, setText] = useState(""), [keep, setKeep] = useState("video"), [asked, setAsked] = useState(""), end = useRef<HTMLDivElement>(null);
  const newest = versions[0]?.version;
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [newest, working, asked]);
  const send = async (e?: React.FormEvent) => { e?.preventDefault(); const t = text.trim(); if (!can || t.length < 3) return; setAsked(t); if (await onSend(t, keep)) { setText(""); setKeep("video"); } setAsked(""); };
  const ideas = rough ? ["Make it 30 seconds", "Remove long pauses"] : [`Add a visual to scene ${num}`, "Captions bigger", "Add a crossfade between scenes"];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="log" aria-label="Conversation" className="min-h-40 flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {[...versions].reverse().map(p => (
          <div key={p.id} className="space-y-1.5">
            {p.feedback && <p className="ml-8 w-fit max-w-full break-words rounded-lg rounded-br-sm bg-indigo/35 px-3 py-2">{p.feedback}</p>}
            <button type="button" aria-pressed={p.version === shown} onClick={() => onOpen(p.version)} className={`block w-full rounded-lg border px-3 py-2 text-left ${p.version === shown ? "border-accent" : "border-line hover:border-mute"}`}>
              <span className="block break-words">{p.changes?.join(". ") || p.planner.note}</span>
              <span className="text-xs text-mute">Version {p.version}, by {maker(p)}{p.stage === "rough" ? ", rough cut" : ""}</span>
            </button>
          </div>
        ))}
        {asked && <p className="ml-8 w-fit max-w-full break-words rounded-lg rounded-br-sm bg-indigo/35 px-3 py-2">{asked}</p>}
        {working && <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-800/60 px-3 py-2"><span className="min-w-0 break-words text-amber-200">{step}</span><button type="button" className="tool shrink-0 border border-line" onClick={onCancel}>Stop</button></div>}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="shrink-0 space-y-2 border-t border-line p-3">
        <h2 className="text-[13px] font-medium">What should change?</h2>
        <div className="flex flex-wrap gap-1">{ideas.map(i => <button key={i} type="button" className="chip" disabled={!can} onClick={() => setText(i)}>{i}</button>)}</div>
        <textarea className="field" rows={3} maxLength={600} aria-label="Feedback on this version" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send(); }} placeholder={rough ? "Cut the first 4 seconds, remove clip 2, make it 30 seconds" : "Captions bigger, keep speaker full screen in scene 5, hook \"…\""} />
        <div className="flex gap-2">
          <select aria-label="Remember this for" className="field min-w-0 flex-1" value={keep} onChange={e => setKeep(e.target.value)}><option value="video">This version only</option><option value="project">This project, also when it is planned again</option>{client && <option value="style">All future videos of this client</option>}</select>
          <button className="btn btn-primary" disabled={!can || text.trim().length < 3}>Apply changes</button>
        </div>
        <p className="text-xs text-mute">Known requests are applied by rules, without a model. Others go to the model chosen under <Link className="underline" href="/settings/ai">AI Integrations</Link>.</p>
      </form>
      {children && <div className="shrink-0 space-y-2 px-3 pb-3">{children}</div>}
    </div>
  );
}
