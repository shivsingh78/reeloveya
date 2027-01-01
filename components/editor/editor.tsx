"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Grid2x2, Maximize, Minimize, Play, Redo2, Square, StepBack, StepForward, Undo2 } from "lucide-react";
import { Alert } from "@/components/ui";
import { FPS, place, planDuration, shows } from "@/lib/edit/timeline";
import type { EditMedia, EditPlan } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import { Canvas } from "./canvas";
import { Inspector } from "./inspector";
import { Layers, type Selection } from "./layers";
import { Playback, useProxies } from "./playback";
import { DRAG, type Here } from "./library";
import { Timeline } from "./timeline";
import { OpenProjects } from "./projects";
import { Tabs, Workspace, type Tab } from "./workspace";
import { useEdits, type SaveState } from "./use-edits";

const WORDS: Record<SaveState, string> = { saved: "All changes saved", unsaved: "Unsaved changes", saving: "Saving…", conflict: "Needs your decision", refused: "Not changed" };
/** A slider or a tick box keeps the focus after it was used, but nobody types into one. */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["TEXTAREA", "SELECT"].includes(t.tagName) || (t instanceof HTMLInputElement && !["range", "checkbox", "color"].includes(t.type)));
const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const KEYS: [string, string][] = [["Space", "Play or stop"], ["Ctrl Z", "Undo"], ["Ctrl Shift Z", "Redo"], ["← →", "One frame back or on"], ["Shift ← →", "One second back or on"], ["S", "Split here"], ["[ and ]", "Start or end the scene here"], ["Delete", "Remove what is selected"], ["Ctrl S", "Save now"], ["Ctrl and wheel on the timeline", "Zoom the timeline"], ["Alt while dragging", "Do not settle on the middle"], ["Arrow keys on a caption or title", "Move it"]];

