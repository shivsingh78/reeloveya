/** What the desktop app needs, looked at rather than assumed, and the account it works as. */
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { accessSync, constants, rmSync, statfsSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { changePrefs, readPrefs } from "../ai/prefs.ts";
import { aiChoice, config } from "../env.ts";
import { createSession, hashPassword } from "../auth.ts";
import { pythonEnv } from "../programs.ts";
import { ffmpegPath, ffprobePath } from "../render/probe.ts";
import { AppError, newId, now, repo } from "../store.ts";
import { fetching, folderOf, installed, MODELS, sizeOf } from "./models.ts";

export const isDesktop = () => process.env.REELOVEYA_DESKTOP === "1";
export const needDesktop = () => { if (!isDesktop()) throw new AppError("Not found", 404); };

/** The person at this Windows account. Nobody can sign in with it: its password is random and told to no one. The window
 *  gets a session from the program that started the server, by a secret made anew at each start. */
export async function ownerSession(): Promise<string> {
  const passwordHash = await hashPassword(randomBytes(32).toString("hex"));
  const user = await repo.update(db => {
    // A work folder that came from elsewhere already has accounts: the one that owns the work goes on.
    const own = (id: string) => db.editProjects.filter(p => p.ownerId === id).length;
    const known = db.users.filter(u => u.role === "approver").sort((a, b) => own(b.id) - own(a.id))[0];
    if (known) return structuredClone(known);
    const u = { id: newId(), email: "owner@this-computer.local", role: "approver" as const, passwordHash, createdAt: now() };
    db.users.push(u);
    return structuredClone(u);
  });
  return createSession(user);
}

const run = promisify(execFile);
const works = async (file: string, args: string[], env?: NodeJS.ProcessEnv): Promise<{ ok: boolean; detail: string }> => {
  try { const { stdout, stderr } = await run(file, args, { timeout: 60_000, windowsHide: true, ...(env ? { env } : {}) }); return { ok: true, detail: (stdout || stderr).split("\n")[0].trim().slice(0, 90) }; }
  catch (e: any) { return { ok: false, detail: e?.code === "ENOENT" ? "The program is missing" : String(e?.stderr || e?.message).trim().split("\n").at(-1)!.slice(0, 160) }; }
};
export interface Row { id: string; title: string; state: "ok" | "warn" | "bad"; detail: string }

export async function setupState() {
  const c = config(), dir = c.storagePath, gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`, rows: Row[] = [];
  const memory = totalmem(), s = statfsSync(dir), free = s.bavail * s.bsize;
  rows.push({ id: "memory", title: "Memory", state: memory > 7.5 * 1024 ** 3 ? "ok" : "warn", detail: `${gb(memory)}, ${cpus().length} processor threads${memory > 7.5 * 1024 ** 3 ? "" : ". 8 GB or more is better; close other programs while rendering"}` });
  rows.push({ id: "disk", title: "Disk space", state: free > 10 * 1024 ** 3 ? "ok" : free > 3 * 1024 ** 3 ? "warn" : "bad", detail: `${gb(free)} free where your work is kept` });
  let writes = true;
  try { accessSync(dir, constants.W_OK); const probe = path.join(dir, `.write-${newId()}`); writeFileSync(probe, "x"); rmSync(probe); } catch { writes = false; }
  rows.push({ id: "workspace", title: "Work folder", state: writes ? "ok" : "bad", detail: writes ? dir : `Nothing can be saved in ${dir}` });
  const [ffmpeg, ffprobe, browser, speech, faces] = await Promise.all([
    works(ffmpegPath(), ["-version"]), works(ffprobePath(), ["-version"]),
    // It prints nothing on Windows, so it is asked to draw an empty page.
    process.env.HYPERFRAMES_BROWSER_PATH ? works(process.env.HYPERFRAMES_BROWSER_PATH, ["--no-sandbox", "--dump-dom", "about:blank"]) : { ok: true, detail: "" },
    c.edit.transcribePython ? works(c.edit.transcribePython, ["-c", "import faster_whisper,ctranslate2;print('Faster-Whisper',faster_whisper.__version__)"], pythonEnv()) : { ok: false, detail: "Not part of this copy" },
    c.edit.transcribePython ? works(c.edit.transcribePython, ["-c", "import cv2;print('OpenCV',cv2.__version__)"], pythonEnv()) : { ok: false, detail: "Not part of this copy" },
  ]);
  const video = ffmpeg.ok && ffprobe.ok;
  rows.push({ id: "video", title: "Video tools", state: video ? "ok" : "bad", detail: video ? ffmpeg.detail.replace(/ Copyright.*/, "") : ffmpeg.ok ? ffprobe.detail : ffmpeg.detail });
  rows.push({ id: "drawing", title: "Captions and graphics", state: browser.ok ? "ok" : "bad", detail: browser.ok ? "Ready" : browser.detail });
  rows.push({ id: "speech", title: "Speech recognition program", state: speech.ok ? "ok" : "warn", detail: speech.detail });
  rows.push({ id: "faces", title: "Finding faces", state: faces.ok ? "ok" : "warn", detail: faces.detail });
  const prefs = readPrefs(dir), chosen = prefs.speechModel, ai = aiChoice();
  return {
    rows, done: !!prefs.setupDone, memoryGb: memory / 1024 ** 3,
    speech: { chosen: chosen ? MODELS.find(m => folderOf(m) === chosen)?.title ?? chosen : null, models: MODELS.map(m => ({ id: m.id, title: m.title, about: m.about, bytes: sizeOf(m), memoryGb: m.memoryGb, from: `huggingface.co/${m.repo}`, installed: installed(m), chosen: folderOf(m) === chosen })), fetching: fetching() ?? null },
    ai: ai === "template" ? null : ai,
  };
}
export const finishSetup = () => void changePrefs(config().storagePath, p => { p.setupDone = true; });
export const setupDone = () => !!readPrefs(config().storagePath).setupDone;
