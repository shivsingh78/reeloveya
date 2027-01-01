/** Puts together everything the Windows app consists of:  node desktop/pack.mjs <downloads> <out>
 *  The pages are built from a copy of the source files that Git knows, so no .env, no data and no footage can get in.
 *  Needs: the checked downloads of fetch.mjs, and the locked packages (npm reads package-lock.json, with its checksums). */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { build } from "esbuild";
import sharp from "sharp";

const root = path.join(import.meta.dirname, ".."), [downloads, out] = process.argv.slice(2).map(p => path.resolve(p));
if (!downloads || !out) { console.error("node desktop/pack.mjs <downloads> <out>"); process.exit(1); }
if (existsSync(out) && readdirSync(out).some(n => !["app", "server", "bin", "electron", "LICENSES", "icon.ico", "src", "packages"].includes(n))) { console.error(`${out} holds other things`); process.exit(1); }
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"], ...o });
const at = (...p) => path.join(out, ...p), from = (...p) => path.join(downloads, ...p);
const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const t0 = Date.now(), say = s => console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s  ${s}`);
for (const d of ["app", "server", "bin", "electron", "LICENSES", "src"]) rmSync(at(d), { recursive: true, force: true });
for (const d of ["app", "server", "bin/python", "electron", "LICENSES/packages", "src", "packages"]) mkdirSync(at(d), { recursive: true });

// ---- pages
const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const wanted = /^(app|components|lib|drizzle|scripts)\/|^(package(-lock)?\.json|tsconfig\.json|next\.config\.mjs|postcss\.config\.mjs|middleware\.ts|instrumentation\.ts|next-env\.d\.ts)$/;
for (const f of tracked) if (wanted.test(f) && !/(^|\/)\.env/.test(f) && existsSync(path.join(root, f))) cpSync(path.join(root, f), at("src", f));
symlinkSync(path.join(root, "node_modules"), at("src", "node_modules"));
const clean = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" };
sh(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "build", "--no-lint"], { cwd: at("src"), env: clean });
say("pages built");

// ---- the server and its packages
const lock = readFileSync(path.join(root, "package-lock.json"));
if (!existsSync(at("packages/package-lock.json")) || !readFileSync(at("packages/package-lock.json")).equals(lock) || !existsSync(at("packages/node_modules"))) {
  for (const f of ["package.json", "package-lock.json"]) cpSync(path.join(root, f), at("packages", f));
  sh("npm", ["ci", "--omit=dev", "--ignore-scripts", "--os=win32", "--cpu=x64", "--bin-links=false", "--no-audit", "--no-fund"], { cwd: at("packages") });
}
// Left out: what only matters while developing, for other systems, or for building pages.
const drop = f => /\.(map|d\.ts|d\.mts|d\.cts|tsbuildinfo)$/.test(f) || /node_modules\/(@next\/swc-|lucide-react|@types|typescript|playwright-core)/.test(f) || /ffprobe-static\/bin\/(?!win32(\/x64|$))/.test(f);
cpSync(at("packages/node_modules"), at("server/node_modules"), { recursive: true, filter: f => !drop(f) });
cpSync(at("src/.next"), at("server/.next"), { recursive: true, filter: f => !/\.next\/(cache|types|trace|diagnostics)|\.nft\.json$|\.map$/.test(f) });
for (const f of ["next.config.mjs", "drizzle", "scripts/transcribe.py", "scripts/subject.py", "scripts/decode.py"]) cpSync(path.join(root, f), at("server", f), { recursive: true });
cpSync(path.join(root, "desktop/server.mjs"), at("server/server.mjs"));
writeFileSync(at("server/package.json"), JSON.stringify({ name: "reeloveya-server", version, private: true, type: "module" }));
writeFileSync(at("server/node_modules/ffmpeg-static/ffmpeg.exe"), gunzipSync(readFileSync(from("ffmpeg-win32-x64.gz"))));
await build({ entryPoints: [path.join(root, "scripts/mcp.ts")], outfile: at("server/mcp.mjs"), bundle: true, platform: "node", format: "esm", target: "node24", logLevel: "error", banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' } });
say("server put together");

// ---- other programs
cpSync(from("node.exe"), at("bin/node.exe"));
const unzip = (zip, to) => sh("unzip", ["-q", "-o", zip, "-d", to]);
unzip(from("chrome-headless-shell-win64.zip"), at("bin"));
sh("mv", [at("bin/chrome-headless-shell-win64"), at("bin/chrome")]);
unzip(from("electron-v45.8.3-win32-x64.zip"), at("electron"));
const site = at("bin/python/Lib/site-packages");
unzip(from("python-embed.zip"), at("bin/python"));
mkdirSync(site, { recursive: true });
for (const w of readdirSync(from("wheels"))) unzip(from("wheels", w), site);
// Python here reads only these places, whatever else is installed on the computer.
writeFileSync(at("bin/python/python313._pth"), "python313.zip\n.\nLib\\site-packages\n..\\..\\server\\scripts\n");
// Microsoft's runtime, which a new Windows may not have. From the redistributable folder of Visual Studio.
for (const f of ["msvcp140.dll", "msvcp140_1.dll"]) cpSync(from("vcredist", f), at("bin/python", f));

// ---- the window
for (const f of ["main.cjs", "preload.cjs"]) cpSync(path.join(root, "desktop", f), at("app", f));
writeFileSync(at("app/package.json"), JSON.stringify({ name: "reeloveya", productName: "Reeloveya", version, description: "Local video editor", author: "MadQuick Private Limited", main: "main.cjs", private: true }, null, 1));
const sizes = [16, 24, 32, 48, 64, 128, 256], images = await Promise.all(sizes.map(s => sharp(path.join(root, "desktop/icon.svg"), { density: 300 }).resize(s, s).png().toBuffer()));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(images[i].length, o + 8); head.writeUInt32LE(offset, o + 12); offset += images[i].length; });
writeFileSync(at("icon.ico"), Buffer.concat([head, ...images]));

// ---- licences
const seen = [];
const walk = dir => { for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith(".")) {
  const p = path.join(dir, d.name);
  if (d.name.startsWith("@")) { walk(p); continue; }
  if (!existsSync(path.join(p, "package.json"))) continue;
  const j = JSON.parse(readFileSync(path.join(p, "package.json"), "utf8")), text = readdirSync(p).find(f => /^(licen[cs]e|copying)/i.test(f) && statSync(path.join(p, f)).isFile());
  seen.push(`${j.name} ${j.version}: ${typeof j.license === "string" ? j.license : j.license?.type ?? "see its page"}`);
  if (text) cpSync(path.join(p, text), at("LICENSES/packages", `${String(j.name).replace("/", "__")}-${j.version}.txt`));
  if (existsSync(path.join(p, "node_modules"))) walk(path.join(p, "node_modules"));
} };
walk(at("server/node_modules"));
for (const d of readdirSync(site).filter(n => n.endsWith(".dist-info"))) {
  const meta = readFileSync(path.join(site, d, "METADATA"), "utf8"), get = k => meta.match(new RegExp(`^${k}: (.+)$`, "m"))?.[1];
  seen.push(`${get("Name")} ${get("Version")} (Python): ${get("License-Expression") ?? get("License") ?? "see its page"}`);
}
cpSync(from("ffmpeg-LICENSE.txt"), at("LICENSES/FFmpeg-GPL-3.0.txt")); cpSync(from("ffmpeg-README.txt"), at("LICENSES/FFmpeg-build-and-source.txt"));
cpSync(at("electron/LICENSE"), at("LICENSES/Electron.txt")); cpSync(at("electron/LICENSES.chromium.html"), at("LICENSES/Chromium.html"));
cpSync(at("bin/chrome/LICENSE.headless_shell"), at("LICENSES/Chrome-headless-shell.txt")); cpSync(at("bin/python/LICENSE.txt"), at("LICENSES/Python.txt")); cpSync(from("node-LICENSE.txt"), at("LICENSES/Node.txt"));
const src = JSON.parse(readFileSync(from("sources.json"), "utf8"));
writeFileSync(at("LICENSES/README.txt"), `Reeloveya ${version} comes with these programs. Each stays under its own licence.\n\n${src.map(s => `${s.name} ${s.version}\n  ${s.url}\n  SHA-256 ${s.sha256}`).join("\n")}\n\nFFmpeg is a separate program under the GNU General Public License 3. Its text is beside this file, and where its source code is, in\nFFmpeg-build-and-source.txt. The Python package av brings FFmpeg libraries with x264 and x265, which are under the\nGNU General Public License 2 or later: https://github.com/PyAV-Org/pyav-ffmpeg. Microsoft Visual C++ runtime files are redistributed under Microsoft's terms.\n\nPackages:\n${[...new Set(seen)].sort().join("\n")}\n`);

