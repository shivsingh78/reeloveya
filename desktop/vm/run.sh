#!/bin/bash
# desktop/vm/run.sh <windows.iso> <folder of the installer> <empty folder>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$here/../..; iso=$(realpath "$1"); setup=$(ls "$2"/Reeloveya-Setup-*.exe); out=$(realpath "$3")
free=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
[ "$free" -ge 6000 ] || { echo "Only $free MB of memory are free; 6000 are needed"; exit 1; }
mkdir -p "$out"/{in/accept/node_modules,disk,results}
cp "$setup" "$out/in/"; sha256sum "$setup" | cut -d' ' -f1 > "$out/in/sha256.txt"
cp "$root"/desktop/{main.cjs,preload.cjs,test-stub.cjs,test-windows.mjs} "$root/tests/mock-ollama.mjs" "$out/in/accept/"
cp -r "$root/node_modules/playwright-core" "$out/in/accept/node_modules/"
exec docker run --rm --name reeloveya-vm --device /dev/kvm -p 127.0.0.1:5901:5900 \
  -v "$iso:/iso/windows.iso:ro" -v "$out/in:/in:ro" -v "$out/disk:/disk" -v "$out/results:/out" reeloveya-vm
