"use client";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, api, Badge, Label, Loading, Title } from "@/components/ui";
import { useLive } from "@/components/live";
import { TranscriptPanel } from "@/components/editor/transcript";
import { LanguagePanel } from "@/components/editor/language";
import { Editor } from "@/components/editor/editor";
import { SceneSheet } from "@/components/editor/scenes-sheet";
import { Assistant } from "@/components/editor/assistant";
import { Effects } from "@/components/editor/effects";
import { Library, type Here } from "@/components/editor/library";
import { opened } from "@/components/editor/projects";
import { ClientMemory } from "@/components/editor/client-memory";
import { place } from "@/lib/edit/timeline";
import type { EditJob, EditMedia, EditPlan, EditProject, EditReference, MediaAnalysis, PlanSummary } from "@/lib/edit/types";

interface Detail {
  project: EditProject; media: Omit<EditMedia, "file">[];
  analyses: (Omit<MediaAnalysis, "frames"> & { frames: { t: number }[] })[];
  references: EditReference[]; /** the newest version whole, earlier ones by name */ plans: [EditPlan, ...PlanSummary[]] | []; jobs: EditJob[];
  observations: { id: string; topic: string; analysed: boolean }[];
  capabilities: Record<"transcription" | "visual", { available: boolean; detail: string }> & { cloud: { provider: "openai" | "anthropic" | null; problem: string } };
  limits: { maxFileMb: number; maxDurationSec: number; maxFiles: number };
}
interface Flow { status: "idle" | "working" | "awaiting_approval" | "paused" | "cancelled" | "exported"; step?: string; version?: number; error?: string; progress?: string; stage?: "rough" | "edit" }
const secs = (n: number) => `${n.toFixed(1)} s`;
const STEPS: Record<string, string> = { analyze: "Analysing the footage", plan: "Planning the rough cut", compose: "Composing scenes from the approved rough cut", render: "Rendering the preview", revise: "Applying your changes", exportHD: "Rendering the final video", preview: "Rendering the preview", export: "Rendering the final video" };
const maker = (p: PlanSummary) => p.planner.source === "agent" ? p.planner.model ?? "AI app" : p.planner.source === "history" ? "undo or redo" : p.planner.source === "feedback" ? "you" : p.planner.source === "ollama" ? "local model" : p.planner.source === "openai" ? "OpenAI" : p.planner.source === "anthropic" ? "Anthropic" : "rules";
const shape = (p?: EditPlan) => new Map(p?.clips.map(c => [c.id, JSON.stringify(c)]));