// ---- nothing private may be packed
const bad = [], mine = [homedir(), root];
const scan = dir => { for (const d of readdirSync(dir, { withFileTypes: true })) {
  const p = path.join(dir, d.name);
  if (d.isSymbolicLink()) { bad.push(`${p} is a link`); continue; }
  if (d.isDirectory()) { scan(p); continue; }
  if (/^\.env|^(auth-secret|mcp-token|db\.json|ai-settings\.json)$|\.(sqlite|mov|mp4)$/i.test(d.name)) bad.push(p);
  else if (/\.(js|cjs|mjs|json|html|txt|rsc|py|meta)$/.test(d.name) && statSync(p).size < 2e7) { const t = readFileSync(p, "utf8"); if (mine.some(m => t.includes(m))) bad.push(`${p} names a folder of the person who built it`); if (/sk-ant-api\d\d-[\w-]{20}|sk-proj-[\w-]{20}|apify_api_\w{20}/.test(t)) bad.push(`${p} may hold a key`); }
} };
// The built pages name modules by where they were on this computer. Any name does, as long as it is the same everywhere.
const rename = dir => { for (const d of readdirSync(dir, { withFileTypes: true })) {
  const p = path.join(dir, d.name);
  if (d.isDirectory()) rename(p);
  else if (/\.(js|json|html|rsc|meta|body)$/.test(d.name)) { const t = readFileSync(p, "utf8"), n = t.replaceAll(at("src"), "/reeloveya").replaceAll(root, "/reeloveya"); if (n !== t) writeFileSync(p, n); }
} };
rename(at("server/.next"));
for (const d of ["app", "server", "bin", "LICENSES"]) scan(at(d));
if (bad.length) { console.error(`Not packed:\n${bad.slice(0, 20).join("\n")}`); process.exit(1); }
rmSync(at("src"), { recursive: true });
say("everything checked");
