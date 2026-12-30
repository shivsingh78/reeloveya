import type { Insight } from "./types.ts";
import { analyzeHook, opportunitiesFor, trendScore } from "./analysis.ts";

// SYNTHETIC demonstration data. Nothing here was collected from Instagram.
const rows: [string, string, number, number, number, number][] = [
  ["AI tools for small businesses", "Are you still doing this by hand?", 184000, 14200, 610, 22000],
  ["Instagram hooks that hold attention", "Stop opening your Reels with hello", 96000, 9100, 540, 31000],
  ["Local SEO for shop owners", "5 fixes that get your shop on the map", 41000, 2300, 118, 12000],
  ["Festive season ad budgets", "Your Diwali ad budget is going to the wrong place", 67000, 3900, 260, 45000],
];
export const demoInsights = (): Insight[] => rows.map(([topic, hook, views, likes, comments, followers], i) => ({
  id: `demo-${i + 1}`, createdAt: new Date(Date.now() - i * 3_600_000).toISOString(), origin: "demo" as const,
  topic, observation: hook, metrics: { views, likes, comments, followers },
  score: trendScore({ views, likes, comments, followers }),
  hookAnalysis: analyzeHook(hook), opportunities: opportunitiesFor(topic),
}));
export const demoProfiles = ["@demo_growthlab", "@demo_shopsmart", "@demo_adcraft"];
