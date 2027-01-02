"use client";
import { useEffect, useRef, useState } from "react";
import { clipPath, shownAt } from "@/lib/edit/motion";
import { drawn, frameOf, PANEL, windowOf } from "@/lib/edit/scene-markup";
import { heard, heldAt, moveAt, shows, type Placed } from "@/lib/edit/timeline";
import type { EditMedia, EditPlan, Element } from "@/lib/edit/types";

/** Whether the small copies of these files are there yet. Asks for them, and keeps asking while they are made. */
export function useProxies(url: string, ids: string[], wanted: boolean) {
  const [state, setState] = useState<"idle" | "preparing" | "ready" | "failed">("idle"), list = ids.join(",");
  useEffect(() => {
    if (!wanted) return;
    let on = true, t: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const all = await Promise.all(list.split(",").map(async m => { const r = await fetch(`${url}/proxy?${new URLSearchParams({ media: m, check: "1" })}`, { cache: "no-store" }); if (!r.ok) throw new Error(); return r.status === 200; }));
        if (!on) return;
        setState(all.every(Boolean) ? "ready" : "preparing");
        if (!all.every(Boolean)) t = setTimeout(ask, 1000);
      } catch { if (on) setState("failed"); }
    };
    void ask();
    return () => { on = false; clearTimeout(t); };
  }, [url, list, wanted]);
  return state;
}

/** Videos and sounds on tracks of their own. */
export const playedLayers = (plan: EditPlan): Element[] => (plan.elements ?? []).filter(e => !e.hidden && (e.kind === "video" || (e.kind === "sound" && heard(e) > 0)));

/** Plays the timeline as it stands, without rendering: the same cuts, speed, crop, zoom and volume. Two players take
 *  turns, so the next clip is already waiting at its first frame when the last one ends. */
