import { assertHost, handle } from "@/lib/http";
import { agentPrincipal } from "@/lib/mcp/access";
import { callEditorTool } from "@/lib/mcp/editor-tools";
export const dynamic = "force-dynamic";
/** For the local MCP bridge only. It has its own token, and no route here approves, exports or deletes. */
export const POST = (req: Request, { params }: { params: Promise<{ tool: string }> }) => handle(async () => {
  assertHost(req);
  const who = await agentPrincipal(req);
  const agent = (req.headers.get("x-agent-name") ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40) || "AI app";
  return callEditorTool((await params).tool, await req.json(), who, agent);
});
