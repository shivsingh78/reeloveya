import { AppError, log, newId, now, repo } from "../store.ts";
import { assertRenderable } from "../scripts.ts";
import { enqueueJob, isLive } from "../jobs/queue.ts";
import type { Render } from "../types.ts";
import { produce } from "./pipeline.ts";

const MAX_ATTEMPTS = 2;

export async function enqueueRender(scriptId: string, quality: "preview" | "final" = "final"): Promise<Render> {
  await reconcile();
  const render = await repo.update(db => {
    const script = db.scripts.find(s => s.id === scriptId);
    if (!script) throw new AppError("Script not found", 404);
    assertRenderable(script); // server-side approval gate
    const voiceRevision = script.voiceRevision ?? 0;
    // Same submission twice returns the same job.
    const existing = db.renders.find(r => r.scriptId === scriptId && r.version === script.version && (r.quality ?? "final") === quality && (r.voiceRevision ?? 0) === voiceRevision && r.status !== "failed");
    if (existing) return existing;
    if (db.renders.filter(r => r.status === "queued" || r.status === "rendering").length >= 5) throw new AppError("The render queue is full. Wait for a job to finish.", 429);
    const r: Render = { id: newId(), scriptId, version: script.version, topic: script.topic, status: "queued", createdAt: now(), content: structuredClone(script.content), quality, voiceRevision, attempts: 0 };
    db.renders.unshift(r);
    log(db, `Render queued: ${script.topic} (${quality})`);
    return r;
  });
  if (render.status === "queued") await enqueueJob(render.id, execute);
  return render;
}

/** Re-queues jobs a restart interrupted; gives up after two attempts. */
export async function reconcile() {
  const pending = (await repo.read()).renders.filter(r => (r.status === "queued" || r.status === "rendering") && !isLive(r.id));
  for (const r of pending) {
    if ((r.attempts ?? 0) >= MAX_ATTEMPTS) await patch(r.id, { status: "failed", finishedAt: now(), error: "Interrupted by a restart twice. Start the render again." });
    else await enqueueJob(r.id, execute);
  }
}

const patch = (id: string, p: Partial<Render>, note?: string) => repo.update(db => {
  const r = db.renders.find(x => x.id === id);
  if (r) Object.assign(r, p);
  if (note) log(db, note);
});

async function execute(id: string) {
  const claim = await repo.update(db => {
    const r = db.renders.find(x => x.id === id);
    if (!r || r.status === "completed" || r.status === "failed") return null; // idempotent
    const script = db.scripts.find(s => s.id === r.scriptId);
    try {
      if (!script || script.version !== r.version) throw new Error();
      assertRenderable(script);
    } catch {
      Object.assign(r, { status: "failed", finishedAt: now(), error: "The script changed or lost approval before rendering started." });
      return null;
    }
    Object.assign(r, { status: "rendering", attempts: (r.attempts ?? 0) + 1 });
    return { render: structuredClone(r), db: structuredClone(db) };
  });
  if (!claim) return;
  try {
    const result = await produce(claim.render, claim.db);
    await patch(id, { ...result, status: "completed", finishedAt: now(), error: undefined }, `Video rendered: ${claim.render.topic}`);
  } catch (e: any) {
    console.error("render failed", id, e?.stderr || e?.message);
    const detail = e instanceof AppError ? e.message : String(e?.stderr || e?.stdout || e?.message || e).trim().split("\n").slice(-6).join("\n");
    await patch(id, { status: "failed", finishedAt: now(), error: detail.slice(-600) }, "Render failed");
  }
}
