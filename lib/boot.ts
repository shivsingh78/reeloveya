/** Runs once when the server starts: recover interrupted jobs and run due profile monitoring. */
import { chmodSync } from "node:fs";
import { own } from "./db/json.ts";
import { config } from "./env.ts";
import { runDueWatch } from "./apify/watch.ts";
import { reconcileImports } from "./apify/imports.ts";
import { reconcile } from "./render/queue.ts";
import { reconcileEdits } from "./edit/jobs.ts"; // also registers the editor job handler
import "./edit/workflow.ts"; // listens for finished jobs
import { nudge } from "./edit/batch.ts";

const g = globalThis as unknown as { rvBooted?: boolean };
export async function boot() {
  if (g.rvBooted) return;
  g.rvBooted = true;
  const safely = (fn: () => Promise<unknown>) => fn().catch(e => console.error("background task failed:", e.message));
  // Taken before any work, so a second copy of the app is refused at once. Footage and words are for this account only.
  if (!config().databaseUrl) await safely(async () => { own(config().storagePath); chmodSync(config().storagePath, 0o700); });
  await safely(reconcileImports);
  await safely(reconcile);
  await safely(reconcileEdits);
  await safely(nudge);
  setInterval(() => void safely(() => runDueWatch()), 60_000).unref();
}
