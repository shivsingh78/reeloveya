/** Runs one recording through the whole editor with no manual corrections and records what happened.
 *
 *    REELOVEYA_DATA_DIR=.e2e-data-x AI_PROVIDER=ollama TRANSCRIBE_PYTHON=… TRANSCRIBE_MODEL=… \
 *      tsx scripts/measure-edit.ts talk.mp4 brief.json out-dir [picture…]
 *
 *  Uses real local models. It refuses a paid provider and a data folder that already holds a project.
 *  Both approvals are given automatically: this measures the software, it is not a review. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { createReadStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { aiChoice } from "../lib/env";
import { projectDir } from "../lib/edit/render";
import { addMedia, createProject } from "../lib/edit/service";
import { act, view } from "../lib/edit/workflow";
import { stopJobs } from "../lib/jobs/queue";
import { repo } from "../lib/store";

const [raw, briefFile, out, ...pictures] = process.argv.slice(2);
if (!raw || !briefFile || !out) throw new Error("Usage: measure-edit.ts recording brief.json out-dir [picture…]");
if (aiChoice() !== "ollama" || process.env.DATABASE_URL) throw new Error("Set AI_PROVIDER=ollama and leave DATABASE_URL empty");
if ((await repo.read()).editProjects.length || existsSync(path.join(out, "export.mp4"))) throw new Error("Use an empty data folder and an empty output folder");
mkdirSync(out, { recursive: true });
const who = { id: "measure", email: "measure@local", role: "editor" } as const, began = Date.now();
const at = () => Math.round((Date.now() - began) / 100) / 10;
const free = () => Math.round(Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))?.[1]) / 1024);
const memory: { at: number; step: string; availableMb: number }[] = [], events: { at: number; event: string }[] = [];
let step = "upload";
const note = (event: string) => { events.push({ at: at(), event }); console.log(`${at()}s ${event}`); };
const timer = setInterval(() => memory.push({ at: at(), step, availableMb: free() }), 1000);
note(`start, ${free()} MB available, load ${os.loadavg()[0].toFixed(1)}`);

const body = (f: string) => Readable.toWeb(createReadStream(f)) as unknown as ReadableStream<Uint8Array>;
const { id } = await createProject(who, JSON.parse(readFileSync(briefFile, "utf8")));
await addMedia(who, id, { name: path.basename(raw), role: "raw", rights: true }, body(raw));
for (const p of pictures) await addMedia(who, id, { name: path.basename(p), role: "broll", rights: true }, body(p));
await act(who, id, { action: "start" });
let error = "";
for (let approved = 0, last = "";;) {
  const v = await view(who, id), job = (await repo.read()).editJobs.find(j => j.status === "running" || j.status === "queued");
  step = job?.kind ?? v.step ?? v.status;
  if (`${step}: ${v.progress ?? v.status}` !== last) note(last = `${step}: ${v.progress ?? v.status}`);
  if (v.status === "awaiting_approval" && v.version! > approved) { approved = v.version!; note(`approve ${v.stage} version ${approved}`); await act(who, id, { action: "approve", version: approved }); }
  else if (v.status === "paused") { error = v.error ?? "paused"; note(`stopped: ${error}`); break; }
  else if (!["working", "awaiting_approval"].includes(v.status)) break;
  await new Promise(r => setTimeout(r, 1000));
}
clearInterval(timer);
const db = await repo.read(), final = db.editJobs.find(j => j.kind === "export" && j.status === "completed");
const plans = db.editPlans.filter(p => p.projectId === id).sort((a, b) => a.version - b.version);
if (final?.file) copyFileSync(path.join(projectDir(id), "exports", final.file), path.join(out, "export.mp4"));
writeFileSync(path.join(out, "measured.json"), JSON.stringify({
  seconds: at(), error: error || undefined, events, lowestAvailableMb: Math.min(...memory.map(m => m.availableMb)),
  lowestByStep: Object.fromEntries([...new Set(memory.map(m => m.step))].map(s => [s, Math.min(...memory.filter(m => m.step === s).map(m => m.availableMb))])),
  jobs: db.editJobs.map(j => ({ kind: j.kind, status: j.status, version: j.planVersion, ms: j.ms, error: j.error, info: j.info })).reverse(),
  modelCalls: db.aiCalls.map(({ task, model, ms, inputTokens, outputTokens, ok, error, promptVersion }) => ({ task, model, promptVersion, ms, inputTokens, outputTokens, ok, error })),
  ai: plans.map(p => ({ version: p.version, stage: p.stage, planner: p.planner, ai: p.ai })), paidUsd: db.aiCalls.reduce((n, c) => n + c.usd, 0),
}, null, 1));
writeFileSync(path.join(out, "plans.json"), JSON.stringify(plans, null, 1));
writeFileSync(path.join(out, "transcript.json"), JSON.stringify(db.editAnalyses.find(a => a.transcript.segments.length)?.transcript ?? null, null, 1));
note(final ? "exported" : `no export ${error}`);
await stopJobs(); await repo.close();
process.exit(final ? 0 : 1);
