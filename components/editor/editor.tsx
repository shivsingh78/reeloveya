"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui";
import { Timeline } from "@/components/timeline";
import { FPS, place, planDuration, shows } from "@/lib/edit/timeline";
import type { EditMedia, EditPlan } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";
import { Canvas } from "./canvas";
import { Inspector } from "./inspector";
import { Layers, type Selection } from "./layers";
import { Playback, useProxies } from "./playback";
import { useEdits, type SaveState } from "./use-edits";

const WORDS: Record<SaveState, string> = { saved: "All changes saved", unsaved: "Unsaved changes", saving: "Saving…", conflict: "Needs your decision", refused: "Not changed" };
/** A slider or a tick box keeps the focus after it was used, but nobody types into one. */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["TEXTAREA", "SELECT"].includes(t.tagName) || (t instanceof HTMLInputElement && !["range", "checkbox", "color"].includes(t.type)));
const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const KEYS: [string, string][] = [["Space", "Play or stop"], ["Ctrl Z", "Undo"], ["Ctrl Shift Z", "Redo"], ["← →", "One frame back or on"], ["Shift ← →", "One second back or on"], ["S", "Split here"], ["[ and ]", "Start or end the scene here"], ["Delete", "Remove what is selected"], ["Ctrl S", "Save now"], ["Arrow keys on a caption or title", "Move it"]];

/** Editing by hand. Everything goes through the same timeline operations an AI app uses, and no model is ever asked. */
export function Editor({ url, newest, shown, media, ready, can, changed, rendering, upToDate, onSaved, onRender, onSeek, onUnsaved }: {
  url: string; newest: EditPlan; /** the version being looked at; only the newest can be changed */ shown: EditPlan; media: Omit<EditMedia, "file">[]; ready: boolean; can: { undo?: string; redo?: string }; changed: Set<string>;
  rendering: string; upToDate: boolean; onSaved: () => Promise<unknown>; onRender: () => Promise<unknown>; onSeek: (time: number) => void; onUnsaved: (n: boolean) => void;
}) {
  const live = shown.version === newest.version, edits = useEdits(url, newest, onSaved);
  const plan = (live ? edits.plan : shown) ?? shown, placed = useMemo(() => place(plan.clips), [plan.clips]), total = planDuration(plan.clips);
  const [time, setTime] = useState(0.05), [selection, setSelection] = useState<Selection>({ kind: "none" }), [help, setHelp] = useState(false), [play, setPlay] = useState(false);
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
  return (
    <section className="card mb-4 space-y-3" aria-label="Editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" disabled={disabled || !can.undo} title={can.undo && `Takes back: ${can.undo}`} onClick={() => history("undo")}>Undo</button>
          <button type="button" className="btn" disabled={disabled || !can.redo} title={can.redo && `Brings back: ${can.redo}`} onClick={() => history("redo")}>Redo</button>
          <span role="status" data-save={edits.state} className={`text-sm ${edits.state === "saved" ? "text-mute" : edits.state === "saving" ? "text-fg" : "text-amber-300"}`}>{live ? <>{unsaved && edits.state !== "saving" && <span aria-hidden>● </span>}{WORDS[edits.state]}</> : `Version ${shown.version} is an older one and cannot be changed`}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-mute">{rendering || (upToDate && !unsaved ? "The preview shows this version" : "The preview does not show the latest changes")}</span>
          <button type="button" className="btn btn-primary" disabled={!live || !!rendering || (upToDate && !unsaved)} onClick={async () => { if (await flush()) await onRender(); }}>Render Preview</button>
        </div>
      </div>
      {edits.state === "conflict" && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-800 p-3 text-sm"><p>{edits.problem} Your change ({mine}) is not saved yet.</p><span className="flex gap-2"><button type="button" className="btn btn-primary" onClick={edits.insist}>Use mine</button><button type="button" className="btn" onClick={edits.discard}>Keep theirs</button></span></div>}
      {edits.state !== "conflict" && edits.problem && <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><Alert>{edits.problem}</Alert></div>{unsaved && <button type="button" className="btn" onClick={edits.discard}>Discard my change</button>}</div>}

      <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)_18rem]">
        <div className="order-2 lg:order-1"><Layers plan={plan} media={media} clipId={c.id} selection={selection} onSelect={select} run={run} disabled={disabled} /></div>
        <div className="order-1 min-w-0 space-y-2 lg:order-2">
          <Canvas url={url} plan={plan} saved={live ? newest : shown} media={media} at={at} selection={selection} onSelect={select} stage={edits.stage} disabled={disabled} playing={playing} clock={clock}
            video={playing && <Playback url={url} plan={plan} placed={placed} from={t} onTime={(x, draw) => { clock.current?.(x); if (draw) setTime(x); }} onEnd={x => { setTime(x); setPlay(false); }} />} />
          <label className="flex items-center gap-3 text-sm"><span className="w-28 shrink-0 tabular-nums text-mute">{stamp(t)} / {stamp(total)}</span><input type="range" aria-label="Moment of the video" className="w-full accent-[#8b7cf6]" min={0} max={end} step={1 / FPS} value={t} onChange={e => seek(Number(e.target.value))} /></label>
          {play && proxies !== "ready" && <p role="status" className={`text-sm ${proxies === "failed" ? "text-amber-300" : "text-mute"}`}>{proxies === "failed" ? "The footage could not be prepared for playing. Rendered previews still work." : "Preparing the footage for playing. This is needed once for each file…"}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" aria-pressed={play} onClick={toggle}>{play ? "Stop" : "Play"}</button>
            <button type="button" className="btn" disabled={disabled || !split} onClick={() => run({ op: "split", at: source, media: c.mediaId })}>Split here</button>
            <button type="button" className="btn" disabled={disabled || shut("video") || p.i === 0} onClick={() => run({ op: "move", clip: c.id, to: p.i })}>Move earlier</button>
            <button type="button" className="btn" disabled={disabled || shut("video") || p.i === placed.length - 1} onClick={() => run({ op: "move", clip: c.id, to: p.i + 2 })}>Move later</button>
            <button type="button" className="btn" disabled={disabled || shut("video") || placed.length < 2} onClick={() => run({ op: "remove", clips: [c.id] })}>Remove scene</button>
            <button type="button" className="btn" aria-expanded={help} onClick={() => setHelp(!help)}>Shortcuts</button>
          </div>
          {help && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border border-line p-3 text-sm">{KEYS.map(([k, d]) => <div key={k} className="contents"><dt className="font-medium">{k}</dt><dd className="text-mute">{d}</dd></div>)}</dl>}
          <p className="text-xs text-mute">Play shows cuts, framing, zoom and everything on screen at once. Colour, fades between scenes, moving B-roll and the final sound levels are in the rendered preview.</p>
        </div>
        <div className="order-3"><Inspector plan={plan} media={media} at={at} selection={selection} onSelect={select} edits={edits} disabled={disabled} onSeek={seek} /></div>
      </div>
      <h3 className="text-sm font-medium">Timeline <span className="font-normal text-mute">{total.toFixed(1)} s, {plan.clips.length} scenes</span></h3>
      <Timeline plan={plan} placed={placed} total={total} selected={selection.kind === "clip" || selection.kind === "none" ? c.id : ""} changed={changed} time={t} onSelect={x => { setSelection({ kind: "clip" }); seek(x.from + 0.05); }} onPick={select} onSeek={seek} />
    </section>
  );
}
