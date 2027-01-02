"use client";
/** The words heard in the footage: click to go there, correct them, search and replace, hear a part again. Times shown are
 *  those of the recording; playing goes to where that moment is in the video. */
import { useMemo, useState } from "react";
import { SPOKEN } from "@/lib/edit/languages";
import { clock } from "@/lib/edit/transcript-check";
import { bare, type TranscriptOp } from "@/lib/edit/transcript-edit";
import { place } from "@/lib/edit/timeline";
import type { EditPlan, Transcript } from "@/lib/edit/types";

export type Heard = { mediaId: string; name: string; transcript: Transcript; revision?: number; unapplied?: [number, number]; history?: { note?: string; at?: string }[]; redo?: number };
type Change = { ops?: TranscriptOp[]; action?: "undo" | "redo" | "apply"; restore?: number };
const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

export function TranscriptPanel({ sources, plan, time, seek, busy, change, again }: {
  sources: Heard[]; plan: EditPlan; time: number; seek: (t: number) => void; busy: boolean;
  change: (body: Change & { media: string; base: number; captions: boolean }) => Promise<boolean>;
  again: (section: { media: string; from: number; to: number; language?: string }) => void;
}) {
  const [media, setMedia] = useState(""), [find, setFind] = useState(""), [put, setPut] = useState(""), [captions, setCaptions] = useState(true);
  const [word, setWord] = useState<{ s: number; w: number; text: string; start: string; end: string } | null>(null);
  const [line, setLine] = useState<{ s: number; text: string } | null>(null), [add, setAdd] = useState<{ from: number; to: number; text: string } | null>(null);
  const [part, setPart] = useState<{ from: string; to: string; language: string }>({ from: "", to: "", language: "" });
  const src = sources.find(s => s.mediaId === media) ?? sources[0], placed = useMemo(() => place(plan.clips), [plan.clips]);
  if (!src) return <p className="p-3 text-sm text-mute">No transcript yet. Analyse the footage first.</p>;
  const t = src.transcript, send = (body: Change) => change({ ...body, media: src.mediaId, base: src.revision ?? 0, captions });
  const done = async (body: Change) => { if (await send(body)) { setWord(null); setLine(null); setAdd(null); } };

  // Where a moment of the recording is in the video, and the other way round.
  const inVideo = (at: number) => { const p = placed.find(p => p.c.mediaId === src.mediaId && at >= p.c.start - 0.001 && at < p.c.end); return p && p.from + (at - p.c.start) / (p.c.speed ?? 1); };
  const go = (at: number) => { const to = inVideo(at); if (to !== undefined) seek(to + 0.001); };
  const here = placed.findLast(p => p.from <= time + 1e-6), now = here?.c.mediaId === src.mediaId ? here.c.start + (time - here.from) * (here.c.speed ?? 1) : -1;
  const wanted = find.split(/\s+/).map(bare).filter(Boolean);
  const hits = new Set<string>();
  if (wanted.length) t.segments.forEach((s, i) => s.words.forEach((_, j) => { if (wanted.every((w, k) => bare(s.words[j + k]?.word ?? "") === w || (wanted.length === 1 && bare(s.words[j].word).includes(w)))) wanted.forEach((_w, k) => hits.add(`${i}.${j + k}`)); }));
  const pick = (from: number, to: number) => setPart(p => ({ ...p, from: from.toFixed(1), to: to.toFixed(1) }));

  return (
    <div className="space-y-3 p-3 text-sm">
      {sources.length > 1 && <select aria-label="Footage" className="field" value={src.mediaId} onChange={e => { setMedia(e.target.value); setWord(null); setLine(null); }}>{sources.map(s => <option key={s.mediaId} value={s.mediaId}>{s.name}</option>)}</select>}
      <div className="space-y-2">
        <input aria-label="Search transcript" className="field" placeholder="Search the words" value={find} onChange={e => setFind(e.target.value)} />
        {wanted.length > 0 && <>
          <p role="status" className="text-xs text-mute">{hits.size} word(s) found</p>
          <div className="flex gap-2">
            <input aria-label="Replace with" className="field" placeholder="Replace with" value={put} onChange={e => setPut(e.target.value)} />
            <button type="button" className="btn shrink-0" disabled={busy || !hits.size} onClick={() => done({ ops: [{ op: "replace", find, with: put }] })}>Replace all</button>
          </div></>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="tool" disabled={busy || !src.history?.length} onClick={() => done({ action: "undo" })}>Undo transcript</button>
        <button type="button" className="tool" disabled={busy || !src.redo} onClick={() => done({ action: "redo" })}>Redo transcript</button>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={captions} onChange={e => setCaptions(e.target.checked)} />Also update captions</label>
      </div>
      {src.unapplied && <button type="button" className="btn w-full" disabled={busy} onClick={() => change({ action: "apply", media: src.mediaId, base: src.revision ?? 0, captions: true })}>Update captions for {stamp(src.unapplied[0])} to {stamp(src.unapplied[1])}</button>}

      {!!t.warnings?.length && <ul aria-label="To check" className="space-y-1 text-xs text-amber-300">{t.warnings.map((w, i) => (
        <li key={i} className="rounded border border-amber-300/30 p-1.5">
          <button type="button" className="text-left underline" onClick={() => { go(w.start); pick(w.start, w.end); }}>{clock(w.start)} to {clock(w.end)}</button>: {w.note}
          <span className="mt-1 flex gap-3 text-mute">
            {(w.kind === "missing" || w.kind === "no-words") && <button type="button" className="underline" onClick={() => setAdd({ from: w.start, to: w.end, text: "" })}>Type the words</button>}
            <button type="button" className="underline" disabled={busy} onClick={() => done({ ops: [{ op: "dismiss", warning: i }] })}>Dismiss</button>
          </span>
        </li>))}</ul>}
      {add && <div className="space-y-2 rounded border border-line p-2">
        <textarea aria-label="Words said" className="field" rows={2} placeholder={`What is said from ${stamp(add.from)} to ${stamp(add.to)}`} value={add.text} onChange={e => setAdd({ ...add, text: e.target.value })} />
        <div className="flex gap-2"><button type="button" className="btn btn-primary" disabled={busy || !add.text.trim()} onClick={() => done({ ops: [{ op: "add", start: add.from, end: add.to, text: add.text }] })}>Add words</button><button type="button" className="btn" onClick={() => setAdd(null)}>Cancel</button></div>
      </div>}

      <ol aria-label="Transcript" className="space-y-2">{t.segments.map((s, i) => (
        <li key={i} className="rounded border border-line p-2">
          <div className="mb-1 flex items-center gap-2 text-xs text-mute">
            <button type="button" className="tabular-nums underline" onClick={() => go(s.start)}>{stamp(s.start)}</button>
            {inVideo(s.start) === undefined && inVideo(s.end - 0.05) === undefined && <span>not in the video</span>}
            <button type="button" className="ml-auto underline" onClick={() => { setLine({ s: i, text: s.text }); setWord(null); }}>Edit line</button>
            <button type="button" className="underline" onClick={() => pick(s.start, s.end)}>Choose</button>
          </div>
          {line?.s === i ? <div className="space-y-2">
            <textarea aria-label="Line text" className="field" rows={3} value={line.text} onChange={e => setLine({ s: i, text: e.target.value })} />
            <div className="flex gap-2"><button type="button" className="btn btn-primary" disabled={busy} onClick={() => done({ ops: [{ op: "segment", segment: i, text: line.text }] })}>Save line</button><button type="button" className="btn" onClick={() => setLine(null)}>Cancel</button></div>
          </div> : <p className="leading-7">{s.words.map((w, j) => {
            const doubt = (w.p ?? 1) < 0.5, said = now >= w.start && now < w.end, chosen = word?.s === i && word.w === j;
            return <span key={j}><button type="button" title={`${stamp(w.start)} to ${stamp(w.end)}${doubt ? ", unsure" : ""}`} aria-pressed={chosen}
              className={`rounded px-0.5 ${chosen ? "bg-accent text-white" : hits.has(`${i}.${j}`) ? "bg-amber-400/40" : said ? "bg-white/20" : ""} ${doubt ? "underline decoration-amber-300 decoration-dotted underline-offset-4" : ""} ${inVideo((w.start + w.end) / 2) === undefined ? "text-mute" : ""}`}
              onClick={() => { go(w.start); setLine(null); setWord({ s: i, w: j, text: w.word, start: String(Math.round(w.start * 1000) / 1000), end: String(Math.round(w.end * 1000) / 1000) }); }}>{w.word}</button>{" "}</span>;
          })}</p>}
          {word?.s === i && <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={e => { e.preventDefault(); void done({ ops: [{ op: "word", segment: i, word: word.w, text: word.text, start: Number(word.start), end: Number(word.end) }] }); }}>
            <label className="col-span-2 text-xs text-mute">Word<input aria-label="Word" className="field mt-1" value={word.text} maxLength={60} onChange={e => setWord({ ...word, text: e.target.value })} /></label>
            <label className="text-xs text-mute">Starts (s)<input aria-label="Word start" type="number" step="0.01" min="0" className="field mt-1" value={word.start} onChange={e => setWord({ ...word, start: e.target.value })} /></label>
            <label className="text-xs text-mute">Ends (s)<input aria-label="Word end" type="number" step="0.01" min="0" className="field mt-1" value={word.end} onChange={e => setWord({ ...word, end: e.target.value })} /></label>
            <button type="submit" className="btn btn-primary" disabled={busy}>Save word</button>
            <button type="button" className="btn" disabled={busy} onClick={() => done({ ops: [{ op: "word", segment: i, word: word.w, text: "" }] })}>Delete word</button>
          </form>}
        </li>))}</ol>

      <fieldset className="space-y-2 rounded border border-line p-2">
        <legend className="px-1 text-xs text-mute">Transcribe one part again</legend>
        <div className="grid grid-cols-2 gap-2">
          <input aria-label="From second" type="number" step="0.1" min="0" className="field" placeholder="From (s)" value={part.from} onChange={e => setPart({ ...part, from: e.target.value })} />
          <input aria-label="To second" type="number" step="0.1" min="0" className="field" placeholder="To (s)" value={part.to} onChange={e => setPart({ ...part, to: e.target.value })} />
        </div>
        <select aria-label="Language of this part" className="field" value={part.language} onChange={e => setPart({ ...part, language: e.target.value })}>
          <option value="">The project&apos;s language</option>{SPOKEN.filter(l => l.id).map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <button type="button" className="btn w-full" disabled={busy || !(Number(part.to) - Number(part.from) >= 0.5)} onClick={() => again({ media: src.mediaId, from: Number(part.from), to: Number(part.to), ...(part.language ? { language: part.language } : {}) })}>Transcribe this part</button>
        <p className="text-xs text-mute">Replaces only the words in that stretch. Undo transcript brings the old ones back.</p>
      </fieldset>

      {!!src.history?.length && <details><summary className="cursor-pointer text-xs text-mute">Earlier transcripts ({src.history.length})</summary>
        <ol className="mt-1 space-y-1 text-xs">{src.history.map((h, i) => <li key={i} className="flex justify-between gap-2"><span>{h.note ?? "First transcript"}</span><button type="button" className="underline" disabled={busy} onClick={() => done({ restore: i })}>Go back to this</button></li>)}</ol></details>}
    </div>
  );
}
