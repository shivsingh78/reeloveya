import { authorize, failure } from "@/lib/http";
import { owned } from "@/lib/edit/service";
import { latestVersion } from "@/lib/edit/versions";
import { position, subscribe, untilShutdown, type LiveEvent } from "@/lib/live/events";
import { repo } from "@/lib/store";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Server-sent events for one project. Every connection starts with "sync": whatever was missed while away, the watcher
 *  now loads the stored state again, so nothing has to be replayed. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const who = await authorize(req), { id } = await params;
    owned(await repo.read(), who, id);
    const text = new TextEncoder();
    let end = () => {};
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const write = (s: string) => { if (!open) return; if ((controller.desiredSize ?? 0) < -500) return end(); try { controller.enqueue(text.encode(s)); } catch { end(); } };
        const send = (e: Pick<LiveEvent, "id" | "type" | "data"> | { id: string; type: "sync"; data: object }) => write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e.data)}\n\n`);
        const stop = subscribe(id, send);
        // Also notices a session that has ended or a project that is gone.
        const beat = setInterval(async () => {
          try { owned(await repo.read(), await authorize(req), id); write("event: ping\ndata: {}\n\n"); } catch { end(); }
        }, 15_000);
        end = () => { if (!open) return; open = false; clearInterval(beat); stop(); forget(); try { controller.close(); } catch {} };
        const forget = untilShutdown(() => end());
        req.signal.addEventListener("abort", end);
        write("retry: 1500\n\n");
        const db = await repo.read();
        send({ id: position(), type: "sync", data: { version: latestVersion(db, id) } });
      },
      cancel() { end(); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "close", "X-Accel-Buffering": "no" } });
  } catch (e) { return failure(e); }
}
