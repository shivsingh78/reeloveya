/** Runs electron-builder. One step differs: it normally starts the half-made installer once, only to get the uninstaller out
 *  of it, and Windows may refuse to start a program without a signature. The tool can also read it out of the file, which
 *  it does on a Mac; the same is done here. */
const { WineVmManager } = require("app-builder-lib/out/vm/WineVm");
const { UninstallerReader } = require("app-builder-lib/out/targets/nsis/nsisUtil");
const fs = require("node:fs"), path = require("node:path");
WineVmManager.prototype.exec = async installer => { await UninstallerReader.exec(installer, path.join(path.dirname(installer), `${path.basename(installer, "exe")}__uninstaller.exe`)); return ""; };

const count = dir => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, d) => n + (d.isDirectory() ? count(path.join(dir, d.name)) : 1), 0);
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "builder.json"), "utf8"));
/** The tool leaves files out without a word, for example every node_modules. */
config.afterPack = ({ appOutDir }) => {
  for (const part of ["server", "bin", "LICENSES"]) {
    const [want, got] = [count(path.join(__dirname, "../stage", part)), count(path.join(appOutDir, "resources", part))];
    if (want !== got) throw new Error(`${part}: ${got} of ${want} files were packed`);
    console.log(`  ${part}: all ${got} files packed`);
  }
};
const { build, Platform, Arch } = require("electron-builder");
build({ targets: Platform.WINDOWS.createTarget("nsis", Arch.x64), config, projectDir: __dirname, publish: "never" }).then(files => console.log(files.join("\n")), e => { console.error(e); process.exit(1); });
