"use client";
import { useState } from "react";
import { clock } from "@/lib/edit/transcript-check";
import { SCRIPTS, SPOKEN, TRANSCRIBER, scriptFor, whisperCode, type CaptionScript } from "@/lib/edit/languages";
import type { Transcript } from "@/lib/edit/types";

type Project = { language?: string; captionScript?: CaptionScript };
const NAMES: Record<string, string> = { hi: "Hindi", en: "English" };

/** The spoken language and the letters of the captions, for a project that already exists. Neither moves a clip. */
export function LanguagePanel({ project, transcripts, busy, save, transcribe, operate }: {
  project: Project; transcripts: Transcript[]; busy: boolean;
  save: (body: { language?: string }) => void; transcribe?: () => void; operate?: (op: { op: string; script?: CaptionScript }) => void;
}) {
  const [open, setOpen] = useState(false), heard = transcripts.filter(t => t.status !== "no-audio");
  const stale = heard.some(t => t.status !== "done" || whisperCode(t.language) !== whisperCode(project.language) || (t.version ?? 0) < TRANSCRIBER);
  const warnings = heard.flatMap(t => t.warnings ?? []);
  return (
    <details className="rounded border border-line" open={open || stale} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer p-2 text-sm font-medium">Language{warnings.length > 0 && <span className="ml-2 text-xs font-normal text-amber-300">{warnings.length} to check</span>}</summary>
      <div className="space-y-2 p-2 pt-0 text-sm">
        <label className="block text-xs text-mute">Spoken in the footage
          <select aria-label="Spoken language" className="field mt-1" disabled={busy} value={project.language ?? ""} onChange={e => save({ language: e.target.value })}>
            {SPOKEN.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select></label>
        {heard.map((t, i) => <p key={i} className="text-xs text-mute">Transcript: {t.status === "done" ? `${NAMES[t.heard ?? whisperCode(t.language)] ?? t.heard ?? (whisperCode(t.language) || "language detected automatically")}. ${t.detail}` : t.detail}</p>)}
        {warnings.length > 0 && <ul aria-label="Transcript warnings" className="max-h-32 space-y-1 overflow-y-auto text-xs text-amber-300">{warnings.map((w, i) => <li key={i}>{clock(w.start)} to {clock(w.end)}: {w.note}</li>)}</ul>}
        {transcribe && stale && <button type="button" className="btn w-full" disabled={busy} onClick={transcribe}>Transcribe again</button>}
        {operate && <>
          <button type="button" className="btn w-full" disabled={busy || stale} onClick={() => operate({ op: "captions_from_transcript" })}>Use the transcript for captions</button>
          <p className="text-xs text-mute">Replaces caption text with the latest transcript. Lines you corrected stay, clips do not move, and Undo brings the old captions back.</p>
          <div role="group" aria-label="Caption letters" className="flex gap-2">
            {SCRIPTS.map(s => <button key={s.id} type="button" className="btn flex-1" aria-pressed={scriptFor(project) === s.id} disabled={busy} onClick={() => operate({ op: "caption_script", script: s.id })}>{s.label}</button>)}
          </div>
        </>}
      </div>
    </details>
  );
}