export function Playback({ url, plan, media, placed, from, onTime, onEnd }: { url: string; plan: EditPlan; media: Omit<EditMedia, "file">[]; placed: Placed[]; from: number; onTime: (t: number, draw: boolean) => void; onEnd: (t: number) => void }) {
  const a = useRef<HTMLVideoElement>(null), b = useRef<HTMLVideoElement>(null), bed = useRef<HTMLAudioElement>(null), call = useRef({ onTime, onEnd });
  call.current = { onTime, onEnd };
  const begin = useRef(from), tracks = useRef<Record<string, HTMLMediaElement | null>>({}), free = playedLayers(plan), music = plan.audio.music;
  useEffect(() => {
    const src = (m: string) => `${url}/proxy?media=${encodeURIComponent(m)}`, total = placed.at(-1)!.from + placed.at(-1)!.length, sound = bed.current;
    let front = a.current!, back = b.current!, raf = 0, on = true, n = Math.max(0, placed.findLastIndex(p => p.from <= begin.current + 1e-6)), t = begin.current, last = performance.now(), told = 0;
    const load = (v: HTMLVideoElement, p: Placed, at: number) => {
      const want = new URL(src(p.c.mediaId), location.href).href;
      if (v.src !== want) v.src = want;
      if (Math.abs(v.currentTime - at) > 0.02) v.currentTime = at;
      v.playbackRate = p.c.speed ?? 1;
    };
    const show = (v: HTMLVideoElement, p: Placed, source: number) => {
      const c = heldAt(p.c, source), s = v.style, k = c.keyframes?.[0] ?? { scale: c.zoom === "punch" ? 1.08 : 1, x: 0.5, y: 0.5 }, box = v.parentElement!.style;
      box.top = drawn(c)?.layout === "split" ? `${PANEL * 100}%` : "0";
      s.objectFit = c.framing === "crop" ? "cover" : "contain"; s.objectPosition = `${c.cropX * 100}% 50%`;
      s.transformOrigin = `${k.x * 100}% ${k.y * 100}%`; s.transform = k.scale === 1 ? "" : `scale(${k.scale})`;
      v.volume = Math.min(1, (c.volume ?? 1) * (plan.audio.volume ?? 1));
    };
    const spans = free.map(e => ({ e, t: shows(placed, e)! })).filter(x => x.t);
    /** Layers follow the clock of the main video. One that has drifted is put right; one that comes soon waits at its start. */
    const players = tracks.current;
    const layers = (now: number) => { for (const { e, t: w } of spans) {
      const el = players[e.id];
      if (!el) continue;
      const on = now >= w.from && now < Math.min(w.to, total), at = (e.from ?? 0) + Math.max(0, now - w.from), box = el.parentElement;
      if (e.kind === "video" && box) { box.style.visibility = on ? "visible" : "hidden"; const since = Math.max(0, now - w.from), p = moveAt(e, since), q = shownAt(e, since); Object.assign(box.style, frameOf(e, box.clientWidth)); box.style.left = `${(p.x + q.dx) * 100}%`; box.style.top = `${(p.y + q.dy) * 100}%`; box.style.transform = `translate(-50%,-50%) rotate(${p.rotation}deg) scale(${p.scale * q.scale})`; box.style.opacity = String(Math.max(0, Math.min(1, p.opacity * q.opacity))); box.style.clipPath = clipPath(q) ?? ""; box.style.filter = q.blur ? `blur(${Math.max(0, q.blur) * box.parentElement!.clientWidth}px)` : ""; }
      if (!on) { if (!el.paused) el.pause(); if (now < w.from && Math.abs(el.currentTime - at) > 0.05 && !el.seeking) el.currentTime = at; continue; }
      const level = Math.min(1, heard(e) * 10 ** (-(e.duck ?? 0) / 20)), into = e.fadeIn ? (now - w.from) / e.fadeIn : 1, outof = e.fadeOut ? (w.to - now) / e.fadeOut : 1;
      el.volume = level * Math.max(0, Math.min(1, into, outof));
      if (Math.abs(el.currentTime - at) > 0.12 && !el.seeking) el.currentTime = at;
      if (el.paused) void el.play().catch(() => {});
    } };
    const ahead = () => { const q = placed[n + 1]; if (q) { back.pause(); load(back, q, q.c.start); show(back, q, q.c.start); } };
    const enter = (p: Placed, source: number) => { load(front, p, source); show(front, p, source); front.parentElement!.style.visibility = "visible"; back.parentElement!.style.visibility = "hidden"; void front.play().catch(() => on && call.current.onEnd(t)); ahead(); };
    const tick = () => {
      if (!on) return;
      const now = performance.now(), p = placed[n], speed = p.c.speed ?? 1, spoken = (p.c.end - p.c.start) / speed;
      // The picture leads. On an end card, where the last frame stands still, the clock does.
      if (t - p.from < spoken - 0.001) { if (!front.seeking && front.readyState > 2) t = Math.max(p.from, p.from + (front.currentTime - p.c.start) / speed); }
      else { if (!front.paused) front.pause(); t += (now - last) / 1000; }
      last = now;
      if (t - p.from >= spoken && p.c.tail) front.pause();
      const q = placed[n + 1];
      if (q ? t >= q.from : t >= total) {
        if (!q) { call.current.onEnd(Math.max(0, total - 1 / 30)); return; }
        n++; t = q.from;
        // Footage that simply goes on is not interrupted.
        if (q.c.mediaId === p.c.mediaId && Math.abs(q.c.start - p.c.end) < 0.002 && (q.c.speed ?? 1) === speed) { show(front, q, q.c.start); ahead(); }
        else { const was = front; front = back; back = was; was.pause(); enter(q, q.c.start); }
      } else show(front, p, Math.min(p.c.end - 0.01, p.c.start + (t - p.from) * speed));
      layers(t);
      const draw = now - told > 100;
      if (draw) told = now;
      call.current.onTime(t, draw);
      raf = requestAnimationFrame(tick);
    };
    const p = placed[n];
    enter(p, Math.min(p.c.end - 0.02, p.c.start + (t - p.from) * (p.c.speed ?? 1)));
    if (sound && music) { sound.volume = Math.min(1, music.volume * 10 ** (-music.under / 20)); sound.currentTime = (music.from ?? 0) + t; void sound.play().catch(() => {}); }
    raf = requestAnimationFrame(tick);
    return () => { on = false; cancelAnimationFrame(raf); front.pause(); back.pause(); sound?.pause(); for (const el of Object.values(players)) el?.pause(); };
    // Started once: changing the timeline ends playing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <>
    {[a, b].map((r, i) => <div key={i} className="absolute inset-x-0 bottom-0 overflow-hidden bg-black"><video ref={r} data-player={i} preload="auto" playsInline className="h-full w-full" /></div>)}
    {free.map(e => {
      const p = media.find(m => m.id === e.asset)?.probe ?? { width: 16, height: 9 }, w = windowOf(e, p), keep = (el: HTMLMediaElement | null) => { tracks.current[e.id] = el; };
      if (e.kind === "sound") return <audio key={e.id} ref={keep} data-layer-player={e.id} preload="auto" src={`${url}/media/${e.asset}`} />;
      return <div key={e.id} className="absolute overflow-hidden" style={{ width: `${e.width * 100}%`, aspectRatio: `${w.w * p.width}/${w.h * p.height}`, opacity: e.opacity ?? 1, visibility: "hidden" }}><video ref={keep} data-layer-player={e.id} muted={!heard(e)} preload="auto" playsInline src={`${url}/proxy?media=${encodeURIComponent(e.asset!)}`} className="absolute max-w-none" style={{ width: `${100 / w.w}%`, height: `${100 / w.h}%`, left: `${(-100 * w.x) / w.w}%`, top: `${(-100 * w.y) / w.h}%` }} /></div>;
    })}
    {music && <audio ref={bed} loop preload="auto" src={`${url}/media/${music.mediaId}`} />}
  </>;
}
