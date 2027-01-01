"use client";
import { useState } from "react";
import { api } from "@/components/ui";
import type { EditJob } from "@/lib/edit/types";

interface Offer { stills: number; provider?: string; name?: string; cloud?: boolean; most?: number; problem?: string }
/** Every scene at a glance, and a model's opinion of them if the person asks for one. */
export function SceneSheet({ url, sheets, look, job, onLook }: { url: string; sheets: { scenes: number[] }[]; look?: NonNullable<EditJob["info"]>["look"]; job: string; onLook?: () => unknown }) {
  const [offer, setOffer] = useState<Offer>(), [busy, setBusy] = useState<AbortController>(), [msg, setMsg] = useState("");
  const ask = async () => { setMsg(""); try { setOffer(await api<Offer>(`${url}/jobs/${job}/look`)); } catch (e: any) { setMsg(e.message); } };
  const go = async () => {
    const stop = new AbortController(); setBusy(stop); setMsg("");
    try {
      const r = await fetch(`${url}/jobs/${job}/look`, { method: "POST", signal: stop.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: offer?.provider }) }), said = await r.json();
      if (!r.ok) throw new Error(said.error); setOffer(undefined); await onLook?.();
    } catch (e: any) { setMsg(stop.signal.aborted ? "Stopped. If the request had already arrived, it may still be charged." : e.message); }
    setBusy(undefined);
  };
  return (
    <details className="rounded-lg border border-line p-3 text-sm">
      <summary className="cursor-pointer font-medium">All scenes at a glance</summary>
      {sheets.map((s, i) => <figure key={i} className="mt-2"><img src={`${url}/jobs/${job}/sheet?n=${i + 1}`} loading="lazy" alt={`Stills of scenes ${s.scenes[0]} to ${s.scenes.at(-1)}`} className="w-full rounded" /><figcaption className="mt-1 text-xs text-mute">Scenes {s.scenes[0]} to {s.scenes.at(-1)}, left to right, then down</figcaption></figure>)}
      {look && <div className="mt-3"><p className="font-medium">What {look.model} saw</p>{look.notes.length ? <ul className="mt-1 list-disc space-y-1 pl-4">{look.notes.map((n, i) => <li key={i} className="break-words">Scene {n.scene}: {n.text}</li>)}</ul> : <p className="text-mute">Nothing to point out.</p>}<p className="mt-1 text-xs text-mute">An opinion from {look.stills} stills{look.usd ? `, $${look.usd.toFixed(3)}` : ""}. It can be wrong, and it does not count in the score.</p></div>}
      {onLook && !offer && !busy && <button className="btn mt-3" onClick={ask}>Ask an AI to look{look ? " again" : ""}</button>}
      {offer && !busy && <div className="mt-3 rounded-lg border border-line p-3">
        {offer.problem ? <p>{offer.problem}.</p> : <>
          <p>{offer.cloud ? `This sends ${offer.stills} small stills of this video, with its people and captions, to ${offer.name}. It costs at most $${offer.most!.toFixed(2)}, usually far less. No video, sound or other project is sent.` : `The model on this computer looks at ${offer.stills} small stills. Nothing is sent out. It needs a model that can see pictures, and can take minutes.`}</p>
          <button className="btn btn-primary mt-2" onClick={go}>{offer.cloud ? `Send the stills to ${offer.name}` : "Look"}</button></>}
        <button className="btn ml-2 mt-2" onClick={() => setOffer(undefined)}>{offer.problem ? "Close" : "No"}</button></div>}
      {busy && <p role="status" className="mt-3">Looking… <button className="btn ml-2" onClick={() => busy.abort()}>Stop</button></p>}
      {msg && <p role="alert" className="mt-2 text-rose-300">{msg}</p>}
    </details>
  );
}