/** Editing by hand. Everything goes through the same timeline operations an AI app uses, and no model is ever asked. */
export function Editor({ url, newest, shown, media, ready, can, changed, rendering, upToDate, onSaved, onRender, onSeek, onUnsaved, title, notices, words, left, middle, assistant, review }: {
  url: string; newest: EditPlan; /** the version being looked at; only the newest can be changed */ shown: EditPlan; media: Omit<EditMedia, "file">[]; ready: boolean; can: { undo?: string; redo?: string }; changed: Set<string>;
  rendering: string; upToDate: (sharp: boolean) => boolean; onSaved: () => Promise<unknown>; onRender: (sharp: boolean) => Promise<unknown>; onSeek: (time: number) => void; onUnsaved: (n: boolean) => void;
  title: React.ReactNode; notices: React.ReactNode; words: Map<string, number[]>; left: (h: Here, plan: EditPlan) => Tab[]; /** other views in the place of the picture */ middle: { id: string; label: string; body: (h: Here) => React.ReactNode }[]; assistant: (h: Here) => React.ReactNode; review: React.ReactNode;
}) {
  const [sharp, setSharp] = useState(false), [full, setFull] = useState(false);
  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const live = shown.version === newest.version, edits = useEdits(url, newest, onSaved);
  const plan = (live ? edits.plan : shown) ?? shown, placed = useMemo(() => place(plan.clips), [plan.clips]), total = planDuration(plan.clips);
  const [time, setTime] = useState(0.05), [selection, setSelection] = useState<Selection>({ kind: "none" }), [help, setHelp] = useState(false), [play, setPlay] = useState(false);
  const [leftTab, setLeft] = useState("media"), [rightTab, setRight] = useState("assistant"), [view, setView] = useState("edit"), [guides, setGuides] = useState(false);
  const clock = useRef<((t: number) => void) | null>(null), proxies = useProxies(url, plan.sources, play), playing = play && proxies === "ready";
  const last = placed.at(-1)!, end = Math.max(0, last.from + last.length - 1 / FPS), t = Math.min(time, end), p = placed.findLast(x => x.from <= t + 1e-6) ?? placed[0];
  const at = useMemo(() => ({ p, time: t }), [p, t]), disabled = !live || !ready, unsaved = edits.pending.length > 0;
  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);
  const seek = useCallback((to: number) => { setPlay(false); const x = Math.max(0, Math.min(end, to)); setTime(x); onSeek(x); }, [end, onSeek]);
  const select = useCallback((s: Selection) => {
    setSelection(s);
    // Something chosen in the list is brought into view.
    const e = s.kind === "layer" ? plan.elements?.find(x => x.id === s.id) : undefined, when = e && shows(placed, e);
    if (when && (t < when.from || t >= when.to)) seek(when.from + Math.min(0.1, (when.to - when.from) / 2));
    if (s.kind === "endcard" && last.c.tail) seek(last.from + last.length - 0.5);
  }, [plan, placed, t, seek, last]);
  // What was selected may be gone in a newer version.
  useEffect(() => { if ((selection.kind === "layer" && !plan.elements?.some(e => e.id === selection.id)) || (selection.kind === "line" && !plan.clips.find(c => c.id === selection.clip)?.captions[selection.line - 1])) setSelection({ kind: "none" }); }, [plan, selection]);

  const c = p.c, source = Math.round((c.start + (t - p.from) * (c.speed ?? 1)) * 1000) / 1000, shut = (l: string) => !!plan.locks?.includes(l);
  const split = source - c.start >= 0.3 && c.end - source >= 0.3 && !shut("video");
  const { run, flush } = edits;
  // A change ends playing, so what is seen is never an older timeline.
  useEffect(() => setPlay(false), [plan]);
  const toggle = () => { if (!play && t >= end - 0.05) setTime(0); setPlay(!play); };
  const history = async (op: "undo" | "redo") => { await run({ op }); };
  const remove = () => {
    const s = selection, o: Operation | undefined = s.kind === "line" ? { op: "caption_edit", clip: s.clip, line: s.line, text: "" } : s.kind === "layer" ? { op: "layer_remove", layer: s.id } : s.kind === "graphics" ? { op: "graphic", clip: s.clip, template: "talk" } : s.kind === "clip" && plan.clips.length > 1 ? { op: "remove", clips: [c.id] } : undefined;
    if (o) void run(o);
  };
  const act = useRef<(e: KeyboardEvent) => void>(() => {});
  act.current = e => {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === "s") { e.preventDefault(); if (!disabled) void flush(); return; }
    if (typing(e.target)) return;
    if (mod && (k === "z" || k === "y")) { e.preventDefault(); if (disabled) return; const op = k === "y" || e.shiftKey ? "redo" : "undo"; if (can[op]) void history(op); return; }
    if (mod || e.altKey) return;
    if ((k === "arrowleft" || k === "arrowright") && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); seek(t + (k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / FPS)); return; }
    if (k === " " && !(e.target instanceof HTMLElement && e.target.closest("button,summary,a"))) { e.preventDefault(); toggle(); return; }
    if (disabled) return;
    if (k === "s" && split) void run({ op: "split", at: source, media: c.mediaId });
    else if (k === "[" && c.end - source >= 0.3 && source > c.start) void run({ op: "trim", clip: c.id, start: source, end: c.end });
    else if (k === "]" && source - c.start >= 0.3) void run({ op: "trim", clip: c.id, start: c.start, end: source });
    else if (k === "delete") remove();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => act.current(e); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);

  const mine = edits.pending.map(o => o.op === "caption_edit" && o.text !== undefined ? `"${o.text}"` : o.op.replaceAll("_", " ")).join(", ");
  const here: Here = { clip: c.id, num: c.id.slice(1), source: Math.min(Math.max(source, c.start), Math.max(c.start, Math.round((c.end - 0.1) * 1000) / 1000)), time: t, disabled, run, seek, drag: DRAG };
  const choose = (s: Selection) => { select(s); if (s.kind !== "none") setRight("properties"); };
  const dropped = (e: React.DragEvent) => {
    const name = e.dataTransfer.getData(DRAG), box = e.currentTarget.querySelector('[data-testid="canvas"]')?.getBoundingClientRect();
    if (!name || !box) return;
    e.preventDefault();
    const at = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
    void run({ op: "layer_add", kind: "image", clip: c.id, at: here.source, picture: name, seconds: 3, x: at((e.clientX - box.left) / box.width), y: at((e.clientY - box.top) / box.height) });
  };
  const views = [{ id: "edit", label: "Edit" }, ...middle], showing = views.some(v => v.id === view) ? view : "edit";
  return (
    <Workspace
      top={<>
        <OpenProjects />
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-panel px-3 py-1.5">
          {title}
          <label className="flex items-center text-xs text-mute">Format<select aria-label="Format" className="field ml-2 w-auto" value={plan.aspect} disabled={disabled || shut("video")} onChange={e => void run({ op: "aspect", value: e.target.value as EditPlan["aspect"] })}><option value="9:16">9:16 vertical</option><option value="1:1">1:1 square</option><option value="16:9">16:9 wide</option></select></label>
          <span className="flex items-center gap-1">
            <button type="button" className="tool" disabled={disabled || !can.undo} title={can.undo && `Takes back: ${can.undo}`} onClick={() => history("undo")}><Undo2 size={15} aria-hidden />Undo</button>
            <button type="button" className="tool" disabled={disabled || !can.redo} title={can.redo && `Brings back: ${can.redo}`} onClick={() => history("redo")}><Redo2 size={15} aria-hidden />Redo</button>
          </span>
          <span role="status" data-save={edits.state} className={`text-xs ${edits.state === "saved" ? "text-mute" : edits.state === "saving" ? "text-fg" : "text-amber-300"}`}>{live ? <>{unsaved && edits.state !== "saving" && <span aria-hidden>● </span>}{WORDS[edits.state]}</> : `Version ${shown.version} is an older one and cannot be changed`}</span>
          <span className="flex-1" />
          <span className="text-xs text-mute">{rendering || (upToDate(false) && !unsaved ? "The preview shows this version" : "The preview does not show the latest changes")}</span>
          <select aria-label="Preview quality" title="Full size takes longer, and makes the export faster" className="field w-auto" value={sharp ? "sharp" : "quick"} onChange={e => setSharp(e.target.value === "sharp")}><option value="quick">Quick preview</option><option value="sharp">Full size preview</option></select>
          <button type="button" className="btn btn-primary" disabled={!live || !!rendering || (upToDate(sharp) && !unsaved)} onClick={async () => { if (await flush()) await onRender(sharp); }}>Render Preview</button>
          <button type="button" className="btn" onClick={() => { setView("preview"); setRight("review"); }}>Review and approve</button>
          <button type="button" className="tool" aria-label={full ? "Leave fullscreen" : "Fullscreen"} onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>{full ? <Minimize size={15} /> : <Maximize size={15} />}</button>
        </header>
        {notices}
        {edits.state === "conflict" && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-800 bg-amber-950/40 px-3 py-2 text-sm"><p>{edits.problem} Your change ({mine}) is not saved yet.</p><span className="flex gap-2"><button type="button" className="btn btn-primary" onClick={edits.insist}>Use mine</button><button type="button" className="btn" onClick={edits.discard}>Keep theirs</button></span></div>}
        {edits.state !== "conflict" && edits.problem && <div className="flex items-start gap-2 px-3 py-2"><div className="min-w-0 flex-1"><Alert>{edits.problem}</Alert></div>{unsaved && <button type="button" className="btn" onClick={edits.discard}>Discard my change</button>}</div>}
      </>}
      left={<Tabs name="Library" open={leftTab} onOpen={setLeft} tabs={left(here, plan)} />}
      center={<>
        <div role="group" aria-label="View" className="flex shrink-0 items-center gap-1 border-b border-line bg-panel px-2 py-1">
          {views.map(v => <button key={v.id} type="button" data-view={v.id} className="tool" aria-pressed={showing === v.id} onClick={() => setView(v.id)}>{v.label}</button>)}
          <span className="flex-1" />
          {showing === "edit" && <button type="button" className="tool" aria-pressed={guides} onClick={() => setGuides(!guides)} title="Where words stay clear of an app's own buttons"><Grid2x2 size={14} aria-hidden /> Safe area</button>}
        </div>
        <div hidden={showing !== "edit"} className={showing === "edit" ? "flex min-h-0 flex-1 flex-col" : ""}>
          <div className="flex min-h-0 flex-1 flex-col p-3" data-testid="stage" onDragOver={e => { if (!disabled && e.dataTransfer.types.includes(DRAG)) e.preventDefault(); }} onDrop={dropped}>
            <Canvas url={url} plan={plan} saved={live ? newest : shown} media={media} at={at} selection={selection} onSelect={choose} stage={edits.stage} disabled={disabled} playing={playing} clock={clock} guides={guides}
              video={playing && <Playback url={url} plan={plan} placed={placed} from={t} onTime={(x, draw) => { clock.current?.(x); if (draw) setTime(x); }} onEnd={x => { setTime(x); setPlay(false); }} />} />
          </div>
          <div className="shrink-0 space-y-1 border-t border-line bg-panel px-3 py-1.5">
            <div className="flex items-center gap-2">
              <button type="button" className="tool" aria-label="One frame back" onClick={() => seek(t - 1 / FPS)}><StepBack size={15} /></button>
              <button type="button" className="btn" aria-pressed={play} onClick={toggle}>{play ? <Square size={13} aria-hidden /> : <Play size={13} aria-hidden />}{play ? "Stop" : "Play"}</button>
              <button type="button" className="tool" aria-label="One frame on" onClick={() => seek(t + 1 / FPS)}><StepForward size={15} /></button>
              <span className="shrink-0 text-xs tabular-nums text-mute">{stamp(t)} / {stamp(total)}</span>
              <input type="range" aria-label="Moment of the video" className="min-w-0 flex-1 accent-[var(--color-accent)]" min={0} max={end} step={1 / FPS} value={t} onChange={e => seek(Number(e.target.value))} />
            </div>
            <div className="flex flex-wrap gap-0.5">
              <button type="button" className="tool" disabled={disabled || !split} onClick={() => run({ op: "split", at: source, media: c.mediaId })}>Split here</button>
              <button type="button" className="tool" disabled={disabled || shut("video") || p.i === 0} onClick={() => run({ op: "move", clip: c.id, to: p.i })}>Move earlier</button>
              <button type="button" className="tool" disabled={disabled || shut("video") || p.i === placed.length - 1} onClick={() => run({ op: "move", clip: c.id, to: p.i + 2 })}>Move later</button>
              <button type="button" className="tool" disabled={disabled || shut("video") || placed.length < 2} onClick={() => run({ op: "remove", clips: [c.id] })}>Remove scene</button>
              <button type="button" className="tool" aria-expanded={help} onClick={() => setHelp(!help)}>Shortcuts</button>
            </div>
            {play && proxies !== "ready" && <p role="status" className={`text-xs ${proxies === "failed" ? "text-amber-300" : "text-mute"}`}>{proxies === "failed" ? "The footage could not be prepared for playing. Rendered previews still work." : "Preparing the footage for playing. This is needed once for each file…"}</p>}
            {help && <div className="max-h-48 overflow-y-auto rounded border border-line p-2 text-xs"><dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{KEYS.map(([k, d]) => <div key={k} className="contents"><dt className="font-medium">{k}</dt><dd className="text-mute">{d}</dd></div>)}</dl><p className="mt-2 text-mute">Play shows cuts, framing, zoom and everything on screen at once. Colour, fades between scenes, moving B-roll and the final sound levels are in the rendered preview.</p></div>}
          </div>
        </div>
        {middle.map(v => <div key={v.id} data-view-panel={v.id} hidden={showing !== v.id} className={showing === v.id ? "min-h-0 flex-1 overflow-y-auto p-3" : ""}>{v.body(here)}</div>)}
      </>}
      right={<Tabs name="Assistant and properties" open={rightTab} onOpen={setRight} tabs={[
        { id: "assistant", label: "Assistant", body: assistant(here) },
        { id: "properties", label: "Properties", body: <div className="space-y-4 p-3"><Layers plan={plan} media={media} clipId={c.id} selection={selection} onSelect={select} run={run} disabled={disabled} /><Inspector plan={plan} media={media} at={at} selection={selection} onSelect={select} edits={edits} disabled={disabled} onSeek={seek} /></div> },
        { id: "review", label: "Review", body: review },
      ]} />}
      bottom={<Timeline url={url} plan={plan} placed={placed} media={media} words={words} total={total} selected={selection.kind === "clip" || selection.kind === "none" ? c.id : ""} selection={selection} changed={changed} time={t} playing={playing} disabled={disabled} run={run} onSelect={x => { setSelection({ kind: "clip" }); seek(x.from + 0.05); }} onPick={choose} onSeek={seek} />}
    />
  );
}
