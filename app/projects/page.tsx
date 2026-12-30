"use client";
import Link from "next/link";
import { useState } from "react";
import { Download } from "lucide-react";
import { Alert, api, Badge, Empty, Loading, Title, useData } from "@/components/ui";

export default function Projects() {
  const { data, error, reload } = useData();
  const [msg, setMsg] = useState("");
  if (!data) return <Loading error={error} />;
  async function retry(scriptId: string, quality = "final") {
    setMsg("");
    try { await api(`/api/scripts/${scriptId}/render`, { method: "POST", body: { quality } }); await reload(); } catch (e: any) { setMsg(e.message); }
  }
  return (
    <>
      <Title title="Video Projects" sub="Every completed video is a real MP4 file, checked with ffprobe." />
      <div className="mb-3"><Alert>{msg || error}</Alert></div>
      {data.renders.length === 0 ? <Empty>No videos yet. <Link href="/studio" className="text-accent underline">Approve a script</Link> to render one.</Empty> : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.renders.map(r => {
            const current = data.scripts.find(s => s.id === r.scriptId)?.version === r.version;
            return (
              <li key={r.id} className="card">
                <div className="mb-3 flex aspect-[9/16] items-center justify-center overflow-hidden rounded-lg bg-black">
                  {r.status === "completed"
                    ? <video controls playsInline preload="metadata" className="h-full w-full" poster={`/api/renders/${r.id}/file?poster`} src={`/api/renders/${r.id}/file`} />
                    : <p className="px-4 text-center text-sm text-mute" role="status">{r.status === "failed" ? "Render failed" : r.status === "queued" ? "Waiting to render…" : "Rendering… usually under a minute for 15 seconds"}</p>}
                </div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="min-w-0 break-words font-medium">{r.topic}</h2><Badge tone={r.status}>{r.status}</Badge>
                </div>
                <p className="mt-1 text-xs tabular-nums text-mute">
                  Version {r.version}{!current && " (script has changed since)"}
                  {r.status === "completed" && <><br />{r.width}×{r.height}, {r.duration}s, {((r.sizeBytes ?? 0) / 1e6).toFixed(1)} MB, {r.hasAudio ? (r.voice === "sarvam" ? "Sarvam voice" : "with narration") : "silent prototype"}{r.quality === "preview" && ", preview quality"}{r.captionSync === "segment audio" && ", captions timed per segment"}</>}
                </p>
                {r.note && <p className="mt-2 text-xs text-amber-300">{r.note}</p>}
                {r.error && <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap break-words text-xs text-rose-300">{r.error}</pre>}
                {r.status === "completed" && <a className="btn btn-primary mt-3 w-full" href={`/api/renders/${r.id}/file?download=1`}><Download size={16} aria-hidden />Download MP4</a>}
                {r.status === "failed" && <button className="btn mt-3 w-full" onClick={() => retry(r.scriptId, r.quality)}>Retry render</button>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
