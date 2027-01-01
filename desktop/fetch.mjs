/** Downloads the programs that are packed with the app, each from its publisher and each checked:
 *    node desktop/fetch.mjs <folder>
 *  Raising a version means taking the new checksum from the publisher's own list, not from the downloaded file. */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const list = [
  { name: "node.exe", version: "24.24.0", url: "https://nodejs.org/dist/v24.24.0/win-x64/node.exe", sha256: "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e", from: "SHASUMS256.txt on nodejs.org" },
  { name: "electron-v45.8.3-win32-x64.zip", version: "45.8.3", url: "https://github.com/electron/electron/releases/download/v45.8.3/electron-v45.8.3-win32-x64.zip", sha256: "ecd177071a451c969516cc945187ea1c9dcd5c95804c852081e8d36a994c7600", from: "SHASUMS256.txt of the Electron release" },
  { name: "ffmpeg-win32-x64.gz", version: "b6.1.1", url: "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz", sha256: "8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77", from: "GitHub's digest of the release file" },
  { name: "ffmpeg-LICENSE.txt", version: "b6.1.1", url: "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/win32-x64.LICENSE", sha256: "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903", from: "GitHub's digest of the release file" },
  { name: "ffmpeg-README.txt", version: "b6.1.1", url: "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/win32-x64.README", sha256: "a636a7183c58006351acbaf35303c0ed85c6e1320fd4e80de453ba6157de6311", from: "GitHub's digest of the release file" },
  // Google publishes no SHA-256 for these; its storage states the MD5.
  { name: "chrome-headless-shell-win64.zip", version: "158.0.8127.107", url: "https://storage.googleapis.com/chrome-for-testing-public/158.0.8127.107/win64/chrome-headless-shell-win64.zip", md5: "MSfO2bXw+HQOxSciGdR7FQ==", from: "x-goog-hash of Google's storage" },
  { name: "python-embed.zip", version: "3.13.17", url: "https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip", sha256: "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38", from: "SPDX file on python.org" },
];
const to = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) { console.error("Say where to put the files"); process.exit(1); }
mkdirSync(to, { recursive: true });
const sums = async file => { const a = createHash("sha256"), b = createHash("md5"); for await (const c of createReadStream(file)) { a.update(c); b.update(c); } return { sha256: a.digest("hex"), md5: b.digest("base64") }; };
const right = (d, s) => d.sha256 ? d.sha256 === s.sha256 : d.md5 === s.md5;
const done = await Promise.all(list.map(async d => {
  const file = path.join(to, d.name);
  if (!existsSync(file) || !right(d, await sums(file))) {
    const r = await fetch(d.url);
    if (!r.ok) throw new Error(`${d.name}: HTTP ${r.status}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(`${file}.part`));
    const s = await sums(`${file}.part`);
    if (!right(d, s)) throw new Error(`${d.name} does not have the published checksum`);
    renameSync(`${file}.part`, file);
  }
  const s = await sums(file);
  console.log(`${d.name} ${d.version}: checked against ${d.from}`);
  return { ...d, sha256: s.sha256 };
}));
writeFileSync(path.join(to, "sources.json"), JSON.stringify(done, null, 1));
