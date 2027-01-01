"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { about, merge, withDraft } from "@/lib/edit/draft";
import type { EditPlan } from "@/lib/edit/types";
import type { Operation } from "@/lib/mcp/editor-schema";

export type SaveState = "saved" | "unsaved" | "saving" | "conflict" | "refused";
interface Pending { base: EditPlan; ops: Operation[] }

/** Changes made by hand: shown at once, sent together after a short pause, and never lost or silently merged.
 *  If somebody else changed the same thing meanwhile, both wordings are kept until the person chooses. */
export function useEdits(url: string, newest: EditPlan | undefined, saved: () => Promise<unknown>) {
  const [pending, setPending] = useState<Pending>(), [state, setState] = useState<SaveState>("saved"), [problem, setProblem] = useState("");
  const now = useRef({ pending, newest, sending: false, held: false });
  now.current.pending = pending; now.current.newest = newest;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), line = useRef<Promise<unknown>>(Promise.resolve());
  const keep = (p: Pending | undefined) => { now.current.pending = p; setPending(p); };
  /** One thing at a time, in the order it was asked for: nothing is dropped because something else is being saved. */
  const inTurn = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => { const mine = line.current.then(fn); line.current = mine.catch(() => {}); return mine; }, []);

  /** Sends operations and waits until the version they made has arrived here. */
  const post = useCallback(async (version: number, operations: Operation[]) => {
    const res = await fetch(`${url}/timeline`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base_version: version, operations }) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) location.assign("/login");
    const arrived = async () => { await saved(); for (let i = 0; res.ok && i < 60 && (now.current.newest?.version ?? 0) < data.version; i++) await new Promise(r => setTimeout(r, 25)); };
    return { status: res.status, ok: res.ok, error: data.error as string | undefined, arrived };
  }, [url, saved]);

  const send = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    const p = now.current.pending, head = now.current.newest;
    if (!p) return true;
    if (!head) return false;
    // Somebody made a newer version. The change moves on to it only if nobody touched the same thing.
    if (head.version !== p.base.version && p.ops.some(o => about(p.base, o) !== about(head, o))) { setState("conflict"); setProblem(`Version ${head.version} changed the same thing.`); return false; }
    now.current.sending = true; setState("saving"); setProblem("");
    try {
      const r = await post(head.version, p.ops);
      if (r.ok || (r.status === 422 && /change nothing/.test(r.error ?? ""))) {
        await r.arrived();
        // What was changed while this was being sent is still to be sent, now on top of the version this made.
        const left = now.current.pending?.ops.filter(o => !p.ops.includes(o)) ?? [], top = now.current.newest!;
        keep(left.length ? { base: top, ops: left } : undefined);
        setState(left.length ? "unsaved" : "saved");
        if (left.length && !now.current.held) timer.current = setTimeout(() => void again.current(), 300);
        return true;
      }
      if (r.status === 409) { setState("unsaved"); setProblem(r.error ?? ""); await r.arrived(); return false; }
      setState("refused"); setProblem(r.error ?? `Saving failed (${r.status})`);
      return false;
    } catch { setState("unsaved"); setProblem("The editor cannot be reached. Your change is kept here and will be sent again."); return false; }
    finally { now.current.sending = false; }
  }, [post]);
  const flush = useCallback(() => { now.current.held = false; return inTurn(send); }, [inTurn, send]);
  /** A text field was left: what was typed there is sent. Other changes keep waiting for their pause. */
  const release = useCallback(() => { if (now.current.held) void flush(); }, [flush]);
  const again = useRef(flush);
  again.current = flush;

  /** Changes something on screen at once. With `hold` it is sent when the field is left, not while it is typed. */
  const stage = useCallback((o: Operation, hold = false) => {
    const head = now.current.newest;
    if (!head) return;
    const p = now.current.pending;
    now.current.held = hold;
    keep({ base: p?.base ?? head, ops: merge(p?.ops ?? [], o) });
    setState(s => s === "conflict" || s === "saving" ? s : "unsaved"); setProblem(s => s && "");
    clearTimeout(timer.current);
    if (!hold) timer.current = setTimeout(() => void flush(), 700);
  }, [flush]);
  /** Sends one action now, after anything still waiting. */
  const run = useCallback((...ops: Operation[]): Promise<boolean> => inTurn(async () => {
    while (now.current.pending) if (!(await send())) return false;
    const head = now.current.newest;
    if (!head) return false;
    setState("saving"); setProblem("");
    try {
      const r = await post(head.version, ops);
      setState(r.ok ? "saved" : "refused"); setProblem(r.ok ? "" : r.error ?? `Failed (${r.status})`);
      await r.arrived();
      if (now.current.pending) setState("unsaved");
      return r.ok;
    } catch { setState("refused"); setProblem("The editor cannot be reached. Nothing was changed."); return false; }
  }), [inTurn, send, post]);
  const discard = useCallback(() => { clearTimeout(timer.current); keep(undefined); setState("saved"); setProblem(""); }, []);
  /** After a conflict: my change goes on top of the newer version. */
  const insist = useCallback(() => { const p = now.current.pending, head = now.current.newest; if (p && head) { keep({ ...p, base: head }); void flush(); } }, [flush]);

  // A new version arrived under a change that is waiting.
  useEffect(() => {
    const p = now.current.pending;
    if (!p || !newest || newest.version === p.base.version || now.current.sending) return;
    if (p.ops.some(o => about(p.base, o) !== about(newest, o))) { clearTimeout(timer.current); setState("conflict"); setProblem(`Version ${newest.version} changed the same thing.`); }
    else keep({ ...p, base: newest });
  }, [newest]);
  // After a refusal because of a newer version or a lost connection, try again by itself, calmly.
  useEffect(() => { if (state !== "unsaved" || !problem) return; const t = setTimeout(() => void flush(), 2500); return () => clearTimeout(t); }, [state, problem, flush, newest]);
  useEffect(() => {
    if (!pending) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [pending]);
  // Going to another project does not lose what was waiting for its pause.
  useEffect(() => () => { clearTimeout(timer.current); if (now.current.pending) void again.current(); }, []);

  const plan = useMemo(() => newest && (pending ? withDraft(newest, pending.ops) : newest), [newest, pending]);
  return { plan, pending: pending?.ops ?? [], state, problem, stage, run, flush, release, discard, insist };
}
export type Edits = ReturnType<typeof useEdits>;
