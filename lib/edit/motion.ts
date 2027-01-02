/** How things move. One definition for the canvas, live playback and the renderer; pure arithmetic, so it runs anywhere.
 *  Every curve is a cubic Bezier, as in CSS and design programs. */
import type { Ease, Element, Reveal } from "./types.ts";

export type Curve = [number, number, number, number];
export const CURVES: Record<Exclude<Ease, Curve>, Curve> = {
  linear: [1 / 3, 1 / 3, 2 / 3, 2 / 3], smooth: [1 / 3, 0, 2 / 3, 1], in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], inOut: [0.42, 0, 0.58, 1], overshoot: [0.34, 1.56, 0.64, 1],
};
export const curveOf = (e: Ease | undefined, standard: Exclude<Ease, Curve> = "linear"): Curve => Array.isArray(e) ? e : CURVES[e ?? standard];

const along = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
/** The place on the curve at which so much of the time has passed. */
function when(c: Curve, u: number) { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const s = (lo + hi) / 2; if (along(c[0], c[2], s) < u) lo = s; else hi = s; } return (lo + hi) / 2; }
/** How much of the way is done when so much of the time has passed. */
export const ease = (c: Curve, u: number) => u <= 0 ? 0 : u >= 1 ? 1 : along(c[1], c[3], when(c, u));
/** The same for the page the renderer films, over the part of the time from u0 to u1. */
export const EASE_JS = `const Z=(a,b,c,d,u0,u1)=>p=>{const u=u0+(u1-u0)*p;if(u<=0)return 0;if(u>=1)return 1;const f=(m,n,s)=>3*m*s*(1-s)**2+3*n*s*s*(1-s)+s**3;let l=0,h=1;for(let i=0;i<40;i++){const s=(l+h)/2;if(f(a,c,s)<u)l=s;else h=s}return f(b,d,(l+h)/2)};`;

/** The two halves of a curve, divided when u of the time has passed, each running from 0 to 1 again. */
export function divide(c: Curve, u: number): [Curve, Curve] {
  const s = when(c, u), mix = (a: number, b: number) => a + (b - a) * s;
  const half = (p1: number, p2: number) => { const a = mix(0, p1), m = mix(p1, p2), b = mix(p2, 1), q = mix(a, m), r = mix(m, b); return { q0: a, q1: q, mid: mix(q, r), r0: r, r1: b }; };
  const x = half(c[0], c[2]), y = half(c[1], c[3]), part = (v: number, from: number, to: number) => Math.abs(to - from) < 1e-6 ? 0 : Math.max(-3, Math.min(4, (v - from) / (to - from))), r = (n: number) => Math.round(n * 1e5) / 1e5;
  return [[part(x.q0, 0, x.mid), part(y.q0, 0, y.mid), part(x.q1, 0, x.mid), part(y.q1, 0, y.mid)].map(r) as Curve, [part(x.r0, x.mid, 1), part(y.r0, y.mid, 1), part(x.r1, x.mid, 1), part(y.r1, y.mid, 1)].map(r) as Curve];
}

/** What a layer looks like while it comes or goes: v is 0 when it is away and 1 when it is there. Every number follows v in
 *  a straight line, so the page can move between the two ends. Distances are in units of the frame. */
export interface Shown { opacity: number; dx: number; dy: number; scale: number; blur: number; /** how much is cut off: top, right, bottom, left */ inset?: [number, number, number, number]; /** share of the full circle */ circle?: number }
const plainly: Shown = { opacity: 1, dx: 0, dy: 0, scale: 1, blur: 0 };
const OUT = -0.15; // a little beyond its edges, so that borders and shadows are not cut
export const REVEALS: Record<Reveal["kind"], (v: number) => Shown> = {
  fade: v => ({ ...plainly, opacity: v }),
  pop: v => ({ ...plainly, opacity: v, scale: 0.6 + 0.4 * v }),
  rise: v => ({ ...plainly, opacity: v, dy: 0.06 * (1 - v) }),
  focus: v => ({ ...plainly, opacity: v, blur: 0.03 * (1 - v) }),
  left: v => ({ ...plainly, dx: -1.2 * (1 - v) }), right: v => ({ ...plainly, dx: 1.2 * (1 - v) }),
  top: v => ({ ...plainly, dy: -1.2 * (1 - v) }), bottom: v => ({ ...plainly, dy: 1.2 * (1 - v) }),
  wipe: v => ({ ...plainly, inset: [OUT, 1 + (OUT - 1) * v, OUT, OUT] }), wipeUp: v => ({ ...plainly, inset: [1 + (OUT - 1) * v, OUT, OUT, OUT] }),
  iris: v => ({ ...plainly, circle: v }),
};
export const ENTER: Record<Reveal["kind"], Exclude<Ease, Curve>> = { fade: "linear", pop: "overshoot", rise: "out", focus: "out", left: "out", right: "out", top: "out", bottom: "out", wipe: "inOut", wipeUp: "inOut", iris: "inOut" };
export const enterCurve = (r: Reveal) => curveOf(r.ease, ENTER[r.kind]);
export const exitCurve = (r: Reveal) => curveOf(r.ease, r.kind === "fade" ? "linear" : ENTER[r.kind] === "inOut" ? "inOut" : "in");
/** As CSS. The circle grows a little beyond the corners. */
export const clipPath = (s: Shown) => s.inset ? `inset(${s.inset.map(n => `${Math.round(n * 1e4) / 100}%`).join(" ")})` : s.circle !== undefined ? `circle(${Math.round(s.circle * 7500) / 100}% at 50% 50%)` : undefined;
export function shownAt(e: Pick<Element, "enter" | "exit" | "seconds">, t: number): Shown {
  if (e.enter && t < e.enter.seconds) return REVEALS[e.enter.kind](ease(enterCurve(e.enter), t / e.enter.seconds));
  const left = e.seconds - t;
  return e.exit && left < e.exit.seconds ? REVEALS[e.exit.kind](1 - ease(exitCurve(e.exit), 1 - left / e.exit.seconds)) : plainly;
}

