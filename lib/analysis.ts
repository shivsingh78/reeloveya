import type { Metrics } from "./types.ts";

/** 0-100. Weighted engagement rate (60) + reach versus followers (40). Heuristic, not a Meta metric. */
export function trendScore(m: Metrics): number {
  if (m.views <= 0) return 0;
  const engagement = (m.likes + 3 * m.comments) / m.views;
  const reach = m.views / Math.max(m.followers, 1);
  return Math.round(Math.min(engagement / 0.12, 1) * 60 + Math.min(reach / 5, 1) * 40);
}

export function analyzeHook(text: string): string {
  const t = text.trim();
  if (!t) return "No hook observed yet.";
  const found: string[] = [];
  if (/[?？]|^(why|how|what|kya|kyun|kaise|क्या|क्यों|कैसे)/i.test(t)) found.push("question opener (curiosity gap)");
  if (/\d/.test(t)) found.push("specific number (concrete promise)");
  if (/\b(stop|mistake|wrong|never|don't|avoid|galti|mat)\b|गलती/i.test(t)) found.push("loss aversion / warning");
  if (/\b(you|your|aap|aapka|tum)\b|आप/i.test(t)) found.push("direct address");
  const words = t.split(/\s+/).length;
  const length = words <= 12 ? "short enough for the first 2 seconds" : "long for a 2-second hook; tighten it";
  return `${found.length ? "Uses " + found.join(", ") : "Plain statement with no strong hook device"}. ${words} words, ${length}.`;
}

export function opportunitiesFor(topic: string): string[] {
  return [
    `"3 mistakes" list on ${topic}`,
    `Before / after explainer on ${topic}`,
    `Myth versus fact: ${topic}`,
  ];
}
