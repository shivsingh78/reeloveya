import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { env, tempData } from "./helpers";
const dir = tempData("security");
import { addUser, createSession, login, readSession } from "../../lib/auth";
import { authorize } from "../../lib/http";
import { callTool, TOOLS, toolSchemas } from "../../lib/mcp/tools";
import { createScript } from "../../lib/scripts";
import { repo } from "../../lib/store";
import { POST as action } from "../../app/api/scripts/[id]/[action]/route";

after(() => rmSync(dir, { recursive: true, force: true }));
const req = (cookie = "", method = "POST", body?: unknown, host = "127.0.0.1:3100") =>
  new Request("http://127.0.0.1:3100/api/x", { method, headers: { host, cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

test("open only until an account exists, and only on a known host", async () => {
  assert.equal((await authorize(req(), "approver")).open, true);
  await assert.rejects(authorize(req("", "POST", undefined, "attacker.example")), /Unknown host/);
  env({ APP_MODE: "live", AUTH_SECRET: "y".repeat(40) }); process.env.REELOVEYA_DATA_DIR = dir;
  await assert.rejects(authorize(req()), /Sign in/);
  env(); process.env.REELOVEYA_DATA_DIR = dir;
});

test("roles are enforced by the route handlers", async () => {
  const editor = await addUser("ed@test.local", "editor-password-1", "editor");
  const boss = await addUser("boss@test.local", "approver-password-1", "approver");
  assert.ok(!(await repo.read()).users.some(u => u.passwordHash.includes("password")));
  const cookie = (u: typeof editor) => `rv_session=${createSession(u)}`;
  await assert.rejects(authorize(req()), /Sign in/);
  await assert.rejects(authorize(req(cookie(editor)), "approver"), /approver/);
  const s = await createScript({ topic: "Roles", language: "english", duration: 10 });
  const call = (who: string, name: string) => action(req(who, "POST", { version: 1 }), { params: Promise.resolve({ id: s.id, action: name }) });
  assert.equal((await call("", "render")).status, 401);
  assert.equal((await call(cookie(editor), "render")).status, 403); // signed in, but not approved
  assert.equal((await call(cookie(editor), "submit")).status, 200);
  assert.equal((await call(cookie(editor), "approve")).status, 403);
  assert.equal((await call(cookie(boss), "approve")).status, 200);
  assert.equal((await repo.read()).audit.at(-1)!.actor, "boss@test.local");
});

test("sessions expire, cannot be forged and end when the password changes", async () => {
  const u = await login("ED@test.local", "editor-password-1");
  const token = createSession(u);
  assert.equal((await readSession(token))?.role, "editor");
  assert.equal(await readSession(createSession(u, -1)), null);
  assert.equal(await readSession(token.slice(0, -2) + "xx"), null);
  await addUser("ed@test.local", "another-password-2", "editor");
  assert.equal(await readSession(token), null);
  await assert.rejects(login("ed@test.local", "wrong"), /Wrong/);
  await assert.rejects(login("nobody@test.local", "wrong"), /Wrong/);
  for (let i = 0; i < 4; i++) await assert.rejects(login("ed@test.local", "wrong"));
  await assert.rejects(login("ed@test.local", "another-password-2"), /Too many/);
});

test("MCP tools: disabled by default, authenticated, cannot approve or bypass approval", async () => {
  const who = { id: "m", email: "m@test.local", role: "approver" as const };
  await assert.rejects(callTool("discover_trends", {}, who), /disabled/);
  process.env.MCP_ENABLED = "true";
  await assert.rejects(callTool("discover_trends", {}, null), /Authentication/);
  assert.ok(!Object.keys(TOOLS).some(t => /approve|reject/.test(t)));
  assert.equal(toolSchemas().length, 8);
  const s = await createScript({ topic: "Via tool", language: "english", duration: 10 });
  await assert.rejects(callTool("generate_video", { script_id: s.id }, who), /approval/);
  await assert.rejects(callTool("generate_video", { script_id: "../../etc" }, who), /Invalid/);
  await assert.rejects(callTool("toString", {}, who), /Unknown tool/);
});
