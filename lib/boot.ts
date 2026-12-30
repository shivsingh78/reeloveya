/** Runs once when the server starts: recover interrupted jobs and run due profile monitoring. */
import { runDueWatch } from "./apify/watch.ts";
import { reconcileImports } from "./apify/imports.ts";
import { reconcile } from "./render/queue.ts";

const g = globalThis as unknown as { rvBooted?: boolean };
export async function boot() {
  if (g.rvBooted) return;
  g.rvBooted = true;
  const safely = (fn: () => Promise<unknown>) => fn().catch(e => console.error("background task failed:", e.message));
  await safely(reconcileImports);
  await safely(reconcile);
  setInterval(() => void safely(() => runDueWatch()), 60_000).unref();
}
