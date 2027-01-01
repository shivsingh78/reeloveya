"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export interface Tab { id: string; label: string; body: React.ReactNode }
/** Panels behind tabs. All of them stay in the page, so what was typed in one is still there when it is opened again. */
export function Tabs({ name, tabs, open, onOpen }: { name: string; tabs: Tab[]; open: string; onOpen: (id: string) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const key = (e: React.KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    const next = tabs[(tabs.findIndex(t => t.id === open) + by + tabs.length) % tabs.length];
    onOpen(next.id); (list.current?.querySelector(`[data-tab="${next.id}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={list} role="tablist" aria-label={name} onKeyDown={key} className="flex shrink-0 overflow-x-auto border-b border-line px-1">
        {tabs.map(t => <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} data-tab={t.id} aria-controls={`panel-${t.id}`} aria-selected={t.id === open} tabIndex={t.id === open ? 0 : -1} onClick={() => onOpen(t.id)} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium ${t.id === open ? "border-accent text-fg" : "border-transparent text-mute hover:text-fg"}`}>{t.label}</button>)}
      </div>
      {tabs.map(t => <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={t.id !== open} className="min-h-0 flex-1 overflow-y-auto">{t.body}</div>)}
    </div>
  );
}

const START = { left: 272, right: 336, bottom: 288 }, LIMITS = { left: [200, 520], right: [260, 620], bottom: [150, 620] } as const, KEY = "reeloveya.panels";
type Side = keyof typeof START;
/** Three panels around the picture, each as large as the person wants it. On a narrow screen they follow one another. */
export function Workspace({ top, left, center, right, bottom }: Record<"top" | "left" | "center" | "right" | "bottom", React.ReactNode>) {
  const [size, setSize] = useState(START), box = useRef<HTMLDivElement>(null);
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? "{}"); setSize(o => Object.fromEntries((Object.keys(o) as Side[]).map(k => [k, Number.isFinite(s[k]) ? Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], s[k])) : o[k]])) as typeof o); } catch {} }, []);
  const change = useCallback((side: Side, to: number) => setSize(o => {
    // The picture always keeps some room.
    const r = box.current!.getBoundingClientRect(), room = side === "bottom" ? r.height - 220 : r.width - 320 - o[side === "left" ? "right" : "left"];
    const next = { ...o, [side]: Math.round(Math.max(LIMITS[side][0], Math.min(LIMITS[side][1], room, to))) };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    return next;
  }), []);
  const bar = (side: Side, label: string) => {
    const flat = side === "bottom", sign = side === "left" ? 1 : -1;
    return <div role="separator" tabIndex={0} aria-label={label} aria-orientation={flat ? "horizontal" : "vertical"} aria-valuenow={size[side]} aria-valuemin={LIMITS[side][0]} aria-valuemax={LIMITS[side][1]} data-resize={side}
      className={`splitter ${flat ? "cursor-row-resize" : "cursor-col-resize"}`} style={{ gridArea: `${side}bar` }} onDoubleClick={() => change(side, START[side])}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.dataset.from = String((flat ? e.clientY : e.clientX) - sign * size[side]); }}
      onPointerMove={e => { if (e.buttons & 1 && e.currentTarget.hasPointerCapture(e.pointerId)) change(side, sign * ((flat ? e.clientY : e.clientX) - Number(e.currentTarget.dataset.from))); }}
      onKeyDown={e => { const d = e.key === (flat ? "ArrowUp" : "ArrowRight") ? 1 : e.key === (flat ? "ArrowDown" : "ArrowLeft") ? -1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); change(side, size[side] + d * (side === "right" ? -16 : 16)); } }} />;
  };
  return (
    <div className="workspace">
      {top}
      <div ref={box} className="workspace-grid" style={{ "--left": `${size.left}px`, "--right": `${size.right}px`, "--bottom": `${size.bottom}px` } as React.CSSProperties}>
        <aside aria-label="Library" className="bg-panel" style={{ gridArea: "left" }}>{left}</aside>
        {bar("left", "Width of the library")}
        <div className="first flex min-w-0 flex-col" style={{ gridArea: "center" }}>{center}</div>
        {bar("right", "Width of the assistant and properties")}
        <aside aria-label="Assistant and properties" className="bg-panel" style={{ gridArea: "right" }}>{right}</aside>
        {bar("bottom", "Height of the timeline")}
        <div className="second flex min-h-0 min-w-0 flex-col" style={{ gridArea: "bottom" }}>{bottom}</div>
      </div>
    </div>
  );
}
