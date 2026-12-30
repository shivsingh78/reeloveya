import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./env.ts";
import { AppError, newId, now, repo } from "./store.ts";
import type { Role, User } from "./types.ts";

export const COOKIE = "rv_session";
export const SESSION_HOURS = 12;
export type Principal = { id: string; email: string; role: Role };
const derive = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 64)).toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const actual = await derive(password, Buffer.from(salt, "hex"), 64);
  return timingSafeEqual(actual, Buffer.from(hash, "hex"));
}

function secret() {
  const c = config();
  if (c.authSecret) {
    if (c.authSecret.length < 32) throw new AppError("AUTH_SECRET must be at least 32 characters", 500);
    return c.authSecret;
  }
  if (c.mode === "live") throw new AppError("AUTH_SECRET is required in live mode", 500);
  const file = path.join(c.storagePath, "auth-secret");
  if (!existsSync(file)) { mkdirSync(c.storagePath, { recursive: true }); writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 }); }
  return readFileSync(file, "utf8");
}
const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export function createSession(user: User, hours = SESSION_HOURS) {
  const payload = Buffer.from(JSON.stringify({ u: user.id, v: user.passwordHash.slice(-12), e: Date.now() + hours * 3_600_000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}
/** Role always comes from the stored user, never from the token. */
export async function readSession(token: string | undefined): Promise<Principal | null> {
  const [payload, mac] = (token ?? "").split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload)), given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (data.e < Date.now()) return null;
  const user = (await repo.read()).users.find(u => u.id === data.u);
  return user && user.passwordHash.slice(-12) === data.v ? { id: user.id, email: user.email, role: user.role } : null;
}
export const cookieValue = (header: string | null, name = COOKIE) => header?.split(/;\s*/).find(c => c.startsWith(name + "="))?.slice(name.length + 1);

const g = globalThis as unknown as { rvHits?: Map<string, number[]> };
/** Fixed-window limiter, per process. */
export function rateLimit(key: string, max: number, windowMs = 60_000) {
  const hits: Map<string, number[]> = (g.rvHits ??= new Map());
  const recent = (hits.get(key) ?? []).filter(t => Date.now() - t < windowMs);
  if (recent.length >= max) throw new AppError("Too many requests. Wait a minute and try again.", 429);
  hits.set(key, [...recent, Date.now()]);
}

export async function login(email: unknown, password: unknown) {
  const address = String(email ?? "").trim().toLowerCase().slice(0, 120);
  rateLimit(`login:${address}`, 5);
  rateLimit("login:*", 30);
  const user = (await repo.read()).users.find(u => u.email === address);
  // Hash even when the user is unknown, so timing does not reveal accounts.
  const ok = await verifyPassword(String(password ?? "").slice(0, 200), user?.passwordHash ?? "00:" + "0".repeat(128));
  if (!user || !ok) throw new AppError("Wrong email or password", 401);
  return user;
}

export async function addUser(email: string, password: string, role: Role) {
  const address = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw new AppError("Enter a valid email");
  if (password.length < 10) throw new AppError("Password needs at least 10 characters");
  if (role !== "editor" && role !== "approver") throw new AppError("Role must be editor or approver");
  const passwordHash = await hashPassword(password);
  return repo.update(db => {
    const existing = db.users.find(u => u.email === address);
    if (existing) { Object.assign(existing, { passwordHash, role }); return existing; }
    const user: User = { id: newId(), email: address, role, passwordHash, createdAt: now() };
    db.users.push(user);
    return user;
  });
}
