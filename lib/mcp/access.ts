/** Who an MCP request acts for, and which files it may bring in. */
import { constants } from "node:fs";
import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { rateLimit, type Principal } from "../auth.ts";
import { config } from "../env.ts";
import { WINDOWS } from "../programs.ts";
import { AppError, repo } from "../store.ts";

export const tokenFile = (dir = config().storagePath) => path.join(dir, "mcp-token");

/** Writes a new token that only this computer account can read. An earlier one stops working at once. */
export function writeToken(userId: string) {
  const file = tokenFile();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${userId}.${randomBytes(32).toString("base64url")}`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

/** A web page can never pass: browsers add headers that the bridge does not send, and pages cannot read the token. */
export async function agentPrincipal(req: Request): Promise<Principal> {
  if (!config().mcpEnabled) throw new AppError("The MCP connection is off. Switch it on in Reeloveya under Settings, AI Integrations.", 403);
  if (["origin", "sec-fetch-site", "cookie"].some(h => req.headers.has(h))) throw new AppError("This address is not for browsers", 403);
  const given = Buffer.from(/^Bearer (\S{20,200})$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? ""), file = tokenFile();
  const known = Buffer.from(existsSync(file) ? readFileSync(file, "utf8").trim() : "");
  if (!known.length || given.length !== known.length || !timingSafeEqual(given, known)) throw new AppError("The MCP token is missing or wrong. Create one in Reeloveya under Settings, AI Integrations", 401);
  const userId = known.toString().split(".")[0], users = (await repo.read()).users;
  const user = users.find(u => u.id === userId) ?? (userId === "local" && !users.length && config().mode === "demo" ? { id: "local", email: "local demo" } : undefined);
  if (!user) throw new AppError("The account of this MCP token no longer exists. Run: npm run mcp:token", 401);
  rateLimit(`agent:${user.id}`, 240);
  return { id: user.id, email: user.email, role: "editor" }; // never an approver, whoever it acts for
}

const inside = (dir: string, file: string) => { const r = path.relative(dir, file); return !!r && !r.startsWith("..") && !path.isAbsolute(r); };
/** Opens a file the owner allows. Links are followed before the folder is compared, and the open file itself is checked,
 *  so it cannot be exchanged for another in between. */
export async function openAllowed(asked: string): Promise<{ handle: FileHandle; name: string }> {
  const dirs = config().mcpMediaDirs;
  if (!dirs.length) throw new AppError("No folder is approved for import. The owner approves one in Reeloveya under Settings, AI Integrations.", 403);
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(asked), file = drive && !WINDOWS ? `/mnt/${drive[1].toLowerCase()}/${drive[2].replaceAll("\\", "/")}` : asked;
  // On Windows only drives: merely looking at \\\\server\\share would sign in to that server.
  if ((WINDOWS && !drive) || !path.isAbsolute(file) || file.includes("\0")) throw new AppError("Give the full path of the file");
  // The same answer for "outside" and "not there", so the disk cannot be explored through this.
  const no = () => new AppError("That file is not in an approved folder, or does not exist. Approved folders are set by the owner in MCP_MEDIA_DIRS.", 403);
  const real = await realpath(file).catch(() => { throw no(); });
  const allowed = (await Promise.all(dirs.map(d => realpath(d).catch(() => "")))).filter(Boolean);
  if (!allowed.some(d => inside(d, real))) throw no();
  const handle = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => { throw no(); });
  try {
    const [is, now] = [await handle.stat(), await stat(await realpath(file))];
    if (!is.isFile() || is.ino !== now.ino || is.dev !== now.dev || !allowed.some(d => inside(d, real))) throw no();
  } catch (e) { await handle.close(); throw e instanceof AppError ? e : no(); }
  return { handle, name: path.basename(real) };
}