export default function Workspace() {
  const { id } = useParams<{ id: string }>();
  const base = `/api/edit/projects/${id}`;
  const [data, setData] = useState<Detail>();
  const [flow, setFlow] = useState<Flow>();
  const [msg, setMsg] = useState("");
  const [upload, setUpload] = useState<{ name: string; percent: number }>();
  const [rights, setRights] = useState(false);
  const [version, setVersion] = useState<number>();
  const [compare, setCompare] = useState<number>();
  const [selected, setSelected] = useState("");
  const [earlier, setEarlier] = useState<Record<number, EditPlan>>({});
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [lines, setLines] = useState<Record<number, string>>({});
  const [sceneNote, setSceneNote] = useState("");
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const player = useRef<HTMLVideoElement>(null);
  const saving = useRef(false);
  const times = useRef<{ of?: unknown; map: Map<string, number[]> }>({ map: new Map() });
  const shown = useRef<{ newest?: number; plan?: EditPlan }>({});

  const reload = useCallback(async () => {
    try {
      const f = await api<Flow>(`${base}/workflow`);
      setData(await api<Detail>(base));
      setFlow(f);
    } catch (e: any) { setMsg(e.message); }
  }, [base]);
  useEffect(() => { reload(); }, [reload]);
  const working = flow?.status === "working" || data?.jobs.some(j => j.status === "queued" || j.status === "running");
  const connected = useLive(`${base}/events`, reload, useCallback(m => {
    setData(d => d && { ...d, jobs: d.jobs.map(j => j.id === m.data.job ? { ...j, status: "running", progress: m.data.progress ?? j.progress } : j) });
    setFlow(f => f?.status === "working" ? { ...f, progress: m.data.progress } : f);
  }, []));
  // What an earlier version contains is fetched when somebody looks at it. Versions never change, so once is enough.
  useEffect(() => {
    if (version === undefined || version === data?.plans[0]?.version || earlier[version]) return;
    let on = true;
    api<EditPlan>(`${base}/plans/${version}`).then(p => on && setEarlier(x => ({ ...x, [version]: p })), e => on && setMsg(e.message));
    return () => { on = false; };
  }, [version, data, earlier, base]);
  const newest = data?.plans[0]?.version, unsaved = Object.keys(lines).length > 0;
  // A new version is shown when it arrives, with what changed lit up. Typed corrections are not thrown away for it.
  useEffect(() => {
    const plan = data?.plans[0], before = shown.current;
    if (!plan || before.newest === plan.version) return;
    if (unsaved && !saving.current) { setNotice(`Version ${plan.version} has arrived. Your unsaved transcript corrections belong to version ${version}.`); return; }
    saving.current = false;
    setLines({});
    const old = shape(before.plan), first = before.newest === undefined;
    shown.current = { newest: plan.version, plan };
    setVersion(plan.version);
    setSelected(x => plan.clips.some(c => c.id === x) ? x : "");
    // Somebody's own change is where they made it; only the others' are announced.
    setNotice(first || ["you", "undo or redo"].includes(maker(plan)) ? "" : `Version ${plan.version}, by ${maker(plan)}: ${plan.changes?.join(". ") || plan.planner.note}`);
    if (!first) setChanged(new Set(plan.clips.filter(c => old.get(c.id) !== JSON.stringify(c)).map(c => c.id)));
  }, [data, unsaved, version]);
  useEffect(() => { if (!changed.size) return; const t = setTimeout(() => setChanged(new Set()), 4000); return () => clearTimeout(t); }, [changed]);

  const seekPlayer = useCallback((t: number) => { const v = player.current; if (v && v.paused && v.dataset.version === String(shown.current.newest)) v.currentTime = t; }, []);

  useEffect(() => { if (data) opened(id, data.project.name); }, [id, data]);

  if (!data || !flow) return msg ? <Alert>{msg}</Alert> : <Loading />;
  const head = data.plans[0], all: PlanSummary[] = data.plans, restored = (v?: number): PlanSummary | undefined => { let p = all.find(x => x.version === v); while (p?.restores) p = all.find(x => x.version === p!.restores); return p; };
  const raw = data.media.filter(m => m.role === "raw");
  const cloud = data.capabilities.cloud.provider;
  const plan = version === newest ? data.plans[0] : version === undefined ? undefined : earlier[version] ?? data.plans[0];
  const done = (kind: "preview" | "export", v?: number) => data.jobs.find(j => j.kind === kind && j.planVersion === v && j.status === "completed");
  const preview = done("preview", version), exported = done("export", version);
  const findings = preview?.info?.findings ?? [];
  const byRules = plan?.ai && (plan.ai.fallback.length > 0 || plan.ai.failures.length > 0);
  const ruleScene = new Set(plan?.ai?.fallback.map(f => f.scene));
  const fileUrl = (j: EditJob) => `${base}/jobs/${j.id}/file`;
  const latest = version === newest;
  const approved = data.project.approval?.version;
  const rough = plan?.stage === "rough";
  const spoken = (plan?.clips ?? []).flatMap(c => c.captions.map(q => ({ mediaId: c.mediaId, start: q.start, end: q.end, text: q.text })));
  const heard = new Map(data.analyses.map(a => [a.mediaId, a.transcript.segments.flatMap(s => s.words)]));
  // Words of a line the speech model was unsure of, while the line still says what it heard.
  const unsure = (q: { mediaId: string; start: number; end: number; text: string }) =>
    (heard.get(q.mediaId) ?? []).filter(w => (w.p ?? 1) < 0.5 && w.start >= q.start - 0.05 && w.start < q.end && q.text.includes(w.word)).map(w => w.word);
  const roughVersions = all.filter(p => p.stage === "rough");
  const assetName = (id: string) => data.media.find(m => m.id === id)?.name ?? "removed file";
  const label = (v: number) => `Version ${v}${all.find(p => p.version === v)?.stage === "rough" ? " (rough cut)" : ""}`;
  // Rendering a preview does not stop anyone from editing on.
  const active = data.jobs.find(j => j.status === "running") ?? data.jobs.find(j => j.status === "queued");
  const ready = flow.status !== "working" && flow.status !== "paused" && !data.jobs.some(j => !["preview", "export"].includes(j.kind) && (j.status === "queued" || j.status === "running"));
  const older = preview ? undefined : data.jobs.filter(j => j.kind === "preview" && j.status === "completed").sort((a, b) => b.planVersion! - a.planVersion!)[0];
  const said = (p?: PlanSummary) => p && (p.changes?.join(". ") || `version ${p.version}`), undoing = restored(newest);
  const can = { undo: (undoing?.version ?? 1) > 1 ? said(undoing) : undefined, redo: head?.redo?.length ? said(all.find(p => p.version === head.redo!.at(-1))) : undefined };

  async function act(fn: () => Promise<unknown>) {
    setMsg(""); setPending(true);
    try { await fn(); return true; } catch (e: any) { setMsg(e.message); return false; }
    finally { await reload(); setPending(false); }
  }
  const workflow = (body: object) => act(async () => setFlow(await api<Flow>(`${base}/workflow`, { method: "POST", body })));
  const change = (text: string, scope = "video") => workflow({ action: "changes", feedback: text, keep: scope, version: newest });
  const operate = (op: object) => act(() => api(`${base}/timeline`, { method: "POST", body: { base_version: newest, operations: [op] } }));
  const rendering = data.jobs.find(j => j.kind === "preview" && j.planVersion === newest && (j.status === "queued" || j.status === "running"));
  const language = (timeline: boolean) => <LanguagePanel project={data.project} transcripts={data.analyses.filter(a => raw.some(m => m.id === a.mediaId)).map(a => a.transcript)} busy={!ready || pending}
    save={body => void act(() => api(base, { method: "PATCH", body }))} transcribe={data.analyses.length ? () => void act(() => api(`${base}/analyze`, { method: "POST" })) : undefined}
    operate={timeline && latest ? op => void operate(op) : undefined} />;
  const addRef = (body: object) => act(() => api(`${base}/references`, { method: "POST", body }));
  const submit = (fn: (values: Record<string, string>, form: HTMLFormElement) => unknown) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    fn(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>, e.currentTarget);
  };

  // XMLHttpRequest, because fetch cannot report upload progress.
  const send = (file: File, role: EditMedia["role"]) => new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/edit/upload/${id}?${new URLSearchParams({ name: file.name, role, rights: "yes" })}`);
    x.setRequestHeader("x-reeloveya-upload", "1");
    x.upload.onprogress = e => e.lengthComputable && setUpload({ name: file.name, percent: Math.round((e.loaded / e.total) * 100) });
    x.onload = () => { if (x.status < 300) return resolve(); let why = `Upload failed (${x.status})`; try { why = JSON.parse(x.responseText).error || why; } catch {} reject(new Error(`${file.name}: ${why}`)); };
    x.onerror = () => reject(new Error(`${file.name}: the connection was lost`));
    x.send(file);
  });
  const bring = (files: File[], role: EditMedia["role"]) => act(async () => { try { for (const f of files) { setUpload({ name: f.name, percent: 0 }); await send(f, role); await reload(); } } finally { setUpload(undefined); } });
  const pick = (role: EditMedia["role"]) => (e: React.ChangeEvent<HTMLInputElement>) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void bring(files, role); };
  const fileInput = (role: EditMedia["role"], label: string) => (
    <Label text={label}><input type="file" className="field" accept={role === "lut" ? ".cube" : role === "music" ? ".mp3,.m4a,.wav,.ogg,.flac" : `.mp4,.mov,.webm,video/mp4,video/quicktime,video/webm${role === "broll" ? ",.png,.jpg,.jpeg" : ""}`} multiple disabled={!rights || pending} onChange={pick(role)} /></Label>
  );

  const placed = place(plan?.clips ?? []);
  const num = (c: { id: string }) => c.id.slice(1);
  const canChange = ready && latest && !pending && !editing;

  // Where words begin and end, so that a cut made with the mouse does not go through one.
  const wordTimes = times.current.of === data.analyses ? times.current.map : (times.current = { of: data.analyses, map: new Map(data.analyses.map(a => [a.mediaId, a.transcript.segments.flatMap(s => s.words.length ? s.words.flatMap(w => [w.start, w.end]) : [s.start, s.end])])) }).map;
  const memoryPanel = <ClientMemory url={`${base}/memory`} mark={`${data.project.updatedAt}|${newest}`} version={newest ?? 0} canSave={!!plan && !rough} />;

  const footage = (
    <section className="card space-y-3">
      <h2 className="font-medium">Raw footage</h2>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={rights} onChange={e => setRights(e.target.checked)} />I have the right to use the videos I upload.</label>
      {fileInput("raw", `MP4, MOV or WebM, up to ${data.limits.maxFileMb} MB and ${Math.round(data.limits.maxDurationSec / 60)} minutes each`)}
      {upload && <div role="status" className="text-sm"><progress className="w-full" max={100} value={upload.percent} /><p className="text-mute">{upload.percent < 100 ? `Uploading ${upload.name}, ${upload.percent}%` : `Checking ${upload.name}…`}</p></div>}
      <ul className="space-y-1 text-sm">
        {raw.map(m => <li key={m.id} className="break-words"><a className="underline" href={`${base}/media/${m.id}`} target="_blank" rel="noreferrer">{m.name}</a> <span className="text-mute">{secs(m.probe.duration)}, {m.probe.width}×{m.probe.height}, {(m.sizeBytes / 1e6).toFixed(1)} MB</span></li>)}
      </ul>
    </section>
  );

  const footageMessages = (
    <>
      {notice && (
        <div role="status" className="card mb-4 flex flex-wrap items-start justify-between gap-3 text-sm">
          <p className="min-w-0 flex-1 break-words">{notice}</p>
          {unsaved ? <button className="btn" onClick={() => setLines({})}>Discard them and show it</button> : <button className="btn" onClick={() => setNotice("")}>Dismiss</button>}
        </div>
      )}

      {working && (
        <div role="status" className="card mb-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <p><span className="text-amber-300">{STEPS[flow.step ?? ""] ?? STEPS[active?.kind ?? ""] ?? "Working"}</span> <span className="text-mute">{active?.progress ?? flow.progress}</span></p>
          <button className="btn" disabled={pending} onClick={() => workflow({ action: "cancel" })}>Cancel</button>
        </div>
      )}
      {flow.status === "paused" && (
        <div className="card mb-4 space-y-2">
          <Alert>{STEPS[flow.step ?? ""] ?? "A step"} failed. {flow.error} Your footage and earlier versions are unchanged.</Alert>
          <div className="flex gap-2"><button className="btn btn-primary" disabled={pending} onClick={() => workflow({ action: "retry" })}>Retry</button><button className="btn" disabled={pending} onClick={() => workflow({ action: "cancel" })}>Stop</button></div>
        </div>
      )}
      {flow.status !== "paused" && flow.error && <div className="mb-3"><Alert>{flow.error}</Alert></div>}

      {plan && byRules && (
        <section role="alert" className="card mb-4 space-y-2 border-amber-300/60 text-sm">
          <h2 className="font-medium text-amber-300">{plan.ai!.accepted ? `${plan.ai!.fallback.length} of ${plan.ai!.asked} scenes were chosen by rules, not the AI model` : "The AI model did not make this version. Rules did."}</h2>
          {plan.ai!.failures.map(f => <p key={f} className="break-words">{f}</p>)}
          {plan.ai!.fallback.length > 0 && <details><summary className="cursor-pointer">Which scenes, and why</summary><ul className="mt-1 space-y-0.5 text-mute">{plan.ai!.fallback.map(f => <li key={f.scene}>Scene {f.scene}: {f.why}</li>)}</ul></details>}
          <button className="btn" disabled={!canChange} onClick={() => workflow(rough ? { action: "start" } : { action: "recompose", version: newest })}>Ask the AI model again</button>
          {!rough && <p className="text-xs text-mute">This makes every scene again from the approved rough cut. Changes you made since then stay in the earlier version, under History.</p>}
        </section>
      )}
    </>
  );
  const access = (
    <>
      <section className="card mt-4 space-y-3 text-sm">
        <h2 className="font-medium">AI access</h2>
        {cloud && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" disabled={pending} checked={data.project.cloud?.provider === cloud} onChange={e => act(() => api(`${base}/sharing`, { method: "POST", body: { cloud: e.target.checked ? cloud : "" } }))} />
          <span>Let Reeloveya ask {cloud === "openai" ? "OpenAI" : "Anthropic"} about this project<span className="block text-xs text-mute">Sent when you ask for a plan, scenes or a change in words: the transcript, the brief, the names of pictures and the client&apos;s style. Titles and opening words of this video may also guide later videos of the same client. Never video, sound or stills. Each request is paid from the budget.{data.capabilities.cloud.problem && ` Not ready: ${data.capabilities.cloud.problem}.`}</span></span></label>}
        <h3 className="font-medium">Your own AI app</h3>
        <p className="text-mute">Your own AI app, such as Claude, can edit this timeline through the Reeloveya MCP connection. Video and sound never leave this computer. What you allow here is sent to that app and to the company that runs it.</p>
        <form key={JSON.stringify(data.project.sharing ?? "")} className="space-y-2" onSubmit={submit(v => act(() => api(`${base}/sharing`, { method: "POST", body: { text: v.text === "on", frames: v.frames === "on" } })))}>
          <label className="flex items-start gap-2"><input type="checkbox" name="text" className="mt-1" defaultChecked={!!data.project.sharing?.text} />Share the transcript, the brief, file names and the client&apos;s style. Without this an AI app cannot edit.</label>
          <label className="flex items-start gap-2"><input type="checkbox" name="frames" className="mt-1" defaultChecked={!!data.project.sharing?.frames} />Also share up to 6 small still pictures from the video.</label>
          <button className="btn" disabled={pending}>Save access</button>
        </form>
        <p className="text-xs text-mute">{data.project.sharing?.text ? `Allowed since ${new Date(data.project.sharing.at).toLocaleString()}. Turning it off stops further reading; what was already sent cannot be taken back.` : "Nothing is shared now."}</p>
      </section>

    </>
  );
  const styleAndFacts = (
    <>
      <details className="card mt-4">
        <summary className="cursor-pointer font-medium">Footage analysis</summary>
        <p className="mt-2 text-xs text-mute">Transcription: {data.capabilities.transcription.detail}. {data.capabilities.visual.detail}</p>
        {data.analyses.map(a => {
          const m = data.media.find(x => x.id === a.mediaId);
          return m && (
            <div key={a.id} className="mt-3 text-sm">
              <p className="break-words font-medium">{m.name}{m.role === "reference" && " (reference)"}</p>
              <p className={a.transcript.status === "unreliable" ? "text-amber-300" : "text-mute"}>{a.scenes.length} scene changes, {a.silences.length} silent stretches{a.subject ? ", face found" : ""}. Transcript: {a.transcript.detail}</p>
              <div className="my-2 flex gap-2 overflow-x-auto">{a.frames.map((f, i) => <img key={i} className="h-24 rounded border border-line" alt={`Frame of ${m.name} at ${secs(f.t)}`} src={`${base}/media/${m.id}?frame=${i}`} />)}</div>
              {!!a.transcript.fixes?.length && <details className="text-xs text-mute"><summary className="cursor-pointer">{a.transcript.fixes.length} words were respelled</summary><ul>{a.transcript.fixes.map((f, i) => <li key={i}>{secs(f.at)}: heard “{f.heard}”, written “{f.written}”</li>)}</ul></details>}
              {a.transcript.segments.map(s => <p key={s.start}><span className="tabular-nums text-mute">{secs(s.start)}</span> {s.text}</p>)}
            </div>
          );
        })}
      </details>

      <details className="card mt-4">
        <summary className="cursor-pointer font-medium">Reference style <span className="text-sm font-normal text-mute">(optional, {data.references.length})</span></summary>
        <div className="mt-3 space-y-3">
          <form className="flex gap-2" onSubmit={submit((v, f) => addRef({ description: v.description }).then(ok => ok && f.reset()))}>
            <input name="description" className="field" aria-label="Describe the editing style" placeholder="Fast pace, crossfades, big captions at the bottom" required />
            <button className="btn" disabled={pending}>Add</button>
          </form>
          <form className="flex gap-2" onSubmit={submit((v, f) => addRef({ url: v.url }).then(ok => ok && f.reset()))}>
            <input name="url" className="field" aria-label="Reference link" placeholder="Reference link (stored, not downloaded)" required />
            <button className="btn" disabled={pending}>Add</button>
          </form>
          {data.observations.length > 0 && (
            <form className="flex gap-2" onSubmit={submit(v => addRef({ insightId: v.insightId }))}>
              <select name="insightId" className="field" aria-label="Saved observation" required>
                <option value="">A saved observation…</option>
                {data.observations.map(o => <option key={o.id} value={o.id}>{o.topic}{o.analysed ? "" : " (not analysed)"}</option>)}
              </select>
              <button className="btn" disabled={pending}>Add</button>
            </form>
          )}
          {fileInput("reference", "A reference video you may use (measured, never copied into your edit)")}
          {!rights && <p className="text-xs text-mute">Tick the rights box under Raw footage to upload.</p>}
          <ul className="space-y-2 text-sm">
            {data.references.map(r => (
              <li key={r.id} className="rounded-lg border border-line p-2">
                <div className="flex items-start justify-between gap-2"><span className="min-w-0 break-words">{r.label}</span>
                  <span className="flex gap-2"><Badge>{r.kind}: {r.status}</Badge><button className="text-xs text-mute underline" onClick={() => act(() => api(`${base}/references?ref=${r.id}`, { method: "DELETE" }))}>Remove</button></span></div>
                {Object.keys(r.characteristics).length > 0 && <p className="mt-1 text-xs text-mute">{Object.entries(r.characteristics).map(([k, v]) => `${k}: ${v}`).join(", ")}</p>}
                {r.limitations.map(l => <p key={l} className="mt-1 text-xs text-amber-300">{l}</p>)}
              </li>
            ))}
          </ul>
        </div>
      </details>
    </>
  );
  const status = <span role="status" className="flex items-center gap-2 text-xs text-mute"><span aria-hidden className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-400" : "bg-amber-300"}`} /><span>{connected ? "Live" : "Reconnecting"}</span></span>;

  // Before there is a timeline: footage in, and what the video should do.
  if (!plan || !head) return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-6 md:px-8">
      <Title title={data.project.name} sub="Originals are kept unchanged; every change is a new version.">{status}<Link href="/editor" className="btn">All projects</Link></Title>
      <div className="mb-3"><Alert>{msg}</Alert></div>
      {footageMessages}
      {!plan && !data.capabilities.transcription.available && raw.length > 0 && <div className="mb-3"><Alert>No captions are possible yet. {data.capabilities.transcription.detail}</Alert></div>}

      {!plan && (
        <div className="grid gap-4 lg:grid-cols-2">
          {footage}
          <section className="card space-y-3">
            <h2 className="font-medium">What should this video do?</h2>
            {language(false)}
            <form className="space-y-3" onSubmit={submit(v => act(async () => {
              await api(base, { method: "PATCH", body: v });
              setFlow(await api<Flow>(`${base}/workflow`, { method: "POST", body: { action: "start" } }));
            }))}>
              <Label text="About the business and the audience"><textarea name="context" className="field" rows={2} maxLength={600} defaultValue={data.project.context} /></Label>
              <Label text="Editing instructions"><textarea name="instructions" className="field" rows={2} maxLength={600} defaultValue={data.project.instructions} placeholder="Fast pace, big captions at the bottom" /></Label>
              <div className="grid grid-cols-2 gap-3">
                <Label text="Target length in seconds"><input name="targetSec" type="number" min={5} max={600} className="field" defaultValue={data.project.targetSec} placeholder="Keep all" /></Label>
                <Label text="Brand name on screen"><input name="brand" maxLength={40} className="field" defaultValue={data.project.brand} placeholder="None" /></Label>
              </div>
              <button className="btn btn-primary w-full" disabled={pending || working || !raw.length}>Edit my video</button>
            </form>
          </section>
        </div>
      )}

      <div className="mt-4">{memoryPanel}</div>
      {access}
      <details className="card mt-4">
        <summary className="cursor-pointer font-medium">B-roll <span className="text-sm font-normal text-mute">(optional, your own or licensed, {data.media.filter(m => m.role === "broll").length})</span></summary>
        <div className="mt-3 space-y-2">
          {fileInput("broll", "Videos or pictures you own or have licensed. Name each file after what it shows, such as packaging.jpg")}
          {!rights && <p className="text-xs text-mute">Tick the rights box under Raw footage to upload.</p>}
          <ul className="space-y-1 text-sm">{data.media.filter(m => m.role === "broll").map(m => <li key={m.id} className="break-words">{m.name}</li>)}</ul>
          <p className="text-xs text-mute">It is placed when a word in the file name is spoken, or ask for it: add b-roll &quot;packaging&quot; to clip 2.</p>
        </div>
      </details>

      <details className="card mt-4">
        <summary className="cursor-pointer font-medium">Background sound <span className="text-sm font-normal text-mute">(optional, your own or licensed, {data.media.filter(m => m.role === "music").length})</span></summary>
        <div className="mt-3 space-y-2">
          {fileInput("music", "MP3, M4A, WAV, OGG or FLAC that you made or have a licence for. Nothing is downloaded for you.")}
          {!rights && <p className="text-xs text-mute">Tick the rights box under Raw footage to upload.</p>}
          <ul className="space-y-1 text-sm">{data.media.filter(m => m.role === "music").map(m => <li key={m.id} className="break-words">{m.name}, {secs(m.probe.duration)}</li>)}</ul>
          <p className="text-xs text-mute">Choose it under Background sound in the layer list. It is turned down whenever somebody speaks.</p>
        </div>
      </details>

      {styleAndFacts}
    </div>
  );

  const storyboard = (here: Here) => plan.stage === "edit" ? (
        <section className="space-y-3">
          <h2 className="font-medium">Storyboard <span className="text-sm font-normal text-mute">{plan.clips.length} scenes</span></h2>
          <ol className="grid gap-2">
            {placed.map(({ c, from, length }) => (
              <li key={c.id} className={`space-y-1 rounded-lg border p-3 text-sm ${selected === c.id ? "border-indigo" : "border-line"}`}>
                <button className="w-full text-left" aria-pressed={selected === c.id} onClick={() => { setSelected(c.id); setSceneNote(""); here.seek(from + Math.min(1, length / 2)); if (player.current) player.current.currentTime = from + Math.min(1, length / 2); }}>
                  <span className="font-medium">Scene {num(c)}</span> <span className="tabular-nums text-mute">{secs(from)}, {secs(length)}</span>
                  <span className="block">{c.scene?.template ?? "talk"}, {c.scene?.layout === "split" ? "split screen" : c.scene?.layout === "card" ? "graphic only" : "speaker full screen"}{c.scene?.title ? `: ${c.scene.title}` : ""}</span>
                </button>
                <p className="break-words text-mute">{c.captions.map(q => q.text).join(" ")}</p>
                <p className="text-xs text-mute">{ruleScene.has(Number(num(c))) && <span className="text-amber-300">Chosen by rules. </span>}{c.scene?.reason}{c.scene?.assets?.length ? `. Pictures: ${c.scene.assets.map(assetName).join(", ")}` : ""}{c.tail ? `. End card: ${plan.cta?.title}` : ""}</p>
                {selected === c.id && (
                  <form className="flex gap-2" onSubmit={submit(() => change(`scene ${num(c)}: ${sceneNote}`))}>
                    <input className="field" aria-label={`Change scene ${num(c)}`} maxLength={500} placeholder="keep speaker full screen" value={sceneNote} onChange={e => setSceneNote(e.target.value)} />
                    <button className="btn" disabled={!canChange || sceneNote.trim().length < 3}>Apply</button>
                  </form>
                )}
                {selected === c.id && <div className="flex flex-wrap gap-2">
                  <button className="btn" disabled={!canChange} onClick={() => change(`add a visual to scene ${num(c)}`)}>Add visual</button>
                  <button className="btn" disabled={!canChange || c.scene?.template === "talk"} onClick={() => operate({ op: "graphic", clip: c.id, template: "talk" })}>Remove visual</button>
                </div>}
              </li>
            ))}
          </ol>
        </section>
  ) : <p className="text-sm text-mute">Scenes are made when you approve the rough cut.</p>;
  const views = [
    { id: "preview", label: "Rendered preview", body: () => (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">Version {plan.version}{plan.stage && <span className="ml-2"><Badge>{rough ? "Step 1 of 2: rough cut" : "Step 2 of 2: full edit"}</Badge></span>}{(approved === plan.version || data.project.roughApproval?.version === plan.version) && <span className="ml-2"><Badge tone="completed">approved</Badge></span>}</h2>
              {data.plans.length > 1 && <Label text="Compare with"><select className="field w-auto" value={compare ?? ""} onChange={e => setCompare(Number(e.target.value) || undefined)}>
                <option value="">Nothing</option>{all.filter(p => p.version !== plan.version).map(p => <option key={p.id} value={p.version}>{label(p.version)}</option>)}
              </select></Label>}
            </div>
            {!rough && roughVersions.length > 0 && !compare && <button className="btn" onClick={() => setCompare(roughVersions[0].version)}>Before and after: show the rough cut beside it</button>}
            <div className={`grid gap-3 ${compare ? "sm:grid-cols-2" : ""}`}>
              {[plan.version, ...(compare && compare !== plan.version ? [compare] : [])].map((v, i) => {
                const own = done("preview", v), j = own ?? (i ? undefined : older);
                return (
                  <figure key={v}>
                    <div className="flex h-[min(56vh,34rem)] items-center justify-center overflow-hidden rounded-lg bg-black">
                      {j ? <video key={j.id} ref={i ? undefined : player} data-version={j.planVersion} controls playsInline preload="metadata" className="h-full w-full" aria-label={i ? "Compared preview" : "Edited preview"} src={fileUrl(j)} />
                        : <p className="px-4 text-center text-sm text-mute">{working ? "Rendering…" : "No preview for this version"}</p>}
                    </div>
                    <figcaption className="mt-1 text-xs text-mute">{!own && j ? <span className="text-amber-300">This is the preview of version {j.planVersion}. The timeline is version {v}. </span> : <>Version {v}</>}{own && j?.info && `, ${j.info.width}×${j.info.height} preview, ${secs(j.info.duration)}`}{j?.info?.warnings?.map(w => <span key={w} className="ml-2 text-amber-300">{w}</span>)}</figcaption>
                  </figure>
                );
              })}
            </div>
            {preview?.info?.sheets && <SceneSheet key={preview.id} url={base} job={preview.id} sheets={preview.info.sheets} look={preview.info.look} onLook={reload} />}
          </section>
    ) },
    ...(rough && spoken.length > 0 ? [{ id: "transcript", label: "Transcript", body: () => (
        <section className="space-y-3">
          <h2 className="font-medium">Transcript <span className="text-sm font-normal text-mute">correct the words before they become captions; empty a line to cut that part</span></h2>
          <ol className="max-h-96 space-y-1 overflow-y-auto">
            {spoken.map((q, i) => (
              <li key={`${plan.id}-${i}`} className="flex items-center gap-2 text-sm">
                <button className="w-16 shrink-0 text-left tabular-nums text-mute underline" title="Play from here" onClick={() => {
                  const hit = placed.find(p => p.c.mediaId === q.mediaId && q.start >= p.c.start - 0.05 && q.start < p.c.end);
                  if (player.current && hit) { player.current.currentTime = hit.from + q.start - hit.c.start; player.current.play(); }
                }}>{secs(q.start)}</button>
                <span className="min-w-0 flex-1">
                  <input className="field" aria-label={`Words at ${secs(q.start)}`} maxLength={300} value={lines[i] ?? q.text} disabled={!canChange} onChange={e => setLines(x => ({ ...x, [i]: e.target.value }))} />
                  {unsure(q).length > 0 && <span className="block text-xs text-amber-300">Check: {unsure(q).join(", ")}</span>}
                </span>
              </li>
            ))}
          </ol>
          <button className="btn btn-primary" disabled={!canChange || !Object.keys(lines).length} onClick={() => { saving.current = true; workflow({ action: "transcript", version: newest, lines: spoken.map((q, i) => ({ ...q, text: lines[i] ?? q.text })) }).then(ok => { if (!ok) saving.current = false; }); }}>Save corrections</button>
        </section>
    ) }] : []),
  ];
  const review = (
    <div className="space-y-5 p-3 text-sm">
            <section className="space-y-3">
              <h2 className="font-medium">{rough ? "Approval 1: the rough cut" : "Approval 2: the edit"}</h2>
              <button className={`btn w-full ${rough ? "btn-primary" : ""}`} disabled={!canChange || !preview || !!exported || Object.keys(lines).length > 0} onClick={() => workflow({ action: "approve", version })}>{rough ? "Approve rough cut and build the edit" : exported ? "Exported" : "Approve and export in HD"}</button>
              {Object.keys(lines).length > 0 && <p className="text-xs text-amber-300">Save your transcript corrections first.</p>}
              {exported ? <a className="btn btn-primary w-full" href={`${fileUrl(exported)}?download=1`}>Download {exported.info?.width}×{exported.info?.height} video</a>
                : <p className="text-xs text-mute">{rough ? "Check the cuts, framing and words. Captions, graphics and layouts are added after you approve." : "Watch the preview first. Only the version you approve is exported; any later change needs a new approval."}</p>}
              {preview && <a className="btn w-full" href={`${fileUrl(preview)}?download=1`}>Download preview</a>}
            </section>

            {preview?.info?.score !== undefined && (
              <details className="rounded-lg border border-line p-3 text-sm" open={findings.some(f => f.severity !== "minor")}>
                <summary className="cursor-pointer font-medium">Automatic review: {findings.length ? `${findings.length} thing${findings.length > 1 ? "s" : ""} to check` : "nothing found"} <span className="font-normal text-mute">(score {preview.info.score} of 100)</span></summary>
                <ul className="mt-2 space-y-1">
                  {findings.map((f, i) => <li key={i}>
                    <button className="tabular-nums underline" onClick={() => { if (player.current) player.current.currentTime = f.time; }}>{secs(f.time)}</button> <span className={f.severity === "minor" ? "text-mute" : "text-amber-300"}>{f.severity}</span> Scene {f.scene}: {f.evidence}{f.fix ? `. Suggested: ${f.fix}` : ""}
                  </li>)}
                </ul>
                {findings.some(f => f.op) && <button className="btn mt-2" disabled={!canChange} onClick={() => change("apply suggested fixes")}>Apply the suggested fixes</button>}
                <p className="mt-2 text-xs text-mute">These are measurements and rules. They compare the sound with your recording and look at every frame for gaps, but do not judge taste, caption spelling, or whether a graphic fits the meaning.</p>
              </details>
            )}
            <section className="space-y-2">
              <h2 className="font-medium">History</h2>
              <ol className="max-h-72 space-y-1 overflow-y-auto text-sm">
                {all.map(p => (
                  <li key={p.id}>
                    <button onClick={() => { setVersion(p.version); setSelected(""); }} aria-pressed={p.version === version} className={`w-full rounded-md border px-2 py-1.5 text-left ${p.version === version ? "border-indigo" : "border-line hover:border-mute"}`}>
                      <span className="font-medium">Version {p.version}</span> <span className="text-xs text-mute">{maker(p)}{p.parentVersion ? `, from ${p.parentVersion}` : ""}</span>
                      <span className="block break-words text-xs text-mute">{p.changes?.join(". ") || p.planner.note}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
        <details className="text-sm" open={rough}>
          <summary className="cursor-pointer font-medium">What was removed, and limits of this edit</summary>
          <ul className="mt-2 space-y-1 text-sm text-mute">{plan.removed.map((r, i) => <li key={i} className="tabular-nums">{secs(r.start)} to {secs(r.end)}: {r.reason}</li>)}</ul>
          <ul className="mt-2 list-disc pl-5 text-xs text-amber-300">{plan.limitations.map(l => <li key={l}>{l}</li>)}</ul>
          <button className="btn mt-3" disabled={!ready || pending} onClick={() => workflow({ action: "start" })}>Plan again from the footage</button>
        </details>
      {memoryPanel}
    </div>
  );
  return (
    <Editor url={base} newest={head} shown={plan} media={data.media} ready={ready && !pending} can={can} changed={latest ? changed : new Set()} rendering={rendering ? rendering.progress || "Rendering the preview" : ""} upToDate={big => data.jobs.some(j => j.kind === "preview" && j.planVersion === newest && j.status === "completed" && (!big || !!j.sharp))}
      onSaved={reload} onRender={sharp => act(() => api(`${base}/previews`, { method: "POST", body: { planVersion: shown.current.newest, sharp } }))} onSeek={seekPlayer} onUnsaved={setEditing}
      words={wordTimes} middle={views} review={review} settings={language(true)}
      title={<><Link href="/editor" aria-label="All projects" className="tool"><ArrowLeft size={16} /></Link><h1 className="max-w-56 truncate text-[15px] font-semibold" title={data.project.name}>{data.project.name}</h1>{status}</>}
      notices={<div className="max-h-[40vh] overflow-y-auto empty:hidden">{msg && <div className="px-3 pt-2"><Alert>{msg}</Alert></div>}{(notice || working || flow.status === "paused" || flow.error || byRules) && <div className="notices px-3 pt-2">{footageMessages}</div>}</div>}
      left={(here, edited) => [
        { id: "media", label: "Media", body: <Library url={base} media={data.media} here={here} rights={rights} onRights={setRights} limits={data.limits} busy={pending} uploading={upload} onFiles={(files, role) => void bring(files, role)} onAsk={text => void change(text)} /> },
        { id: "transcript", label: "Transcript", body: <TranscriptPanel plan={edited} sources={data.analyses.filter(a => raw.some(m => m.id === a.mediaId)).map(a => ({ ...a, name: assetName(a.mediaId) }))} time={here.time} seek={here.seek} busy={!ready || pending}
          change={body => act(async () => { const r = await api<{ captions?: string }>(`${base}/transcript`, { method: "POST", body }); if (r.captions) throw new Error(r.captions); })}
          again={section => void act(() => api(`${base}/analyze`, { method: "POST", body: { section } }))} /> },
        { id: "effects", label: "Effects", body: <Effects media={data.media} plan={plan} here={here} /> },
        { id: "scenes", label: "Scenes", body: <div className="p-3">{storyboard(here)}</div> },
        { id: "style", label: "Style", body: <div className="space-y-4 p-3">{styleAndFacts}</div> },
      ]}
      assistant={here => <Assistant versions={all} shown={version} maker={maker} working={!!working} step={`${STEPS[flow.step ?? ""] ?? STEPS[active?.kind ?? ""] ?? "Working"}. ${active?.progress ?? flow.progress ?? ""}`} rough={!!rough} can={canChange} client={!!data.project.clientId} num={here.num}
        onSend={(text, scope) => change(text, scope)} onCancel={() => void workflow({ action: "cancel" })} onOpen={v => { setVersion(v); setSelected(""); }}>
        {!latest && <p className="text-xs text-amber-300">You are viewing an older version. Changes apply to the latest one. <button type="button" className="underline" disabled={!ready || pending} onClick={() => change(`go back to version ${version}`)}>Restore this version</button></p>}
        <details className="text-xs"><summary className="cursor-pointer text-mute">What AI may see</summary><div className="max-h-72 overflow-y-auto pt-2">{access}</div></details>
      </Assistant>}
    />
  );
}
