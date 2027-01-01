"use client";
import { shows, type Placed } from "@/lib/edit/timeline";
import type { EditPlan } from "@/lib/edit/types";
import type { Selection } from "@/components/editor/layers";

export type { Placed };
const secs = (n: number) => `${n.toFixed(1)} s`;

/** Clips, graphics, zoom and captions on one time scale. It shows the stored plan; nothing here waits for a render. */
export function Timeline({ plan, placed, total, selected, changed, time, onSelect, onPick, onSeek }: { plan: EditPlan; placed: Placed[]; total: number; selected: string; changed: Set<string>; time?: number; onSelect: (p: Placed) => void; onPick?: (s: Selection) => void; onSeek?: (t: number) => void }) {
  const left = (t: number) => `${(t / total) * 100}%`;
  const step = total > 90 ? 15 : total > 40 ? 5 : 2;
  const within = (p: Placed, source: number) => p.from + Math.min(p.length, Math.max(0, (source - p.c.start) / (p.c.speed ?? 1)));
  const lane = (name: string, children: React.ReactNode, height = "h-7", press?: (t: number) => void) => (
    <div className="flex border-t border-line/60">
      <span className="sticky left-0 z-10 flex w-20 shrink-0 items-center bg-panel pr-2 text-xs text-mute">{name}</span>
      <div className={`relative min-w-0 flex-1 ${height} ${press ? "cursor-pointer" : ""}`} onClick={press && (e => { const r = e.currentTarget.getBoundingClientRect(); press(((e.clientX - r.left) / r.width) * total); })}>{children}</div>
    </div>
  );
  // Scale 1 to 3 drawn from the bottom to the top of the lane.
  const level = (scale: number) => 26 - Math.min(1, (scale - 1) / 1) * 22;
  const zoomLine = (p: Placed) => {
    const { c } = p, points = c.keyframes ?? (c.zoom === "slow" ? [{ at: c.start, scale: 1 }, { at: c.end, scale: 1.06 }] : c.zoom === "punch" ? [{ at: c.start, scale: 1.08 }] : []);
    if (!points.length) return null;
    const at = (s: number) => ((within(p, s) - p.from) / p.length) * 100;
    const inner = points.map(k => `${at(k.at)},${level(k.scale)}`).join(" ");
    return (
      <svg key={c.id} className="absolute inset-y-0 h-full text-accent" style={{ left: left(p.from), width: left(p.length) }} viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={`Zoom on ${c.id}: ${points.map(k => `${k.scale}x at ${secs(k.at)}`).join(", ")}`}>
        <polygon points={`0,28 0,${level(points[0].scale)} ${inner} 100,${level(points.at(-1)!.scale)} 100,28`} fill="currentColor" opacity={0.18} />
        <polyline points={`0,${level(points[0].scale)} ${inner} 100,${level(points.at(-1)!.scale)}`} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  };
  return (
    <div className="overflow-x-auto pb-1" tabIndex={0} role="group" aria-label="Timeline lanes">
      <div className="relative" style={{ minWidth: `max(100%, ${Math.round(Math.min(total * 22, placed.length * 90) + 80)}px)` }}>
        {time !== undefined && <span aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-accent" style={{ left: `calc(5rem + (100% - 5rem) * ${time / total})` }} />}
        {lane("", Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => <span key={i} className="absolute top-0 border-l border-line pl-1 text-[11px] tabular-nums leading-5 text-mute" style={{ left: left(i * step) }}>{i * step}s</span>), "h-5", onSeek)}
        {lane("Clips", (
          <ol aria-label="Timeline" data-version={plan.version} className="absolute inset-0">
            {placed.map(p => {
              const { c } = p, id = c.id.slice(1);
              return (
                <li key={c.id} className="absolute inset-y-0.5 pr-0.5" style={{ left: left(p.from), width: left(p.length) }}>
                  <button aria-pressed={selected === c.id} title={c.captions.map(q => q.text).join(" ")} onClick={() => onSelect(p)}
                    className={`h-full w-full overflow-hidden rounded-md border px-1.5 text-left text-xs transition-colors duration-700 ${selected === c.id ? "border-indigo bg-indigo/25" : changed.has(c.id) ? "border-accent bg-accent/25" : "border-line bg-raise hover:border-mute"}`}>
                    <span className="block truncate font-medium">{c.scene ? "Scene" : "Clip"} {id}</span>
                    <span className="block truncate tabular-nums text-mute">{secs(p.length)}{c.speed ? `, ${c.speed}x` : ""}{c.transition.type !== "cut" ? `, ${c.transition.type}` : ""}{c.broll ? ", B-roll" : ""}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        ), "h-14")}
        {lane("Graphics", placed.filter(p => p.c.callout || (p.c.scene && p.c.scene.template !== "talk") || p.c.tail).map(p => {
          const { c } = p, s = c.scene && c.scene.template !== "talk" ? c.scene : undefined, end = c.tail ?? 0;
          return [
            (s || c.callout) && <span key={c.id} title={`${s?.template ?? "callout"} ${s?.title ?? c.callout?.text ?? ""}`} className="absolute inset-y-0.5 truncate rounded bg-emerald-900/60 px-1.5 text-xs leading-6 text-emerald-200" style={{ left: left(p.from), width: `calc(${left(p.length - end)} - 2px)` }}>{s ? `${s.template}${s.title ? `: ${s.title}` : ""}` : c.callout!.text}</span>,
            end > 0 && plan.cta && <span key={`${c.id}e`} title={plan.cta.title} className="absolute inset-y-0.5 truncate rounded bg-rose-900/60 px-1.5 text-xs leading-6 text-rose-100" style={{ left: left(p.from + p.length - end), width: left(end) }}>{plan.cta.title}</span>,
          ];
        }))}
        {lane("Zoom", placed.map(zoomLine))}
        {lane("Captions", plan.captions.enabled
          ? placed.flatMap(p => p.c.captions.map((q, n) => <span key={`${p.c.id}-${n}`} title={q.text} className="absolute inset-y-1 truncate rounded-sm bg-amber-200/15 px-1 text-[11px] leading-5 text-amber-100" style={{ left: left(within(p, q.start)), width: `calc(${left(within(p, q.end) - within(p, q.start))} - 1px)` }}>{q.text}</span>))
          : <span className="text-xs leading-7 text-mute">Off</span>)}
        {(plan.elements?.length ?? 0) > 0 && lane("Titles", plan.elements!.map(e => { const w = shows(placed, e); return w && <button key={e.id} type="button" title={e.text ?? "Picture"} onClick={() => onPick?.({ kind: "layer", id: e.id })} className={`absolute inset-y-0.5 truncate rounded bg-sky-900/60 px-1.5 text-left text-xs text-sky-100 ${e.hidden ? "opacity-40" : ""}`} style={{ left: left(w.from), width: left(Math.min(total, w.to) - w.from) }}>{e.text ?? "Picture"}</button>; }))}
        {plan.audio.music && lane("Sound", <span className="absolute inset-y-0.5 w-full rounded bg-violet-900/40 px-1.5 text-xs leading-6 text-violet-100">Background sound</span>)}
      </div>
    </div>
  );
}
