"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, api, Empty, Label, Loading, Title } from "@/components/ui";
import { Rules } from "@/components/editor/client-memory";
import { TEMPLATES, type Client, type ClientStyle, type MemoryEvent, type StyleRules } from "@/lib/edit/types";

interface Row extends Client { style: number; projects: number }
interface Detail {
  client: Client; styles: ClientStyle[]; suggestions: { rules: StyleRules; why: string }[]; pictures: { id: string; name: string; project?: string }[];
  projects: { id: string; name: string }[]; events: (MemoryEvent & { project?: string })[];
}
const WHAT: Record<string, string> = { approved: "Approved", rejected: "Asked to change", corrected: "Corrected", style: "Style changed" };
const pick = (v: FormDataEntryValue | null) => String(v ?? "").trim() || undefined;
const lines = (v: FormDataEntryValue | null) => String(v ?? "").split("\n").map(s => s.trim()).filter(Boolean);

/** The form holds the everyday choices. What it does not show, such as a place set by hand, is carried over. */
function read(form: FormData, old: StyleRules): StyleRules {
  const captions: Record<string, unknown> = { ...old.captions };
  for (const k of ["position", "size", "font", "animation", "color", "highlight"]) {
    const v = pick(form.get(k));
    if (k === "position" && v !== old.captions?.position) { delete captions.x; delete captions.y; }
    if (v) captions[k] = v; else delete captions[k];
  }
  const spellings = lines(form.get("spellings")).map(l => { const [heard, ...rest] = l.split("="); if (!heard.trim() || !rest.join("=").trim()) throw new Error(`Write spellings as “heard = written”. This line is not: ${l}`); return { heard: heard.trim(), written: rest.join("=").trim() }; });
  const target = Number(form.get("targetSec")), list = (v: string[]) => v.length ? v : undefined;
  return { ...old, captions: Object.keys(captions).length ? captions : undefined, zoom: pick(form.get("zoom")) as StyleRules["zoom"], transition: pick(form.get("transition")) as StyleRules["transition"], pace: pick(form.get("pace")) as StyleRules["pace"],
    color: pick(form.get("picture")) as StyleRules["color"], brand: pick(form.get("brand")), targetSec: target || undefined, rules: list(lines(form.get("rules"))), spellings: spellings.length ? spellings : undefined,
    avoid: list(form.getAll("avoid").map(String)) as StyleRules["avoid"], pictures: list(form.getAll("pictures").map(String)) };
}
const Choice = ({ name, text, value, options }: { name: string; text: string; value?: string; options: [string, string][] }) => (
  <Label text={text}><select name={name} className="field" defaultValue={value ?? ""}><option value="">Not set</option>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Label>
);

