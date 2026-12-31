/** The MCP server: a thin bridge from an AI app (stdio) to the running Reeloveya app (loopback HTTP). It holds no state and
 *  never opens the project store or a video, so any number of AI apps can start one. Run with: node_modules/.bin/tsx scripts/mcp.ts */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { INSTRUCTIONS, TOOLS, type ToolName } from "../lib/mcp/editor-schema.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = new URL(process.env.REELOVEYA_URL || "http://127.0.0.1:3100");
// The token goes nowhere but this computer.
if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) { console.error("REELOVEYA_URL must be an address on this computer"); process.exit(1); }
const tokenFile = process.env.REELOVEYA_MCP_TOKEN_FILE || path.join(process.env.REELOVEYA_DATA_DIR || path.join(root, "data"), "mcp-token");

async function call(tool: ToolName, args: unknown, agent: string, signal?: AbortSignal) {
  if (!existsSync(tokenFile)) throw new Error("Reeloveya has no MCP token yet. In its folder run: npm run mcp:token");
  let res: Response;
  try {
    res = await fetch(new URL(`/api/agent/${tool}`, base), {
      method: "POST", body: JSON.stringify(args), redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(280_000)]) : AbortSignal.timeout(280_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${readFileSync(tokenFile, "utf8").trim()}`, "x-agent-name": agent },
    });
  } catch (e: any) {
    if (signal?.aborted) throw e;
    throw new Error(e?.cause?.code === "ECONNREFUSED" ? `Reeloveya is not running at ${base.origin}. Ask the user to start it: npm run dev, in ${root}` : `Reeloveya did not answer at ${base.origin} (${e?.cause?.code ?? e?.name})`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Reeloveya answered with status ${res.status}`);
  return data;
}

serveStdio(() => {
  const server = new McpServer({ name: "reeloveya", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  for (const [name, t] of Object.entries(TOOLS) as [ToolName, (typeof TOOLS)[ToolName]][]) {
    server.registerTool(name, { description: t.description, inputSchema: t.input as any, annotations: { readOnlyHint: !t.writes, destructiveHint: false, openWorldHint: false } }, async (args: any, ctx: any) => {
      const agent = (ctx?.mcpReq?.envelope?.["io.modelcontextprotocol/clientInfo"]?.name ?? (server.server as any).getClientVersion?.()?.name ?? "AI app");
      const { $images = [], ...data } = await call(name, args, agent, ctx?.mcpReq?.signal);
      return { content: [{ type: "text" as const, text: JSON.stringify(data) }, ...$images.map((image: string) => ({ type: "image" as const, data: image, mimeType: "image/jpeg" }))] };
    });
  }
  return server;
});
console.error(`Reeloveya MCP bridge ready, for ${base.origin}`);
