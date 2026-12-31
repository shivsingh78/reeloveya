"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, api, Badge, generatedBy, Label, Loading, Title, useData } from "@/components/ui";
import { beats } from "@/lib/timing";
import { ScenePicker } from "@/components/scene-picker";
import type { ScriptContent } from "@/lib/types";

export default function ScriptEditor() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useData();
  const router = useRouter();
  const script = data?.scripts.find(s => s.id === id);
  const [draft, setDraft] = useState<ScriptContent>();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Record<number, string>>({});
  useEffect(() => { if (script) setDraft(script.content);
  // Reset the editor only when a new version arrives, not on every poll.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [script?.version, script?.id]);
  if (!data) return <Loading error={error} />;
  if (!script) return <Alert>Script not found.</Alert>;
  if (!draft) return <Loading />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(script.content);
  const scene = (i: number, k: "narration" | "visual" | "onScreenText", v: string) =>
    setDraft({ ...draft, scenes: draft.scenes.map((s, n) => (n === i ? { ...s, [k]: v } : s)) });

  async function act(fn: () => Promise<unknown>) {
    setMsg(""); setBusy(true);
    try { await fn(); await reload(); } catch (e: any) { setMsg(e.message); await reload(); }
    setBusy(false);
  }
  const step = (action: string) => act(() => api(`/api/scripts/${id}/${action}`, { method: "POST", body: { version: script.version } }));
  const ai = data.ai.ready;
  const sarvam = data.providers.find(p => p.id === "sarvam")?.state === "configured";
  const approver = data.me.role === "approver";
  const render = (quality: "preview" | "final") => act(async () => { await api(`/api/scripts/${id}/render`, { method: "POST", body: { quality } }); router.push("/projects"); });
  const assetOf = (k: "hookAssetId" | "ctaAssetId") => (assetId?: string) => setDraft({ ...draft, [k]: assetId });
  const narrate = (file?: File) => act(async () => {
    const body = new FormData(); if (file) body.set("file", file);
    await api(`/api/scripts/${id}/narration`, file ? { method: "POST", body } : { method: "DELETE" });
  });

  return (
    <>
      <Title title={script.topic} sub={`Version ${script.version}, written by: ${script.provider}`}><Badge tone={script.status}>{script.status.replace("_", " ")}</Badge></Title>
      {script.generation && <p className="-mt-4 mb-4 text-xs text-mute">{generatedBy(script.generation.source, script.generation.model, script.generation.ms, script.generation.usd)}</p>}
      <section className="card mb-4">
        <h2 className="mb-3 font-medium">Storyboard preview, {draft.duration} seconds</h2>
        <ol className="flex gap-1 overflow-x-auto pb-1">
          {beats(draft).map((b, i) => (
            <li key={i} className="min-w-24" style={{ flex: `${b.duration} 1 0` }}>
              <div className={`h-32 overflow-hidden rounded-md border bg-bg p-2 ${b.kind === "scene" ? "border-line" : "border-accent/60"}`}>
                <span className="line-clamp-5 break-words font-display text-xs font-semibold leading-snug">{b.title}</span>
              </div>
              <p className="mt-1 border-l border-mute pl-1 text-[11px] tabular-nums text-mute">{b.start.toFixed(1)}s</p>
            </li>
          ))}
        </ol>
      </section>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-3">
          <div className="card grid gap-3 sm:grid-cols-2">
            <Label text="Language (changing it does not translate the text)"><select className="field" value={draft.language} onChange={e => setDraft({ ...draft, language: e.target.value as ScriptContent["language"] })}><option value="english">English</option><option value="hindi">Hindi</option><option value="hinglish">Hinglish</option></select></Label>
            <Label text="Duration"><select className="field" value={draft.duration} onChange={e => setDraft({ ...draft, duration: Number(e.target.value) })}>{[10, 15, 30, 60].map(d => <option key={d} value={d}>{d} seconds</option>)}</select></Label>
            <div className="sm:col-span-2"><Label text="Hook"><input className="field" value={draft.hook} maxLength={120} onChange={e => setDraft({ ...draft, hook: e.target.value })} /></Label></div>
            <div className="sm:col-span-2"><ScenePicker label="Hook background" value={draft.hookAssetId} query={script.topic} data={data} reload={reload} onChange={assetOf("hookAssetId")} /></div>
          </div>
          {draft.scenes.map((s, i) => (
            <fieldset key={i} className="card space-y-3">
              <legend className="sr-only">Scene {i + 1}</legend>
              <p className="text-sm font-medium">Scene {i + 1}</p>
              <Label text="On-screen text"><input className="field" value={s.onScreenText} maxLength={60} onChange={e => scene(i, "onScreenText", e.target.value)} /></Label>
              <Label text="Narration"><textarea className="field" rows={2} value={s.narration} maxLength={160} onChange={e => scene(i, "narration", e.target.value)} /></Label>
              <Label text="Scene description (planning note)"><input className="field" value={s.visual} maxLength={200} onChange={e => scene(i, "visual", e.target.value)} /></Label>
              <ScenePicker label={`Scene ${i + 1} background`} value={s.assetId} query={s.stockQuery || script.topic} data={data} reload={reload}
                onChange={assetId => setDraft({ ...draft, scenes: draft.scenes.map((x, n) => (n === i ? { ...x, assetId } : x)) })} />
              {ai && <div className="flex flex-col gap-2 sm:flex-row">
                <input aria-label={`Rewrite instruction for scene ${i + 1}`} className="field" maxLength={200} placeholder="Optional instruction, e.g. make it shorter" value={notes[i] ?? ""} onChange={e => setNotes({ ...notes, [i]: e.target.value })} />
                <button type="button" className="btn shrink-0" disabled={dirty || busy} onClick={() => act(() => api(`/api/scripts/${id}/scenes/${i}`, { method: "POST", body: { instruction: notes[i] } }))}>Rewrite with AI</button>
              </div>}
            </fieldset>
          ))}
          <div className="card"><Label text="Call to action"><input className="field" value={draft.cta} maxLength={80} onChange={e => setDraft({ ...draft, cta: e.target.value })} /></Label>
            <div className="mt-3"><ScenePicker label="End card background" value={draft.ctaAssetId} query={script.topic} data={data} reload={reload} onChange={assetOf("ctaAssetId")} /></div></div>
        </div>

        <aside className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:h-fit">
          <div className="card space-y-3">
            <h2 className="font-medium">Approval</h2>
            {dirty && <p className="text-sm text-amber-300">Unsaved changes. Saving creates a new version that needs approval.</p>}
            <button className="btn w-full" disabled={!dirty || busy} onClick={() => act(() => api(`/api/scripts/${id}`, { method: "PUT", body: { ...draft, version: script.version } }))}>Save changes</button>
            {script.status === "DRAFT" && <button className="btn btn-primary w-full" disabled={dirty || busy} onClick={() => step("submit")}>Submit for review</button>}
            {script.status === "IN_REVIEW" && <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-primary" disabled={dirty || busy || !approver} onClick={() => step("approve")}>Approve</button>
              <button className="btn" disabled={dirty || busy || !approver} onClick={() => step("reject")}>Reject</button></div>}
            {script.status === "IN_REVIEW" && !approver && <p className="text-sm text-mute">Waiting for an approver.</p>}
            {script.status === "REJECTED" && <p className="text-sm text-mute">Rejected. Edit and save to start a new draft.</p>}
            {script.status === "APPROVED" && <div className="space-y-2">
              <button className="btn btn-primary w-full" disabled={dirty || busy} onClick={() => render("final")}>Generate video</button>
              <button className="btn w-full" disabled={dirty || busy} onClick={() => render("preview")}>Quick preview, 540p</button></div>}
            <Alert>{msg}</Alert>
            <Link href="/projects" className="block text-center text-sm text-accent">View video projects</Link>
          </div>
          <div className="card space-y-2">
            <h2 className="font-medium">Narration</h2>
            <p className="text-xs text-mute">{sarvam
              ? "Sarvam reads the approved text when you generate the video, and each part is timed to its audio. Your own recording replaces it."
              : "No voice provider is configured. Renders are silent unless you upload your own recording. It plays from the start and is cut at the video length."}</p>
            {script.content.narrationFile
              ? <p className="text-sm">{script.content.narrationName} <button className="ml-2 text-accent underline" disabled={busy || dirty} onClick={() => narrate()}>Remove</button></p>
              : <input aria-label="Upload narration" type="file" accept=".mp3,.wav,.m4a" className="field" disabled={busy || dirty} onChange={e => e.target.files?.[0] && narrate(e.target.files[0])} />}
            {sarvam && !script.content.narrationFile && script.status === "APPROVED" && <ul className="divide-y divide-line">
              {beats(script.content).map((b, i) => <li key={i} className="flex items-center justify-between gap-2 py-1 text-xs"><span className="min-w-0 truncate">{b.spoken}</span>
                <button className="shrink-0 text-accent underline" disabled={busy || dirty} onClick={() => act(() => api(`/api/scripts/${id}/voice/${i}`, { method: "POST" }))}>Redo voice</button></li>)}
            </ul>}
          </div>
        </aside>
      </div>
    </>
  );
}