export default function Clients() {
  const [all, setAll] = useState<Row[]>(), [id, setId] = useState(""), [d, setD] = useState<Detail>(), [msg, setMsg] = useState(""), [done, setDone] = useState(""), [busy, setBusy] = useState(false), [name, setName] = useState(""), [sure, setSure] = useState(false);
  const list = useCallback(() => api<Row[]>("/api/edit/clients").then(setAll).catch(e => setMsg(e.message)), []);
  useEffect(() => { void list(); setId(new URLSearchParams(location.search).get("id") ?? ""); }, [list]);
  useEffect(() => { setD(undefined); setSure(false); if (id) api<Detail>(`/api/edit/clients/${id}`).then(setD).catch(e => setMsg(e.message)); }, [id]);
  const run = async (fn: () => Promise<unknown>, said = "") => { setBusy(true); setMsg(""); setDone(""); try { await fn(); setDone(said); await list(); } catch (e: any) { setMsg(e.message); } setBusy(false); };
  const act = (body: object, said = "") => run(async () => setD(await api<Detail>(`/api/edit/clients/${id}`, { method: "POST", body })), said);
  const head = d?.styles[0], base = head?.version ?? 0, r = head?.rules ?? {};
  return (
    <>
      <Title title="Clients and styles" sub="How each client's videos should look, and what they approved or turned down. One client's notes are never used for another."><Link href="/editor" className="btn">All projects</Link></Title>
      <div className="mb-3 space-y-2"><Alert>{msg}</Alert>{done && <p role="status" className="text-sm text-emerald-300">{done}</p>}</div>
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="space-y-3">
          <form className="card space-y-2" onSubmit={e => { e.preventDefault(); void run(async () => { const c = await api<Client>("/api/edit/clients", { method: "POST", body: { name } }); setName(""); setId(c.id); }); }}>
            <Label text="New client"><input className="field" value={name} maxLength={60} required onChange={e => setName(e.target.value)} /></Label>
            <button className="btn btn-primary w-full" disabled={busy}>Add client</button>
          </form>
          {!all ? <Loading /> : all.length > 0 && <ul className="card space-y-1">{all.map(c => (
            <li key={c.id}><button aria-pressed={c.id === id} onClick={() => setId(c.id)} className={`w-full rounded-md border px-2 py-1.5 text-left text-sm ${c.id === id ? "border-indigo" : "border-line hover:border-mute"}`}>
              <span className="block break-words font-medium">{c.name}</span><span className="text-xs text-mute">{c.style ? `Style version ${c.style}` : "No style yet"}, {c.projects} {c.projects === 1 ? "project" : "projects"}</span>
            </button></li>
          ))}</ul>}
        </div>
        {!d ? id ? <Loading /> : <Empty>{all?.length ? "Choose a client." : "No clients yet. Add one to keep a style for their videos."}</Empty> : (
          <div className="min-w-0 space-y-4">
            {d.suggestions.length > 0 && <section className="card space-y-2 text-sm"><h2 className="font-medium">Seen more than once</h2>
              {d.suggestions.map(s => <div key={s.why} className="flex flex-wrap items-center justify-between gap-2"><span>{s.why}</span><button className="btn" disabled={busy} onClick={() => act({ action: "add", base, rules: s.rules, why: s.why }, "Added to the style.")}>Add to the style</button></div>)}
              <p className="text-xs text-mute">Nothing is added unless you press the button.</p></section>}

            <form key={`${d.client.id}:${base}`} className="card space-y-3" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); try { void act({ action: "save", base, rules: read(f, r), why: pick(f.get("why")) }, "Saved as a new version."); } catch (x: any) { setMsg(x.message); } }}>
              <h2 className="font-medium">Style of {d.client.name}{base ? `, version ${base}` : ""}</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <Choice name="position" text="Caption place" value={r.captions?.position} options={[["bottom", "Bottom"], ["middle", "Middle"], ["top", "Top"]]} />
                <Choice name="size" text="Caption size" value={r.captions?.size} options={[["medium", "Medium"], ["large", "Large"]]} />
                <Choice name="font" text="Caption font" value={r.captions?.font} options={[["poppins", "Poppins"], ["noto", "Noto Sans"]]} />
                <Choice name="animation" text="Caption animation" value={r.captions?.animation} options={[["none", "None"], ["rise", "Rise"], ["word", "Word by word"]]} />
                <Label text="Caption colour"><input name="color" className="field" pattern="#[0-9a-fA-F]{6}" placeholder="#ffffff" title="A colour such as #ffcc00" defaultValue={r.captions?.color} /></Label>
                <Label text="Highlight colour"><input name="highlight" className="field" pattern="#[0-9a-fA-F]{6}" placeholder="#ffcc00" title="A colour such as #ffcc00" defaultValue={r.captions?.highlight} /></Label>
                <Choice name="zoom" text="Zoom" value={r.zoom} options={[["none", "None"], ["slow", "Slow"], ["punch", "Punch in"]]} />
                <Choice name="transition" text="Between clips" value={r.transition} options={[["cut", "Cut"], ["fade", "Fade"], ["crossfade", "Crossfade"]]} />
                <Choice name="pace" text="Pace" value={r.pace} options={[["fast", "Fast"], ["medium", "Medium"], ["slow", "Slow"]]} />
                <Choice name="picture" text="Picture colour" value={r.color} options={[["none", "As recorded"], ["natural", "Natural"], ["warm", "Warm"], ["cool", "Cool"], ["punchy", "Punchy"]]} />
                <Label text="Brand on screen"><input name="brand" className="field" maxLength={40} defaultValue={r.brand} /></Label>
                <Label text="Usual length in seconds"><input name="targetSec" type="number" min={5} max={600} className="field" defaultValue={r.targetSec} /></Label>
              </div>
              <Label text="Rules in words, one on each line. Only an AI model can follow these."><textarea name="rules" className="field" rows={3} defaultValue={r.rules?.join("\n")} placeholder="Never show prices on screen" /></Label>
              <Label text="Spellings in captions, one on each line: heard = written"><textarea name="spellings" className="field" rows={3} defaultValue={r.spellings?.map(s => `${s.heard} = ${s.written}`).join("\n")} placeholder="green lif = Green Leaf" /></Label>
              <details><summary className="cursor-pointer text-sm">Graphics never to use{r.avoid?.length ? ` (${r.avoid.length})` : ""}</summary>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">{TEMPLATES.filter(t => t !== "talk").map(t => <label key={t} className="flex items-center gap-1.5"><input type="checkbox" name="avoid" value={t} defaultChecked={r.avoid?.includes(t)} />{t}</label>)}</div></details>
              {d.pictures.length > 0 && <fieldset><legend className="mb-1 text-xs font-medium text-mute">Brand pictures, added to every new project of this client</legend>
                <div className="space-y-1 text-sm">{d.pictures.map(p => <label key={p.id} className="flex items-center gap-1.5"><input type="checkbox" name="pictures" value={p.id} defaultChecked={r.pictures?.includes(p.id)} /><span className="break-all">{p.name}</span> <span className="text-xs text-mute">from {p.project}</span></label>)}</div></fieldset>}
              <Label text="Why, for the history"><input name="why" className="field" maxLength={300} /></Label>
              <button className="btn btn-primary" disabled={busy}>Save as version {base + 1}</button>
            </form>

            <section className="card space-y-2 text-sm"><h2 className="font-medium">Versions of this style</h2>
              {!d.styles.length && <p className="text-mute">None yet.</p>}
              {d.styles.map((s, i) => <details key={s.id} open={!i}><summary className="cursor-pointer">Version {s.version}{i ? "" : ", in use"}: <span className="text-mute">{s.why}</span></summary>
                <div className="mt-1 space-y-2 pl-4"><Rules rules={s.rules} />{i > 0 && <button className="btn" disabled={busy} onClick={() => act({ action: "restore", base, version: s.version }, `Version ${s.version} is in use again.`)}>Use version {s.version} again</button>}</div></details>)}
            </section>

            <section className="card space-y-2 text-sm"><h2 className="font-medium">What is remembered</h2>
              {!d.events.length && <p className="text-mute">Nothing yet. Approvals, change requests and caption corrections appear here.</p>}
              <ul className="max-h-96 space-y-2 overflow-y-auto">{d.events.map(e => <li key={e.id} className="flex items-start justify-between gap-2 border-t border-line pt-2">
                <span className="min-w-0 break-words"><span className="font-medium">{WHAT[e.kind]}</span>{e.project && `, ${e.project}`}{e.version ? `, version ${e.version}` : ""}<span className="block text-mute">{e.reason ?? (e.data?.spellings ? e.data.spellings.map(s => `“${s.heard}” to “${s.written}”`).join(", ") : e.kind === "approved" ? `${e.data?.seconds} s, ${e.data?.cutsPerMinute} cuts a minute${e.data?.hook ? `, opens with “${e.data.hook}”` : ""}${e.data?.score !== undefined ? `, automatic check ${e.data.score}` : ""}` : "")}</span></span>
                {e.kind !== "style" && <button className="shrink-0 underline" disabled={busy} onClick={() => act({ action: "forget", event: e.id })}>Forget</button>}</li>)}</ul>
            </section>

            <section className="card space-y-2 text-sm"><h2 className="font-medium">Delete this client</h2>
              <p className="text-mute">Deletes the style, its versions and everything remembered. {d.projects.length ? `The ${d.projects.length === 1 ? "project stays" : `${d.projects.length} projects stay`}, with their videos.` : ""}</p>
              {sure ? <div className="flex gap-2"><button className="btn" disabled={busy} onClick={() => run(async () => { await api(`/api/edit/clients/${id}`, { method: "DELETE" }); setId(""); }, "Client deleted.")}>Delete {d.client.name}</button><button className="btn" onClick={() => setSure(false)}>Keep</button></div> : <button className="btn" onClick={() => setSure(true)}>Delete client</button>}
            </section>
          </div>
        )}
      </div>
    </>
  );
}
