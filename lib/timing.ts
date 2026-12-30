import type { ScriptContent } from "./types.ts";
export interface Beat {
  kind: "hook" | "scene" | "cta"; title: string; narration: string; visual: string;
  spoken: string; assetId?: string; start: number; duration: number; speech?: number;
}
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Without audio, the chosen duration is split by text length.
 * With measured narration (seconds per beat), no beat is shorter than its audio; the video grows if the voice needs it.
 */
export function beats(c: ScriptContent, audio?: number[]): Beat[] {
  const list = [
    { kind: "hook" as const, title: c.hook, narration: "", visual: "Large kinetic headline", spoken: c.hook, assetId: c.hookAssetId },
    ...c.scenes.map(s => ({ kind: "scene" as const, title: s.onScreenText, narration: s.narration, visual: s.visual, spoken: s.narration, assetId: s.assetId })),
    { kind: "cta" as const, title: c.cta, narration: "", visual: "Brand end card", spoken: c.cta, assetId: c.ctaAssetId },
  ];
  const weight = list.map(b => 3 + `${b.title} ${b.narration}`.trim().split(/\s+/).length);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const total = sum(weight);
  let lengths = weight.map(w => (w / total) * c.duration);
  if (audio) {
    const need = audio.map(a => Math.max(a + 0.3, 1.2));
    const spare = Math.max(0, c.duration - sum(need));
    lengths = need.map((n, i) => n + (spare * weight[i]) / total);
  }
  let acc = 0;
  return list.map((b, i) => {
    const start = round(acc);
    acc += lengths[i];
    return { ...b, start, duration: round(round(acc) - start), speech: audio?.[i] };
  });
}
export const totalDuration = (list: Beat[]) => round(list.at(-1)!.start + list.at(-1)!.duration);
