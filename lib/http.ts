import { NextResponse } from "next/server";
import { config } from "./env.ts";
import { cookieValue, rateLimit, readSession, type Principal } from "./auth.ts";
import { AppError, repo } from "./store.ts";
import type { Role } from "./types.ts";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });

export function failure(e: unknown) {
  if (e instanceof AppError) return json({ error: e.message }, e.status);
  if (e instanceof SyntaxError) return json({ error: "Invalid request body" }, 400);
  // Message only: request bodies, headers and credentials never go to the log.
  console.error("request failed:", e instanceof Error ? `${e.name}: ${e.message}` : "unknown error");
  return json({ error: "Something went wrong on the server" }, 500);
}
export async function handle(fn: () => Promise<unknown> | unknown) {
  try { return json(await fn()); } catch (e) { return failure(e); }
}

/** Blocks requests addressed to a hostname we do not serve (DNS rebinding). */
export function assertHost(req: Request) {
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "").toLowerCase();
  const allowed = ["localhost", "127.0.0.1", "[::1]"];
  try { allowed.push(new URL(config().appUrl).hostname.toLowerCase()); } catch {}
  if (!allowed.includes(host)) throw new AppError("Unknown host. Set APP_URL to the address you use.", 403);
}

/** Demo mode is open until the first account exists. Live mode always needs a signed-in user. */
export async function authorize(req: Request, role: Role = "editor", maxBytes = 55 * 1024 * 1024): Promise<Principal & { open?: boolean }> {
  assertHost(req);
  const user = await readSession(cookieValue(req.headers.get("cookie")));
  const open = config().mode === "demo" && !user && !(await repo.read()).users.length;
  const who = user ?? (open ? { id: "local", email: "local demo", role: "approver" as Role, open: true } : null);
  if (!who) throw new AppError("Sign in to continue", 401);
  if (role === "approver" && who.role !== "approver") throw new AppError("Only an approver can do this", 403);
  // Another website may not act here through the browser of somebody who has this app open.
  const from = req.method === "GET" ? null : req.headers.get("origin");
  if (from && from !== "null" ? URL.parse(from)?.host !== req.headers.get("host") : from === "null") throw new AppError("This request came from another website", 403);
  if (req.method !== "GET") rateLimit(`write:${who.id}`, 90);
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) throw new AppError("Upload is too large", 413);
  return who;
}
export const guarded = (req: Request, role: Role, fn: (who: Principal) => Promise<unknown> | unknown) =>
  handle(async () => fn(await authorize(req, role)));
