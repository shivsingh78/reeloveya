import { guarded } from "@/lib/http";
import { finishSetup, needDesktop, setupDone, setupState } from "@/lib/desktop/setup";
import { fetchModel, fetching, removeModel, stopFetching, useModel as chooseModel } from "@/lib/desktop/models";
import { AppError } from "@/lib/store";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => guarded(req, "approver", async () => { needDesktop(); const q = new URL(req.url).searchParams; return q.has("first") ? { done: setupDone() } : q.has("progress") ? { fetching: fetching() ?? null } : setupState(); });
export const POST = (req: Request) => guarded(req, "approver", async () => {
  needDesktop();
  const b = await req.json();
  if (b.action === "fetch") void fetchModel(b.model);
  else if (b.action === "stop") { stopFetching(); await new Promise(r => setTimeout(r, 200)); }
  else if (b.action === "use") chooseModel(String(b.model ?? ""));
  else if (b.action === "remove") removeModel(b.model);
  else if (b.action === "done") finishSetup();
  else throw new AppError("Unknown action");
  return setupState();
});
