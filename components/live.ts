"use client";
import { useEffect, useRef, useState } from "react";

export interface LiveMessage { type: string; data: { job?: string; kind?: string; status?: string; progress?: string; version?: number; by?: string } }
const TYPES = ["sync", "timeline.updated", "analysis.completed", "job.queued", "job.progress", "preview.ready", "export.ready", "job.completed", "job.failed", "job.cancelled", "project.updated"];

/** Follows a project. `reload` fetches the stored state, which is the only truth: it runs at every connection, so changes
 *  made while the connection was away are picked up. Progress alone is passed on without a reload. */
export function useLive(url: string, reload: () => Promise<unknown>, onProgress: (m: LiveMessage) => void) {
  const [connected, setConnected] = useState(false);
  const latest = useRef({ reload, onProgress });
  useEffect(() => { latest.current = { reload, onProgress }; });
  useEffect(() => {
    let source: EventSource | undefined, closed = false, heard = Date.now(), busy = false, again = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // One reload at a time, and one more if something happened meanwhile: the last state always arrives.
    const refresh = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try { do { again = false; await latest.current.reload(); } while (again && !closed); } finally { busy = false; }
    };
    const open = () => {
      if (closed) return;
      source?.close();
      heard = Date.now();
      const s = source = new EventSource(url);
      const on = (type: string) => (e: MessageEvent) => {
        if (s !== source) return;
        heard = Date.now();
        setConnected(true);
        if (type === "ping") return;
        const m: LiveMessage = { type, data: JSON.parse(e.data) };
        if (type === "job.progress") latest.current.onProgress(m); else void refresh();
      };
      for (const t of [...TYPES, "ping"]) s.addEventListener(t, on(t));
      s.onerror = () => {
        if (s !== source) return;
        setConnected(false);
        // The browser tries again by itself unless the answer was an error, such as a server that is still starting.
        if (s.readyState === EventSource.CLOSED) { clearTimeout(retry); retry = setTimeout(open, 3000); }
      };
    };
    open();
    // A connection can die without a word, for example while the computer sleeps. The server speaks every 15 seconds.
    const watch = setInterval(() => { if (Date.now() - heard > 40_000) { setConnected(false); open(); } }, 5000);
    const back = () => { if (document.visibilityState === "visible") { if (Date.now() - heard > 20_000) open(); else void refresh(); } };
    document.addEventListener("visibilitychange", back);
    return () => { closed = true; clearInterval(watch); clearTimeout(retry); document.removeEventListener("visibilitychange", back); source?.close(); };
  }, [url]);
  // Without a connection the editor falls back to asking.
  useEffect(() => { if (connected) return; const t = setInterval(() => void latest.current.reload(), 4000); return () => clearInterval(t); }, [connected]);
  return connected;
}
