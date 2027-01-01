import { demoInsights } from "../demo.ts";
import type { Database } from "../types.ts";

const empty = (): Database => ({
  insights: [], scripts: [], renders: [], activity: [], profiles: [], imports: [], spend: [],
  users: [], audit: [], snapshots: [], assets: [], watches: [], aiCalls: [],
  editProjects: [], editMedia: [], editAnalyses: [], editReferences: [], editPlans: [], editJobs: [],
  clients: [], clientStyles: [], editMemory: [], batches: [],
  settings: { brandName: "MadQuick", handle: "@madquick", accent: "#8b7cf6", font: "noto", captions: "reveal", brief: "" },
});
export const seed = (): Database => ({ ...empty(), insights: demoInsights() });
/** Upgrades older data files without discarding anything. */
export const withDefaults = (data: Partial<Database>): Database => {
  const base = empty();
  return { ...base, ...data, settings: { ...base.settings, ...data.settings } };
};
