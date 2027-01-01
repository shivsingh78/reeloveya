/** Programs started for a job, so that cancelling the job really ends them, with everything they started themselves. */
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { killTree, killTreeNow, WINDOWS } from "../programs.ts";

const g = globalThis as unknown as { rvWork?: { here: AsyncLocalStorage<AbortSignal>; jobs: Map<string, AbortController>; running: Set<number> } };
const work = (g.rvWork ??= (() => {
  const running = new Set<number>();
  // They are in groups of their own, so a stopped server has to take them along.
  process.on("exit", () => { for (const pid of running) if (WINDOWS) killTreeNow(pid); else try { process.kill(-pid, "SIGKILL"); } catch {} });
  return { here: new AsyncLocalStorage<AbortSignal>(), jobs: new Map(), running };
})());

export const signalHere = () => work.here.getStore();
/** The id of the job this runs in, if any. */
export const jobHere = () => { const s = signalHere(); for (const [id, c] of work.jobs) if (s && c.signal === s) return id; };
/** Runs `fn` as job `id`. `stopWork(id)` ends whatever it is waiting for. */
export async function asJob<T>(id: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const c = new AbortController();
  work.jobs.set(id, c);
  try { return await work.here.run(c.signal, () => fn(c.signal)); } finally { if (work.jobs.get(id) === c) work.jobs.delete(id); }
}
export const stopWork = (id: string) => work.jobs.get(id)?.abort();

/** Process id and start time together name one process, even after its number is used again. */
function processes() {
  const all = new Map<number, { parent: number; started: string }>();
  try {
    for (const d of readdirSync("/proc")) if (/^\d+$/.test(d)) try {
      const f = readFileSync(`/proc/${d}/stat`, "utf8").replace(/^.*\) /s, "").split(" ");
      all.set(Number(d), { parent: Number(f[1]), started: f[19] });
    } catch {}
  } catch {}
  return all;
}
function family(pid: number) {
  const all = processes(), found = [pid];
  for (let i = 0; i < found.length; i++) for (const [id, p] of all) if (p.parent === found[i]) found.push(id);
  return found.map(id => ({ id, started: all.get(id)?.started }));
}

export interface RunOptions { timeout?: number; maxBuffer?: number; env?: NodeJS.ProcessEnv; cwd?: string; encoding?: string }
/** execFile for a job: same results and errors, but it can be stopped as a whole. */
export function runStoppable(file: string, args: string[], signal: AbortSignal, o: RunOptions = {}): Promise<{ stdout: any; stderr: any }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
    const child = spawn(file, args, { env: o.env, cwd: o.cwd, detached: !WINDOWS, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    if (child.pid) work.running.add(child.pid);
    const out: Buffer[] = [], err: Buffer[] = [], limit = o.maxBuffer ?? 1024 * 1024;
    let size = 0, why: "timeout" | "output" | "cancel" | undefined, force: NodeJS.Timeout | undefined;
    const stop = (reason: NonNullable<typeof why>) => {
      if (why || !child.pid) return;
      why = reason;
      if (WINDOWS) return killTree(child.pid);
      const members = family(child.pid);
      try { process.kill(-child.pid, "SIGTERM"); } catch {}
      // Chrome runs in a group of its own: whatever is left of the family is ended after a moment to clean up.
      force = setTimeout(() => { const now = processes(); for (const m of members) if (now.get(m.id)?.started === m.started) try { process.kill(m.id, "SIGKILL"); } catch {} }, 3000);
    };
    const onAbort = () => stop("cancel");
    signal.addEventListener("abort", onAbort);
    const timer = o.timeout ? setTimeout(() => stop("timeout"), o.timeout) : undefined;
    const collect = (to: Buffer[]) => (b: Buffer) => { size += b.length; if (size > limit * 2) return stop("output"); to.push(b); };
    child.stdout.on("data", collect(out)); child.stderr.on("data", collect(err));
    let failed: Error | undefined;
    child.on("error", e => { failed = e; });
    child.on("close", (code, killed) => {
      clearTimeout(timer); signal.removeEventListener("abort", onAbort);
      if (child.pid) work.running.delete(child.pid);
      // The program itself is gone; its helpers may need the full moment.
      if (force && why !== "cancel") force.unref();
      const text = (b: Buffer[]) => o.encoding === "buffer" ? Buffer.concat(b) : Buffer.concat(b).toString("utf8");
      const stdout = text(out), stderr = text(err);
      if (code === 0 && !why && !failed) return resolve({ stdout, stderr });
      const e = why === "cancel" ? Object.assign(new Error("Cancelled"), { name: "AbortError" }) : failed ?? new Error(`Command failed: ${file}${why === "timeout" ? " (it took too long)" : ""}\n${stderr}`);
      reject(Object.assign(e, { stdout, stderr, code: (failed as any)?.code ?? code, killed: !!why, signal: killed }));
    });
  });
}
