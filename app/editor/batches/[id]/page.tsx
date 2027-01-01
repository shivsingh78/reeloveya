"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { SceneSheet } from "@/components/editor/scenes-sheet";
import { Alert, api, Empty, Label, Loading, Title } from "@/components/ui";
import type { viewBatch } from "@/lib/edit/batch";

type View = Awaited<ReturnType<typeof viewBatch>>;
type Item = View["items"][number];
const STATUS: Record<string, string> = { uploading: "Waiting for its file", waiting: "Waiting", working: "Working", review: "Ready to approve", check: "Look closely", changed: "Changed in the editor", exported: "Exported", failed: "Failed", cancelled: "Stopped" };
const TONE: Record<string, string> = { review: "text-emerald-300 border-emerald-800", exported: "text-emerald-300 border-emerald-800", check: "text-amber-300 border-amber-800", changed: "text-amber-300 border-amber-800", failed: "text-rose-300 border-rose-900" };
const STEP: Record<string, string> = { analyze: "listening and measuring", plan: "cutting", compose: "choosing scenes", preview: "rendering the preview", revise: "changing", export: "rendering in HD" };
const FILTERS = [["all", "All"], ["look", "To look at"], ["work", "In work"], ["failed", "Failed"], ["exported", "Exported"]] as const;
const groupOf = (s: string) => ["review", "check", "changed"].includes(s) ? "look" : ["uploading", "waiting", "working"].includes(s) ? "work" : s === "exported" ? "exported" : "failed";
const span = (s: number) => s < 90 ? "about a minute" : s < 5400 ? `about ${Math.round(s / 60)} minutes` : `about ${(s / 3600).toFixed(1)} hours`;

