"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, api, Label } from "@/components/ui";
import type { StyleRules } from "@/lib/edit/types";

/** A style in plain words, one line for each thing it says. */
export function inWords(r: StyleRules): string[] {
  const c = r.captions ?? {}, out: string[] = [];
  const look = [c.position && c.y === undefined && `at the ${c.position}`, c.y !== undefined && "at a place set by hand", c.size, c.font && (c.font === "poppins" ? "Poppins" : "Noto Sans"), c.scale && `${Math.round(c.scale * 100)}% size`, c.color && `colour ${c.color}`, c.background && `background ${c.background}`, c.highlight && `highlight ${c.highlight}`, c.align && `aligned ${c.align}`, c.animation && (c.animation === "none" ? "no animation" : `${c.animation} animation`)].filter(Boolean);
  if (look.length) out.push(`Captions: ${look.join(", ")}`);
  if (r.zoom) out.push(r.zoom === "none" ? "No zoom" : `Zoom: ${r.zoom}`);
  if (r.transition) out.push(`Between clips: ${r.transition}`);
  if (r.pace) out.push(`Pace: ${r.pace}`);
  if (r.color) out.push(`Picture colour: ${r.color}`);
  if (r.brand) out.push(`Brand on screen: ${r.brand}`);
  if (r.targetSec) out.push(`Length: about ${r.targetSec} s`);
  for (const s of r.spellings ?? []) out.push(`Write “${s.written}”, not “${s.heard}”`);
  if (r.avoid?.length) out.push(`Never use: ${r.avoid.join(", ")}`);
  for (const x of r.rules ?? []) out.push(x);
  if (r.pictures?.length) out.push(`${r.pictures.length} ${r.pictures.length === 1 ? "picture" : "pictures"} added to every new project`);
  return out;
}
export const Rules = ({ rules }: { rules: StyleRules }) => { const all = inWords(rules); return all.length ? <ul className="list-disc space-y-0.5 pl-5">{all.map((t, i) => <li key={i} className="break-words">{t}</li>)}</ul> : <p className="text-mute">Nothing is set.</p>; };

interface Memory { clientId: string | null; style: { version: number; rules: StyleRules } | null; project: StyleRules | null; clients: { id: string; name: string }[]; used: { style?: number; examples: string[]; applied: string[] } | null }
export function ClientMemory({ url, mark, version, canSave }: { url: string; mark: string; version: number; canSave: boolean }) {
  const [m, setM] = useState<Memory>(), [msg, setMsg] = useState(""), [done, setDone] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Memory>(url).then(setM).catch(e => setMsg(e.message)), [url]);
  useEffect(() => { void load(); }, [load, mark]);
  const act = async (body: object, said = "") => { setBusy(true); setMsg(""); setDone(""); try { setM(await api<Memory>(url, { method: "POST", body })); setDone(said); } catch (e: any) { setMsg(e.message); } setBusy(false); };
  if (!m) return msg ? <div className="mt-4"><Alert>{msg}</Alert></div> : null;
  return (
    <section aria-labelledby="client-memory" className="card mt-4 space-y-3 text-sm">
      <h2 id="client-memory" className="font-medium">Client and style</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48"><Label text="Client of this project"><select className="field" disabled={busy} value={m.clientId ?? ""} onChange={e => act({ action: "client", clientId: e.target.value })}><option value="">None</option>{m.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Label></div>
        {m.clientId && canSave && <button className="btn" disabled={busy} onClick={() => act({ action: "look", version }, "Saved as a new version of the client's style.")}>Save this look for the client</button>}
        <Link className="btn" href={m.clientId ? `/editor/clients?id=${m.clientId}` : "/editor/clients"}>{m.clientId ? "Open the client's style" : "Manage clients"}</Link>
      </div>
      <Alert>{msg}</Alert>
      {done && <p role="status" className="text-emerald-300">{done}</p>}
      {m.style && <div><h3 className="mb-1 font-medium">Style, version {m.style.version}</h3><Rules rules={m.style.rules} /></div>}
      {m.clientId && !m.style && <p className="text-mute">This client has no style yet. Approve of a look here and save it, or write one on the client&apos;s page.</p>}
      {m.project && <div><h3 className="mb-1 font-medium">Only for this project</h3><Rules rules={m.project} /><button className="btn mt-2" disabled={busy} onClick={() => act({ action: "clear" })}>Forget these</button></div>}
      {m.used && <p className="text-xs text-mute">The last plan used {m.used.style ? `style version ${m.used.style}` : "no client style"}{m.used.examples.length ? ` and ${m.used.examples.length} approved ${m.used.examples.length === 1 ? "video" : "videos"} as a guide` : ""}.</p>}
      <p className="text-xs text-mute">A style is used when a video is planned or composed. It does not change a version you already have.</p>
    </section>
  );
}
