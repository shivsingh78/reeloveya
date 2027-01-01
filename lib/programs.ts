/** How the other programs are started, on Linux and on Windows. */
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";

export const WINDOWS = process.platform === "win32";
const nm = (...p: string[]) => path.join(process.cwd(), "node_modules", ...p);
export const bundled = {
  ffmpeg: () => nm("ffmpeg-static", WINDOWS ? "ffmpeg.exe" : "ffmpeg"),
  ffprobe: () => nm("ffprobe-static", "bin", process.platform, process.arch, WINDOWS ? "ffprobe.exe" : "ffprobe"),
};
/** HyperFrames by the same Node that runs the app: the scripts in `.bin` need a shell on Windows. */
export const hyperframes = (args: string[]): [string, string[]] => [process.execPath, [nm("hyperframes", "bin", "hyperframes.mjs"), ...args]];
/** The little of the environment that Python needs. Keys and tokens of the app are not passed on. */
export const pythonEnv = () => {
  const out: Record<string, string | undefined> = { HF_HUB_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" };
  for (const k of ["PATH", "HOME", "HF_HOME", "SYSTEMROOT", "USERPROFILE", "LOCALAPPDATA", "TEMP", "TMP"]) if (process.env[k]) out[k] = process.env[k];
  return out as unknown as NodeJS.ProcessEnv;
};

/** Ends a program and everything it started. Windows has no polite way to ask a program without a window. */
const taskkill = () => path.join(process.env.SYSTEMROOT || "C:\\Windows", "System32", "taskkill.exe");
export const killTree = (pid: number) => void spawn(taskkill(), ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
export const killTreeNow = (pid: number) => { try { execFileSync(taskkill(), ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5000 }); } catch {} };
