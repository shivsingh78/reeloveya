#!/bin/bash
# Makes the Windows installer, from WSL, with the Node of Windows:  desktop/release.sh <stage> <folder on C: as /mnt/c/...>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); stage=$1; to=$2; win=$(wslpath -w "$to")
node=${WINDOWS_NODE:-"/mnt/c/Program Files/nodejs/node.exe"}
tar -C "$stage" -cf "$to/stage.tar" app server bin electron LICENSES icon.ico
rm -rf "$to/stage" "$to/release/win-unpacked"; mkdir -p "$to/stage" "$to/tools" "$to/release"
cd "$to"
/mnt/c/Windows/System32/tar.exe -xf stage.tar -C stage; rm stage.tar
# Ready-made byte code, so that an installed copy never has to write into its own folder.
stage/bin/python/python.exe -m compileall -q -j 4 --invalidation-mode unchecked-hash 'stage\bin\python\Lib\site-packages' 'stage\server\scripts' || true
cp "$here"/tools/{package.json,package-lock.json,builder.json,build.cjs} tools/
cd tools
[ -d node_modules/electron-builder ] || cmd.exe /c "npm ci --ignore-scripts --no-audit --no-fund"
export ELECTRON_BUILDER_CACHE="$win\\cache" CSC_IDENTITY_AUTO_DISCOVERY=false WSLENV=ELECTRON_BUILDER_CACHE:CSC_IDENTITY_AUTO_DISCOVERY
"$node" build.cjs
cd ../release; sha256sum Reeloveya-Setup-*.exe | tee SHA256SUMS.txt; ls -l Reeloveya-Setup-*.exe