function Card({ item: i, act, busy, picked, pick }: { item: Item; act: (body: object) => void; busy: boolean; picked: boolean; pick: (on: boolean) => void }) {
  const [text, setText] = useState(""), [keep, setKeep] = useState("video"), file = (job: string) => `/api/edit/projects/${i.projectId}/jobs/${job}/file`, still = i.status === "working" || i.status === "waiting";
  const ready = ["review", "check"].includes(i.status);
  return (
    <li className="card flex min-w-0 flex-col gap-3 text-sm" data-item={i.name} data-status={i.status}>
      <div className="flex items-start justify-between gap-2"><h2 className="min-w-0 break-words font-medium">{i.name}</h2><span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${TONE[i.status] ?? "border-line text-mute"}`}>{STATUS[i.status]}</span></div>
      <div className="mx-auto aspect-[9/16] w-full max-w-56 overflow-hidden rounded-lg bg-black">
        {i.preview ? <video key={i.preview.job} controls playsInline preload="metadata" className="h-full w-full" aria-label={`Preview of ${i.name}`} src={file(i.preview.job)} /> : <p className="flex h-full items-center justify-center p-4 text-center text-xs text-mute">{i.status === "failed" ? "No preview" : "The preview appears here"}</p>}
      </div>
      {still && <p role="status" className="text-xs text-mute">{i.status === "waiting" ? `Next: ${STEP[i.step]}` : i.progress || STEP[i.step]}</p>}
      {i.error && <p className="break-words text-xs text-rose-300">{i.error}</p>}
      {i.status === "changed" && <p className="text-xs text-amber-300">There is a newer version than the preview you see. Render it, then approve.</p>}
      {i.preview?.current && <p className="text-xs text-mute">{i.preview.seconds?.toFixed(1)} s, automatic check {i.preview.score} of 100{i.repaired ? ", repaired once" : ""}{i.fallback ? ". A model failed, so rules planned it" : ""}{i.usd ? `. AI cost $${i.usd.toFixed(3)}` : ""}</p>}
      {i.preview?.sheets && <SceneSheet url={`/api/edit/projects/${i.projectId}`} job={i.preview.job} sheets={i.preview.sheets} />}
      {i.findings.length > 0 && <details open={i.status === "check"}><summary className="cursor-pointer text-xs">{i.findings.length} {i.findings.length === 1 ? "thing" : "things"} to check</summary><ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-300">{i.findings.map((f, n) => <li key={n} className="break-words">{f.time.toFixed(1)} s: {f.evidence}</li>)}</ul></details>}
      {ready && <label className="flex items-center gap-2"><input type="checkbox" checked={picked} onChange={e => pick(e.target.checked)} />I have watched it, approve</label>}
      {i.exported && <a className="btn btn-primary" href={`${file(i.exported)}?download=1`}>Download HD video</a>}
      {i.version && !still && i.status !== "uploading" && <details><summary className="cursor-pointer text-xs">Correct this video</summary>
        <form className="mt-2 space-y-2" onSubmit={e => { e.preventDefault(); act({ action: "change", item: i.id, text, keep }); setText(""); }}>
          <textarea aria-label={`What should change in ${i.name}`} className="field" rows={2} maxLength={600} value={text} onChange={e => setText(e.target.value)} placeholder="Captions bigger, remove clip 2" />
          <Label text="Remember this for"><select aria-label="Remember this for" className="field" value={keep} onChange={e => setKeep(e.target.value)}><option value="video">This version only</option><option value="project">This video, also when planned again</option><option value="style">All future videos of this client</option></select></Label>
          <button className="btn w-full" disabled={busy || text.trim().length < 3}>Change and render again</button>
        </form></details>}
      <div className="mt-auto flex flex-wrap gap-2">
        <Link className="btn" href={`/editor/${i.projectId}`}>Open in editor</Link>
        {i.status === "changed" && <button className="btn" disabled={busy} onClick={() => act({ action: "render", item: i.id })}>Render preview</button>}
        {["failed", "cancelled"].includes(i.status) && <button className="btn" disabled={busy} onClick={() => act({ action: "retry", item: i.id })}>Try again</button>}
        {still && <button className="btn" disabled={busy} onClick={() => act({ action: "cancel", item: i.id })}>Stop</button>}
        {!still && i.version && <button className="btn" disabled={busy} onClick={() => act({ action: "restart", item: i.id })}>Plan again</button>}
      </div>
    </li>
  );
}

export default function BatchPage() {
  const { id } = useParams<{ id: string }>(), url = `/api/edit/batches/${id}`;
  const [b, setB] = useState<View>(), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [show, setShow] = useState<string>("all"), [sending, setSending] = useState(""), [picked, setPicked] = useState<Record<string, number>>({}), rights = useRef<HTMLInputElement>(null);
  const load = useCallback(() => api<View>(url).then(setB).catch(e => setMsg(e.message)), [url]);
  useEffect(() => { void load(); }, [load]);
  const moving = !!b?.open || !!sending;
  useEffect(() => { if (!moving) return; const t = setInterval(load, 2000); return () => clearInterval(t); }, [moving, load]);
  const act = async (body: object) => { setBusy(true); setMsg(""); try { const r = await api<View & { problems?: string[] }>(url, { method: "POST", body }); setB(r); if (r.problems?.length) setMsg(r.problems.join(" ")); } catch (e: any) { setMsg(e.message); } setBusy(false); };
  async function send(files: File[]) {
    setMsg("");
    const failed: string[] = [];
    for (const [n, f] of files.entries()) {
      setSending(`Copying ${n + 1} of ${files.length}: ${f.name}`);
      try {
        const item = await api(url, { method: "POST", body: { action: "add", name: f.name, key: `${f.name}|${f.size}|${f.lastModified}` } });
        const r = await fetch(`/api/edit/upload/${item.projectId}?${new URLSearchParams({ name: f.name, role: "raw", rights: "yes" })}`, { method: "POST", headers: { "x-reeloveya-upload": "1", "Content-Type": "application/octet-stream" }, body: f });
        const said = await r.json().catch(() => ({}));
        if (!r.ok && !/already in the project/.test(said.error ?? "")) { failed.push(`${f.name}: ${said.error ?? r.status}`); await api(url, { method: "POST", body: { action: "remove", item: item.id } }); }
      } catch (e: any) { failed.push(`${f.name}: ${e.message}`); }
      await load();
    }
    setSending(""); if (failed.length) setMsg(failed.join(" "));
  }
  if (!b) return <Loading error={msg} />;
  const chosen = b.items.filter(i => picked[i.id] === i.version && ["review", "check"].includes(i.status)), ready = b.items.filter(i => i.status === "review"), failed = b.items.filter(i => i.status === "failed");
  const shown = b.items.filter(i => show === "all" || groupOf(i.status) === show), finished = b.items.filter(i => ["review", "check", "changed", "exported"].includes(i.status)).length;
  return (
    <>
      <Title title={b.name} sub={[b.client, `${b.items.length} ${b.items.length === 1 ? "video" : "videos"}`, b.parallel > 1 ? `${b.parallel} at a time` : "one at a time"].filter(Boolean).join(", ")}><Link href="/editor/batches" className="btn">All batches</Link></Title>
      <div className="mb-3"><Alert>{msg}</Alert></div>
      {b.status !== "cancelled" && <section className="card mb-4 space-y-2 text-sm">
        <label className="flex items-start gap-2"><input ref={rights} type="checkbox" className="mt-1" onChange={() => setMsg("")} />I have the right to use these videos.</label>
        <input type="file" multiple accept=".mp4,.mov,.webm" className="field" aria-label="Add videos" disabled={!!sending} onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (!files.length) return; if (!rights.current?.checked) { setMsg("Confirm you have the right to use these videos first."); return; } void send(files); }} />
        {sending && <p role="status" className="text-mute">{sending}</p>}
      </section>}
      {b.items.length > 0 && <section className="card mb-4 space-y-3 text-sm">
        <div className="h-2 overflow-hidden rounded-full bg-raise" role="progressbar" aria-label="Videos finished" aria-valuemin={0} aria-valuemax={b.items.length} aria-valuenow={finished}><div className="h-full bg-indigo" style={{ width: `${(finished / b.items.length) * 100}%` }} /></div>
        <p role="status">{finished} of {b.items.length} finished.{" "}{b.status === "paused" ? "Paused. A step that had begun is completed." : b.status === "cancelled" ? "Stopped." : b.waitingFor ? `${b.waitingFor}.` : b.open ? b.secondsLeft !== undefined ? `Work left: ${span(b.secondsLeft)}, going by earlier videos on this computer.` : "The time left is known after the first video." : ""}</p>
        <div className="flex flex-wrap gap-2">
          {b.status === "open" && b.open > 0 && <button className="btn" disabled={busy} onClick={() => act({ action: "pause" })}>Pause</button>}
          {b.status === "paused" && <button className="btn btn-primary" disabled={busy} onClick={() => act({ action: "resume" })}>Go on</button>}
          {b.open > 0 && <button className="btn" disabled={busy} onClick={() => act({ action: "cancel" })}>Stop all</button>}
          {failed.length > 0 && <button className="btn" disabled={busy} onClick={() => act({ action: "retry" })}>Try {failed.length} failed again</button>}
          {ready.length > 0 && <button className="btn" onClick={() => setPicked(Object.fromEntries(ready.map(i => [i.id, i.version!])))}>Select the {ready.length} without findings</button>}
          <button className="btn btn-primary" disabled={busy || !chosen.length} onClick={() => act({ action: "approve", items: chosen.map(i => ({ id: i.id, version: i.version })) })}>Approve and export {chosen.length || ""}</button>
        </div>
        <p className="text-xs text-mute">The automatic check measures; it does not see whether a graphic fits or a word is spelled right. Watch each video before you approve it.</p>
      </section>}
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show">{FILTERS.map(([k, t]) => <button key={k} aria-pressed={show === k} className={`btn ${show === k ? "border-indigo" : ""}`} onClick={() => setShow(k)}>{t} {k === "all" ? b.items.length : b.items.filter(i => groupOf(i.status) === k).length}</button>)}</div>
      {!shown.length ? <Empty>{b.items.length ? "None here." : "Add the videos of this batch above. Work begins with the first one."}</Empty>
        : <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{shown.map(i => <Card key={i.id} item={i} act={act} busy={busy} picked={picked[i.id] === i.version} pick={on => setPicked(p => { const q = { ...p }; if (on) q[i.id] = i.version!; else delete q[i.id]; return q; })} />)}</ul>}
    </>
  );
}