export interface Pose { x: number; y: number; scale: number; rotation: number; opacity: number }
type Moving = Pick<Element, "x" | "y" | "moves" | "rotation" | "opacity">;
/** The positions of a layer, each complete. What a position leaves open stays as it is without it. */
export function pathOf(e: Moving): (Pose & { at: number; ease?: Ease })[] {
  const own = { rotation: e.rotation ?? 0, opacity: e.opacity ?? 1 }, all = (e.moves ?? []).map(m => ({ ...own, ...m }));
  return all.length && all[0].at > 0 ? [{ at: 0, x: e.x, y: e.y, scale: 1, ...own }, ...all] : all;
}
/** Where a layer is, and how it looks, so many seconds after it appeared. */
export function moveAt(e: Moving, t: number): Pose {
  const all = pathOf(e);
  if (!all.length) return { x: e.x, y: e.y, scale: 1, rotation: e.rotation ?? 0, opacity: e.opacity ?? 1 };
  const i = all.findLastIndex(q => q.at <= t), a = all[Math.max(0, i)], b = all[i + 1];
  if (i < 0 || !b) { const { x, y, scale, rotation, opacity } = a; return { x, y, scale, rotation, opacity }; }
  const u = ease(curveOf(b.ease), (t - a.at) / (b.at - a.at)), mid = (k: keyof Pose) => a[k] + (b[k] - a[k]) * u;
  return { x: mid("x"), y: mid("y"), scale: mid("scale"), rotation: mid("rotation"), opacity: Math.max(0, Math.min(1, mid("opacity"))) };
}

type Key = { at: number; scale: number; x: number; y: number; ease?: Ease };
/** The camera at a moment of the footage. */
export function cameraAt(keys: Key[], source: number): { scale: number; x: number; y: number } {
  const i = keys.findLastIndex(k => k.at <= source), a = keys[Math.max(0, i)], b = keys[i + 1];
  if (i < 0 || !b) return { scale: a.scale, x: a.x, y: a.y };
  const u = (source - a.at) / (b.at - a.at), v = b.ease ? ease(curveOf(b.ease), u) : u * u * (3 - 2 * u), mid = (k: "scale" | "x" | "y", lo: number, hi: number) => Math.max(lo, Math.min(hi, a[k] + (b[k] - a[k]) * v));
  return { scale: mid("scale", 1, 10), x: mid("x", 0, 1), y: mid("y", 0, 1) };
}

/** Smear of a moving layer as the sideways and downward spread of a blur, in units of the frame: a shutter open for
 *  `amount` of a frame, seen as a soft line of that length. */
export function smear(e: Moving & Pick<Element, "enter" | "exit" | "seconds" | "width">, t: number, amount: number, fps: number): [number, number] {
  const h = 0.5 / fps, at = (s: number) => { const p = moveAt(e, Math.max(0, Math.min(e.seconds, s))), q = shownAt(e, Math.max(0, Math.min(e.seconds, s))); return { x: p.x + q.dx, y: p.y + q.dy, k: p.scale * q.scale }; };
  const a = at(t - h), b = at(t + h), grown = (Math.abs(b.k - a.k) * e.width) / 4, spread = (d: number) => ((Math.abs(d) + grown) * amount) / Math.sqrt(12), r = (n: number) => Math.round(n * 1e5) / 1e5;
  return [r(spread(b.x - a.x)), r(spread(b.y - a.y))];
}
