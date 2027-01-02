/** Saves a person's corrections to a transcript, keeps the earlier wordings, and carries the change into the captions of
 *  the newest version when asked. Timelines are never moved. */
import { z } from "zod";
import type { Principal } from "../auth.ts";
import type { Database } from "../types.ts";
import { AppError, repo } from "../store.ts";
import { applyTimeline } from "./live-timeline.ts";
import { owned } from "./service.ts";
import { differs, editTranscript, KEPT, replaceTranscript, settle, TranscriptError, transcriptOp } from "./transcript-edit.ts";
import type { MediaAnalysis, Transcript } from "./types.ts";
import { latestVersion } from "./versions.ts";

export const request = z.strictObject({
  media: z.string().max(40), base: z.number().int().min(0), captions: z.boolean().optional(),
  ops: z.array(transcriptOp).min(1).max(50).optional(), action: z.enum(["undo", "redo", "apply"]).optional(), restore: z.number().int().min(0).optional(),
});

/** A saved record is replaced by a changed copy, not changed where it lies. */
const save = (db: Database, a: MediaAnalysis) => { db.editAnalyses = db.editAnalyses.map(x => x.projectId === a.projectId && x.mediaId === a.mediaId ? a : x); };
const analysisOf = (db: Database, who: Principal, projectId: string, media: string) => {
  owned(db, who, projectId);
  return db.editAnalyses.find(a => a.projectId === projectId && a.mediaId === media) ?? (() => { throw new AppError("That footage has not been analysed", 404); })();
};

export async function changeTranscript(who: Principal, projectId: string, input: unknown): Promise<{ revision: number; version?: number; captions?: string }> {
  const parsed = request.safeParse(input);
  if (!parsed.success) throw new AppError("Send media, base and what to change");
  const { media, base, ops, action, restore, captions } = parsed.data;
  const revision = await repo.update(db => {
    const a = { ...analysisOf(db, who, projectId, media) };
    if (db.editJobs.some(j => j.projectId === projectId && j.kind === "analyze" && (j.status === "queued" || j.status === "running"))) throw new AppError("The footage is being transcribed. Wait for it or cancel it first.", 409);
    if ((a.revision ?? 0) !== base) throw new AppError("The transcript was changed elsewhere. Reload and try again.", 409);
    if (action === "apply") return a.revision ?? 0;
    if (action === "undo" || action === "redo") {
      const [from, to] = action === "undo" ? [a.earlier, a.later] : [a.later, a.earlier];
      const next = from?.[0] ?? (() => { throw new AppError(`There is nothing to ${action}.`, 409); })();
      const span = differs(a.transcript, next), rest = from!.slice(1), other = [a.transcript, ...(to ?? [])].slice(0, KEPT);
      [a.earlier, a.later] = action === "undo" ? [rest, other] : [other, rest];
      a.transcript = next; settle(a, span);
    } else if (restore !== undefined) {
      const old = a.earlier?.[restore] ?? (() => { throw new AppError("That earlier transcript is no longer kept.", 404); })();
      replaceTranscript(a, old, "Went back to an earlier transcript");
    } else {
      const probe = db.editMedia.find(m => m.id === media)!.probe;
      let next: Transcript;
      try { next = editTranscript(a.transcript, ops!, probe.duration); }
      catch (e) { if (e instanceof TranscriptError) throw new AppError(e.message, 422); throw e; }
      replaceTranscript(a, next, ops![0].op === "replace" ? `Replaced "${ops![0].find}"` : ops![0].op === "add" ? "Added words" : ops![0].op === "dismiss" ? "Dismissed a warning" : "Corrected words");
    }
    save(db, a);
    return a.revision!;
  });
  if (!captions) return { revision };
  const db = await repo.read(), span = analysisOf(db, who, projectId, media).unapplied, head = latestVersion(db, projectId);
  if (!span || !head) return { revision };
  const done = () => repo.update(d => { const { unapplied: _u, ...a } = analysisOf(d, who, projectId, media); if ((a.revision ?? 0) === revision) save(d, a); });
  try {
    const made = await applyTimeline(who, projectId, head, [{ op: "captions_from_transcript", media, from: span[0], to: span[1] }], { source: "person" });
    await done();
    return { revision, version: made.version };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    // Nothing on screen says those words: there is nothing to bring over. Anything else is told, and stays to be done.
    if (/change nothing|no captions/.test(e.message)) { await done(); return { revision }; }
    return { revision, captions: `The transcript was saved, but the captions were not changed: ${e.message}` };
  }
}
