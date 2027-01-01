/** The MCP server: a thin bridge from an AI app (stdio) to the running Reeloveya app (loopback HTTP). It holds no state and
 *  never opens the project store or a video, so any number of AI apps can start one. Run with: node_modules/.bin/tsx scripts/mcp.ts */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { INSTRUCTIONS, TOOLS, type ToolName } from "../lib/mcp/editor-schema.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The desktop app writes where it is running, because its address and work folder can differ. Read at each call: the app
 *  may be started after this. */
const note = process.env.REELOVEYA_DESKTOP_NOTE || (import.meta.url.endsWith(".mjs") && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Reeloveya", "running.json") : "");
const running = (): { url: string; data: string } | undefined => { try { return note ? JSON.parse(readFileSync(note, "utf8")) : undefined; } catch { return undefined; } };
const address = () => new URL(process.env.REELOVEYA_URL || running()?.url || "http://127.0.0.1:3100");
const base = address();
// The token goes nowhere but this computer.
if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) { console.error("REELOVEYA_URL must be an address on this computer"); process.exit(1); }
const tokenIn = () => process.env.REELOVEYA_MCP_TOKEN_FILE || path.join(process.env.REELOVEYA_DATA_DIR || running()?.data || path.join(root, "data"), "mcp-token");

async function call(tool: ToolName, args: unknown, agent: string, signal?: AbortSignal) {
  if (note && !running()) throw new Error("Reeloveya is not running. Ask the user to start the Reeloveya app.");
  const base = address(), tokenFile = tokenIn();
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" && !["localhost", "[::1]"].includes(base.hostname)) throw new Error("The address of Reeloveya must be on this computer");
  if (!existsSync(tokenFile)) throw new Error(note ? "Reeloveya has no access token yet. Ask the user to create one in Reeloveya under Settings, AI Integrations." : "Reeloveya has no MCP token yet. In its folder run: npm run mcp:token");
  let res: Response;
  try {
    res = await fetch(new URL(`/api/agent/${tool}`, base), {
      method: "POST", body: JSON.stringify(args), redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(280_000)]) : AbortSignal.timeout(280_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${readFileSync(tokenFile, "utf8").trim()}`, "x-agent-name": agent },
    });
  } catch (e: any) {
    if (signal?.aborted) throw e;
    throw new Error(e?.cause?.code === "ECONNREFUSED" ? `Reeloveya is not running at ${base.origin}. Ask the user to start ${note ? "the Reeloveya app" : `it: npm run dev, in ${root}`}` : `Reeloveya did not answer at ${base.origin} (${e?.cause?.code ?? e?.name})`);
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
