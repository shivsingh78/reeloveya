#!/bin/bash
# /in: the files for the guest (read only), /iso: windows.iso (read only), /disk: the virtual disk, /out: results.
set -euo pipefail
if [ "${1:-}" = check ]; then  # can this computer run a virtual one at all?
  timeout 20 qemu-system-x86_64 -accel kvm -cpu host -m 256 -display none -serial stdio -bios /usr/share/ovmf/OVMF.fd -net none 2>&1 | tr -cd '[:print:]\n' | grep -m1 -E "BdsDxe|Shell" ; exit
fi
if [ ! -f /disk/windows.qcow2 ]; then
  qemu-img create -q -f qcow2 /disk/windows.qcow2 40G
  # "Press any key to boot from CD", once.
  (for _ in $(seq 20); do sleep 1; echo "sendkey ret" | nc -N -U /disk/monitor > /dev/null 2>&1 || true; done) &
fi
[ -f /disk/vars.fd ] || cp /usr/share/OVMF/OVMF_VARS_4M.ms.fd /disk/vars.fd
genisoimage -quiet -J -r -V TESTFILES -allow-limited-size -o /disk/files.iso -graft-points autounattend.xml=/vm/autounattend.xml guest.ps1=/vm/guest.ps1 test=/in
mkdir -p /tmp/tpm && swtpm socket --tpm2 --tpmstate dir=/tmp/tpm --ctrl type=unixio,path=/tmp/tpm/s --daemon
python3 /vm/collect.py /out &
# restrict=on: the guest reaches neither the internet nor this computer, only the collector at 10.0.2.100.
exec qemu-system-x86_64 -name reeloveya-test -machine q35,smm=on,accel=kvm -cpu host -smp 4 -m "${MEMORY:-5G}" \
  -global driver=cfi.pflash01,property=secure,value=on \
  -drive if=pflash,format=raw,unit=0,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.ms.fd -drive if=pflash,format=raw,unit=1,file=/disk/vars.fd \
  -chardev socket,id=tpm,path=/tmp/tpm/s -tpmdev emulator,id=tpm0,chardev=tpm -device tpm-tis,tpmdev=tpm0 \
  -drive file=/disk/windows.qcow2,if=none,id=d,discard=unmap,cache=unsafe -device ich9-ahci,id=a -device ide-hd,bus=a.0,drive=d,bootindex=2 \
  -drive file=/iso/windows.iso,media=cdrom,if=none,id=w,readonly=on -device ide-cd,bus=a.1,drive=w,bootindex=1 \
  -drive file=/disk/files.iso,media=cdrom,if=none,id=f,readonly=on -device ide-cd,bus=a.2,drive=f \
  -netdev "user,id=n,restrict=on,guestfwd=tcp:10.0.2.100:80-cmd:nc 127.0.0.1 8099" -device e1000e,netdev=n \
  -device qemu-xhci -device usb-tablet -vga std -display none -vnc 0.0.0.0:0 -monitor unix:/disk/monitor,server,nowait
