"use client";
import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, LockOpen } from "lucide-react";
import { FLOATING } from "@/lib/edit/scene-markup";
import { GRAPHICS } from "@/lib/edit/templates";
import type { EditMedia, EditPlan } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";

export type Selection = { kind: "none" | "clip" | "captions" | "brand" | "endcard" | "audio" | "music" } | { kind: "graphics"; clip: string } | { kind: "line"; clip: string; line: number } | { kind: "layer"; id: string };

interface Row { key: string; name: string; detail?: string; select: Selection; picked: boolean; lock: string; visible?: boolean; show?: (on: boolean) => Operation; order?: { id: string; n: number } }

/** Everything in the picture at this moment, from the front to the back, and the sound beneath it. */
export function Layers({ plan, media, clipId, selection, onSelect, run, disabled }: { plan: EditPlan; media: Omit<EditMedia, "file">[]; clipId: string; selection: Selection; onSelect: (s: Selection) => void; run: (...o: Operation[]) => unknown; disabled: boolean }) {
  const clip = plan.clips.find(c => c.id === clipId)!, all = plan.elements ?? [], num = clipId.slice(1);
  const free = (under: boolean): Row[] => all.map((e, i) => ({ e, i })).filter(x => x.e.kind !== "sound" && !!x.e.under === under).reverse().map(({ e, i }) => ({
    key: e.id, name: e.kind === "text" ? e.text! : e.kind === "graphic" ? GRAPHICS[e.template!]?.name ?? "Graphic" : media.find(m => m.id === e.asset)?.name ?? "Picture", detail: `${{ text: "Title", image: "Picture", video: "Video", sound: "Sound", graphic: "Motion graphic" }[e.kind]}, scene ${e.clip.slice(1)}`, select: { kind: "layer", id: e.id },
    picked: selection.kind === "layer" && selection.id === e.id, lock: e.id, visible: !e.hidden, show: on => ({ op: "layer_edit", layer: e.id, hidden: !on }), order: { id: e.id, n: i + 1 },
  }));
  const s = clip?.scene && clip.scene.template !== "talk" ? clip.scene : undefined;
  const rows: Row[] = [
    ...free(false),
    ...(plan.brand ? [{ key: "brand", name: "Brand name", detail: plan.brand, select: { kind: "brand" } as Selection, picked: selection.kind === "brand", lock: "brand" }] : []),
    ...(clip?.tail && plan.cta ? [{ key: "endcard", name: "End card", detail: plan.cta.title, select: { kind: "endcard" } as Selection, picked: selection.kind === "endcard", lock: "graphics" }] : []),
    { key: "captions", name: "Captions", detail: plan.captions.enabled ? `${clip?.captions.length ?? 0} lines in this scene` : "Off", select: { kind: "captions" }, picked: selection.kind === "captions" || selection.kind === "line", lock: "captions", visible: plan.captions.enabled, show: enabled => ({ op: "captions", enabled }) },
    ...(s ? [{ key: "graphics", name: "Graphic", detail: `${s.template}${FLOATING.includes(s.template) ? "" : ", fixed panel"}, scene ${num}`, select: { kind: "graphics", clip: clipId } as Selection, picked: selection.kind === "graphics", lock: "graphics", visible: !s.hidden, show: (on: boolean): Operation => ({ op: "graphic_style", clip: clipId, hidden: !on }) }] : []),
    ...free(true),
    { key: "video", name: "Video", detail: `Scene ${num}`, select: { kind: "clip" }, picked: selection.kind === "clip", lock: "video" },
    { key: "audio", name: "Voice", detail: `${Math.round((plan.audio.volume ?? 1) * 100)}%`, select: { kind: "audio" }, picked: selection.kind === "audio", lock: "audio" },
    ...all.filter(e => e.kind === "sound").map((e): Row => ({ key: e.id, name: media.find(m => m.id === e.asset)?.name ?? "Sound", detail: `Sound, scene ${e.clip.slice(1)}`, select: { kind: "layer", id: e.id }, picked: selection.kind === "layer" && selection.id === e.id, lock: e.id, visible: !e.hidden, show: on => ({ op: "layer_edit", layer: e.id, hidden: !on }) })),
    { key: "music", name: "Background sound", detail: plan.audio.music ? media.find(m => m.id === plan.audio.music!.mediaId)?.name : "None", select: { kind: "music" }, picked: selection.kind === "music", lock: "music" },
  ];
  const icon = "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-mute hover:text-fg disabled:opacity-30";
  return (
    <section aria-label="Layers" className="min-w-0">
      <h3 className="mb-1 text-sm font-medium">Layers</h3>
      <ul className="space-y-1">
        {rows.map(r => {
          const shut = !!plan.locks?.includes(r.lock), Seen = r.visible ? Eye : EyeOff, Key = shut ? Lock : LockOpen;
          return (
            <li key={r.key} data-layer-row={r.key} className={`flex items-center rounded-md border pr-1 ${r.picked ? "border-indigo bg-indigo/20" : "border-line"}`}>
              <button type="button" aria-pressed={r.picked} onClick={() => onSelect(r.select)} className={`min-w-0 flex-1 px-2 py-1 text-left text-sm ${r.visible === false ? "opacity-50" : ""}`}><span className="block truncate">{r.name}</span><span className="block truncate text-xs text-mute">{r.detail}</span></button>
              {r.order && <>
                <button type="button" className={icon} aria-label={`Bring ${r.name} forward`} disabled={disabled || shut || r.order.n >= all.length} onClick={() => run({ op: "layer_order", layer: r.order!.id, to: r.order!.n + 1 })}><ArrowUp size={14} /></button>
                <button type="button" className={icon} aria-label={`Send ${r.name} back`} disabled={disabled || shut || r.order.n <= 1} onClick={() => run({ op: "layer_order", layer: r.order!.id, to: r.order!.n - 1 })}><ArrowDown size={14} /></button>
              </>}
              {r.show && <button type="button" className={icon} aria-label={`${r.visible ? "Hide" : "Show"} ${r.name}`} disabled={disabled || shut} onClick={() => run(r.show!(!r.visible))}><Seen size={14} /></button>}
              <button type="button" className={`${icon} ${shut ? "text-amber-300" : ""}`} aria-label={`${shut ? "Unlock" : "Lock"} ${r.name}`} disabled={disabled} onClick={() => run({ op: "lock", layer: r.lock, locked: !shut })}><Key size={14} /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
