/** API keys, kept by the operating system's own protection and by nothing else. There is no plain-text fallback: where no
 *  such protection is found, a key can only come from the server's environment. Keys go in and out through pipes, never
 *  through command lines, which other programs can read. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppError } from "../store.ts";
import type { Cloud } from "./prefs.ts";

export interface Vault { id: string; label: string; available(): Promise<boolean>; save(name: string, secret: string, dir: string): Promise<void>; read(name: string, dir: string): Promise<string>; drop(name: string, dir: string): Promise<void> }

function pipe(file: string, args: string[], input: string, timeout = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const out: Buffer[] = [], timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.on("data", b => out.push(b));
    child.stdin.on("error", () => {});
    child.on("error", () => { clearTimeout(timer); reject(new Error("not available")); });
    // The output can hold a key, so it is never part of an error.
    child.on("close", code => { clearTimeout(timer); if (code === 0) resolve(Buffer.concat(out).toString("utf8").trim()); else reject(new Error(`ended with ${code}`)); });
    child.stdin.end(input);
  });
}

/** Windows Data Protection: only the same Windows account on the same computer can undo it. Also reached from WSL. */
const powershell = (verb: "Protect" | "Unprotect", name: string, base64: string) => {
  const script = `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';Add-Type -AssemblyName System.Security;$d=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());$e=[Text.Encoding]::UTF8.GetBytes('reeloveya:${name}');[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($d,$e,'CurrentUser')))`;
  return pipe("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], base64);
};
const sealed = (dir: string, name: string) => path.join(dir, "keys", `${name}.dpapi`);
const windows: Vault = {
  id: "windows", label: "Windows Data Protection, for your Windows account on this computer",
  async available() { try { return await powershell("Protect", "probe", "eA==") !== ""; } catch { return false; } },
  async save(name, secret, dir) {
    const text = await powershell("Protect", name, Buffer.from(secret).toString("base64")), file = sealed(dir, name);
    if (!/^[A-Za-z0-9+/=]{40,}$/.test(text)) throw new Error("no result");
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  },
  async read(name, dir) { return Buffer.from(await powershell("Unprotect", name, readFileSync(sealed(dir, name), "utf8")), "base64").toString("utf8"); },
  async drop(name, dir) { rmSync(sealed(dir, name), { force: true }); },
};
/** The desktop keyring of Linux, when secret-tool and a keyring are there. */
const attributes = (name: string, dir: string) => ["application", "reeloveya", "provider", name, "folder", path.resolve(dir)];
const keyring: Vault = {
  id: "keyring", label: "the keyring of this desktop",
  async available() { if (process.platform !== "linux" || !process.env.DBUS_SESSION_BUS_ADDRESS) return false; try { await pipe("secret-tool", ["search", "application", "reeloveya-probe"], "", 5000); return true; } catch (e: any) { return e?.message === "ended with 1"; } },
  async save(name, secret, dir) { await pipe("secret-tool", ["store", "--label", `Reeloveya ${name}`, ...attributes(name, dir)], secret); },
  async read(name, dir) { return pipe("secret-tool", ["lookup", ...attributes(name, dir)], ""); },
  async drop(name, dir) { await pipe("secret-tool", ["clear", ...attributes(name, dir)], "").catch(() => {}); },
};

const g = globalThis as unknown as { rvVaults?: Vault[]; rvVault?: Promise<Vault | undefined>; rvKeys?: Map<string, string> };
const all = () => g.rvVaults ?? [windows, keyring];
/** For tests, and for the desktop app, which brings its own. */
export function setVaults(vaults: Vault[] | undefined) { g.rvVaults = vaults; g.rvVault = undefined; g.rvKeys = undefined; }
export function vault(): Promise<Vault | undefined> {
  return g.rvVault ??= (async () => { for (const v of all()) if (await v.available()) return v; return undefined; })();
}
const opened = () => (g.rvKeys ??= new Map());
const slot = (dir: string, name: Cloud) => `${path.resolve(dir)}|${name}`;

export async function saveKey(dir: string, name: Cloud, secret: string): Promise<string> {
  const v = await vault();
  if (!v) throw new AppError("This computer offers no protected place for keys that the app can use, and a key is never saved unprotected. Put it in the server's environment instead.", 501);
  try {
    await v.save(name, secret, dir);
    // Proven before anybody relies on it.
    if (await v.read(name, dir) !== secret) throw new Error("mismatch");
  } catch { await v.drop(name, dir).catch(() => {}); opened().delete(slot(dir, name)); throw new AppError("The key could not be stored safely, so it was not kept. Try again.", 500); }
  opened().set(slot(dir, name), secret);
  return v.id;
}
export async function readKey(dir: string, name: Cloud, by: string): Promise<string> {
  const known = opened().get(slot(dir, name));
  if (known) return known;
  const v = all().find(x => x.id === by);
  try {
    const key = await v!.read(name, dir);
    if (!key) throw new Error();
    opened().set(slot(dir, name), key);
    return key;
  } catch { throw new AppError(`The saved ${name === "openai" ? "OpenAI" : "Anthropic"} key cannot be opened with this computer account. Enter it again on the AI Integrations page.`, 503); }
}
export async function dropKey(dir: string, name: Cloud, by: string) {
  opened().delete(slot(dir, name));
  await all().find(x => x.id === by)?.drop(name, dir);
  if (by === "windows" && existsSync(sealed(dir, name))) throw new AppError("The saved key could not be deleted", 500);
}
