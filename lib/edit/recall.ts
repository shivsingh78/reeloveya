/** What planners are told from the editing memory. Apart from memory.ts, which itself needs the planners. */
import type { Characteristics, StyleRules } from "./types.ts";

export interface Example { project: string; hook?: string; opening?: string; graphics: string[]; seconds: number; cutsPerMinute: number }
/** What is known for one project, ready for a planner. */
export interface Recall { clientId?: string; style?: number; rules: StyleRules; base: Characteristics; own: Characteristics; examples: Example[] }

/** The part a model reads. Nothing at all when nothing is known, so that a prompt stays short. */
export const forModel = (m?: Recall) => m && (m.rules.rules?.length || m.rules.avoid?.length || m.examples.length)
  ? { clientRules: m.rules.rules?.slice(-8), neverUse: m.rules.avoid, approvedBefore: m.examples.map(({ project: _p, ...e }) => e) } : undefined;
