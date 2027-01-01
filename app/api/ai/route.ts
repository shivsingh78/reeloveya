import { guarded } from "@/lib/http";
import { change, check, connect, disconnect, mcpToken, overview, trial } from "@/lib/ai/integrations";
import { AppError } from "@/lib/store";
export const dynamic = "force-dynamic";
/** A key only ever goes in. Nothing here gives one back. */
export const GET = (req: Request) => guarded(req, "editor", overview);
export const PATCH = (req: Request) => guarded(req, "approver", async who => { await change(await req.json()); return overview(who); });
export const POST = (req: Request) => guarded(req, "approver", async who => {
  const b = await req.json();
  let result: unknown;
  if (b.action === "connect") await connect(b.provider, b.key);
  else if (b.action === "disconnect") await disconnect(b.provider);
  else if (b.action === "check") result = await check(b.provider, req.signal);
  else if (b.action === "test") result = await trial(b.provider, req.signal);
  else if (b.action === "token") mcpToken(who, true);
  else if (b.action === "revoke") mcpToken(who, false);
  else throw new AppError("Unknown action");
  return { ...await overview(who), result };
});
