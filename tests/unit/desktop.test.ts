import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "rv-desktop-"));
Object.assign(process.env, { REELOVEYA_DATA_DIR: dir, DATABASE_URL: "", AI_PROVIDER: "", REELOVEYA_DESKTOP: "1", REELOVEYA_MODELS_DIR: path.join(dir, "models"), TRANSCRIBE_MODEL: "", TRANSCRIBE_PYTHON: process.execPath, REELOVEYA_START_SECRET: "s".repeat(64), APP_MODE: "live", AUTH_SECRET: "a".repeat(64) });
const { fetchModel, fetching, removeModel, stopFetching, useModel: choose } = await import("../../lib/desktop/models.ts");
const { ownerSession } = await import("../../lib/desktop/setup.ts");
const { readSession, addUser } = await import("../../lib/auth.ts");
const { transcriptionProblem } = await import("../../lib/edit/transcribe.ts");
const { aiChoice, config } = await import("../../lib/env.ts");
const { repo } = await import("../../lib/store.ts");

// A made-up model of a few hundred kilobytes, served from this computer.
const big = randomBytes(600_000), small = Buffer.from("{}");
const blob = (b: Buffer) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const list: any = [{ id: "small", title: "", about: "", repo: "made/up", revision: "abc", memoryGb: 1, files: [{ name: "config.json", size: 2, blob: blob(small) }, { name: "model.bin", size: big.length, sha256: createHash("sha256").update(big).digest("hex") }] }];
let asked: string[] = [], serve: "all" | "half" | "damaged" | "slow" = "all";
const server = createServer((req, res) => {
  asked.push(`${req.url} ${req.headers.range ?? ""}`.trim());
  if (req.url!.endsWith("config.json")) return void res.end(small);
  const at = Number(/bytes=(\d+)/.exec(req.headers.range ?? "")?.[1] ?? 0), body = serve === "damaged" ? randomBytes(big.length) : big;
  res.writeHead(at ? 206 : 200);
  if (serve === "half") { res.write(body.subarray(at, 300_000)); setTimeout(() => res.destroy(), 100); }
  else if (serve === "slow") res.write(body.subarray(at, 300_000));
  else res.end(body.subarray(at));
});
await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
const from = `http://127.0.0.1:${(server.address() as any).port}`, folder = path.join(dir, "models", "small");
beforeEach(() => { asked = []; serve = "all"; });
after(async () => { server.closeAllConnections(); server.close(); await repo.close(); rmSync(dir, { recursive: true, force: true }); });

test("no AI is chosen until a person chooses one", () => assert.equal(aiChoice(), "template"));

test("without a speech model the reason is given", () => assert.match(transcriptionProblem(), /No speech model has been chosen/));

test("a download that breaks off goes on where it stopped, and is then used", async () => {
  serve = "half";
  await fetchModel("small", from, list);
  assert.match(fetching()!.error!, /goes on from here/);
  assert.ok(!existsSync(path.join(folder, "model.bin")));
  serve = "all"; asked = [];
  await fetchModel("small", from, list);
  assert.equal(fetching()!.error, undefined);
  assert.deepEqual(asked, ["/made/up/resolve/abc/model.bin bytes=300000-"]);
  assert.ok(readFileSync(path.join(folder, "model.bin")).equals(big));
  assert.equal(config().edit.transcribeModel, folder);
  assert.equal(transcriptionProblem(), "");
  removeModel("small");
  assert.ok(!existsSync(folder));
  assert.match(transcriptionProblem(), /No speech model/);
});

test("a file without the published checksum is thrown away", async () => {
  serve = "damaged";
  await fetchModel("small", from, list);
  assert.match(fetching()!.error!, /damaged and was deleted/);
  assert.ok(!existsSync(path.join(folder, "model.bin")) && !existsSync(path.join(folder, "model.bin.part")));
});

test("a download can be stopped, and only one runs at a time", async () => {
  serve = "slow";
  const job = fetchModel("small", from, list);
  await new Promise(r => setTimeout(r, 200));
  assert.throws(() => fetchModel("small", from, list), /already being downloaded/);
  stopFetching(); await job;
  assert.match(fetching()!.error!, /Stopped/);
  assert.throws(() => fetchModel("../x", from, list), /Unknown speech model/);
});

test("a model of one's own needs all its files", () => {
  const own = path.join(dir, "own"); mkdirSync(own);
  assert.throws(() => choose(own), /no speech model in that folder/);
  for (const f of ["model.bin", "config.json", "tokenizer.json"]) writeFileSync(path.join(own, f), "x");
  choose(own);
  assert.equal(config().edit.transcribeModel, own);
  assert.throws(() => choose("relative/folder"), /no speech model/);
});

test("the owner is one account that nobody can sign in with, and existing work keeps its owner", async () => {
  const a = await readSession(await ownerSession()), b = await readSession(await ownerSession());
  assert.equal(a!.role, "approver"); assert.equal(a!.id, b!.id);
  const old = await addUser("old@test.local", "long-enough-1", "approver");
  await repo.update(db => { db.editProjects.push({ id: "p1", ownerId: old.id, name: "x", createdAt: "", updatedAt: "" } as any); });
  assert.equal((await readSession(await ownerSession()))!.id, old.id);
});

test("only the program that started the server gets a session", async () => {
  const { POST } = await import("../../app/api/desktop/session/route.ts"), ask = (secret: string, host = "127.0.0.1:1") => POST(new Request("http://127.0.0.1:1/api/desktop/session", { method: "POST", headers: { host, "x-reeloveya-start": secret } }));
  assert.equal((await ask("x".repeat(64))).status, 403);
  assert.equal((await ask("")).status, 403);
  assert.equal((await ask("s".repeat(64), "evil.example")).status, 403);
  assert.equal((await ask("s".repeat(64))).status, 200);
  process.env.REELOVEYA_DESKTOP = "";
  assert.equal((await ask("s".repeat(64))).status, 404);
  process.env.REELOVEYA_DESKTOP = "1";
});
