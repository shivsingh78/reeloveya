"use client";
import { useRef, useState } from "react";
import { AudioLines, Image as Picture, Palette, Upload } from "lucide-react";
import { stripOf } from "@/lib/edit/timeline";
import type { EditMedia } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import { stripUrl } from "./glimpse";

type File_ = Omit<EditMedia, "file">;
export type Role = EditMedia["role"];
/** What the panels beside the picture may use: where the playhead is, and the one way to change the timeline. */
export interface Here { clip: string; num: string; source: number; time: number; disabled: boolean; run: (...o: Operation[]) => Promise<boolean>; seek: (t: number) => void; /** the marker used when something is dragged to the picture */ drag: string; /** puts a file on a track of its own, at the playhead or at a time and place */ place: (name: string, t?: number, spot?: { x: number; y: number }) => Promise<boolean> }
export const DRAG = "application/x-reeloveya-media";
const KINDS: [Role | "", string][] = [["", "All"], ["raw", "Footage"], ["broll", "B-roll"], ["music", "Sound"], ["reference", "Reference"], ["lut", "Colour tables"]];
const length = (n: number) => `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, "0")}`;

function Thumb({ url, m }: { url: string; m: File_ }) {
  if (m.role === "music") return <AudioLines aria-hidden className="text-mute" />;
  if (m.role === "lut") return <Palette aria-hidden className="text-mute" />;
  if (!m.probe.duration) return <img alt="" loading="lazy" draggable={false} src={`${url}/media/${m.id}`} className="h-full w-full object-contain" />;
  const s = stripOf(m.probe), n = Math.floor(s.count / 3), h = 72, k = h / s.height;
  return <span aria-hidden className="bg-no-repeat" style={{ width: s.width * k, height: h, backgroundImage: `url("${stripUrl(url, m.id)}")`, backgroundSize: `${s.columns * s.width * k}px ${s.rows * h}px`, backgroundPosition: `-${(n % s.columns) * s.width * k}px -${Math.floor(n / s.columns) * h}px` }} />;
}

/** Every file of the project. Files are added here, by dropping them or by choosing them, and brought into the video. */
export function Library({ url, media, here, rights, onRights, limits, busy, uploading, onFiles, onAsk }: {
  url: string; media: File_[]; here: Here; rights: boolean; onRights: (on: boolean) => void; limits: { maxFileMb: number; maxDurationSec: number }; busy: boolean; uploading?: { name: string; percent: number };
  onFiles: (files: File[], role: Role) => void; /** a change in words, for what has no operation of its own */ onAsk: (text: string) => void;
}) {
  const [find, setFind] = useState(""), [kind, setKind] = useState<Role | "">(""), [role, setRole] = useState<Role>("broll"), [over, setOver] = useState(false), pick = useRef<HTMLInputElement>(null);
  const shown = media.filter(m => (!kind || m.role === kind) && m.name.toLowerCase().includes(find.trim().toLowerCase())), off = here.disabled;
  const add = (m: File_) => m.role === "music" ? { label: "Play throughout", go: () => void here.run({ op: "music", file: m.name, volume: 0.5, fade_in: 1, fade_out: 2, under: 18 }) }
    : m.role === "broll" && m.probe.duration ? { label: `Fill scene ${here.num}`, go: () => onAsk(`add b-roll "${m.name.replace(/\.[^.]+$/, "")}" to clip ${here.num}`) } : undefined;
  return (
    <div className={`min-h-full space-y-3 p-3 ${over ? "bg-accent/10 outline-2 -outline-offset-4 outline-dashed outline-accent" : ""}`} data-testid="library"
      onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); if (rights && !busy) onFiles([...e.dataTransfer.files], role); }}>
      <input type="search" className="field" aria-label="Search the library" placeholder="Search files" value={find} onChange={e => setFind(e.target.value)} />
      <div role="group" aria-label="Kind of file" className="flex flex-wrap gap-1">{KINDS.filter(([k]) => k !== "lut" || media.some(m => m.role === "lut")).map(([k, label]) => { const n = k ? media.filter(m => m.role === k).length : media.length; return <button key={label} type="button" className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{label} <span className="tabular-nums text-mute">{n}</span></button>; })}</div>
      {shown.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">
          {shown.map(m => { const a = add(m), can = m.role !== "reference" && m.role !== "lut" && !off; return (
            <li key={m.id} data-media={m.name} draggable={can} onDragStart={e => { e.dataTransfer.setData(DRAG, m.name); e.dataTransfer.effectAllowed = "copy"; }} className={`min-w-0 overflow-hidden rounded-md border border-line bg-bg ${can ? "cursor-grab" : ""}`}>
              <div className="relative flex h-[72px] items-center justify-center overflow-hidden bg-black"><Thumb url={url} m={m} />{m.probe.duration > 0 && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[11px] tabular-nums">{length(m.probe.duration)}</span>}</div>
              <div className="space-y-1 p-1.5 text-xs"><p className="truncate" title={m.name}>{m.name}</p>{m.role === "reference" ? <p className="text-mute">Measured only</p> : m.role === "lut" ? <button type="button" className="tool w-full justify-center border border-line" disabled={off || busy} onClick={() => void here.run({ op: "color_table", file: m.name, strength: 1 })}>Use on the video</button> : <button type="button" className="tool w-full justify-center border border-line" disabled={off || busy} onClick={() => void here.place(m.name)}>Add at playhead</button>}{a && <button type="button" className="tool w-full justify-center border border-line" disabled={off || busy} onClick={a.go}>{a.label}</button>}</div>
            </li>); })}
        </ul>
      ) : <p className="py-4 text-center text-sm text-mute">{media.length ? "No file matches." : "No files yet."}</p>}
      <div className="space-y-2 rounded-md border border-dashed border-line p-3 text-sm">
        <p className="flex items-center gap-2 font-medium"><Upload size={15} aria-hidden /> Import</p>
        <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={rights} onChange={e => onRights(e.target.checked)} />I have the right to use the videos I upload.</label>
        <label className="block text-xs text-mute">Import as<select className="field mt-1" value={role} onChange={e => setRole(e.target.value as Role)}><option value="broll">B-roll or picture</option><option value="music">Background sound</option><option value="reference">Reference, measured and never copied</option><option value="raw">Raw footage</option><option value="lut">Colour table (.cube)</option></select></label>
        <button type="button" className="btn w-full" disabled={!rights || busy} onClick={() => pick.current?.click()}><Picture size={15} aria-hidden /> Choose files</button>
        <input ref={pick} type="file" hidden multiple data-testid="import" accept={role === "lut" ? ".cube" : role === "music" ? ".mp3,.m4a,.wav,.ogg,.flac" : `.mp4,.mov,.webm${role === "broll" ? ",.png,.jpg,.jpeg" : ""}`} onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) onFiles(files, role); }} />
        {uploading && <div role="status" className="text-xs"><progress className="w-full" max={100} value={uploading.percent} /><p className="truncate text-mute">{uploading.percent < 100 ? `Importing ${uploading.name}, ${uploading.percent}%` : `Checking ${uploading.name}…`}</p></div>}
        <p className="text-xs text-mute">{rights ? "Or drop files anywhere on this panel." : "Confirm your rights first, then choose or drop files."} {role === "raw" ? "New footage joins the edit when you plan again, under Review." : `Up to ${limits.maxFileMb} MB each.`}</p>
      </div>
    </div>
  );
}
