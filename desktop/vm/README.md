# Test computer
A Windows 11 inside a container: its own disk, no internet, no view of this computer. It installs the unsigned build, tests the installed app and removes it. Nothing changes in the protections of the host.

Needs: a processor with virtualization (`docker run --rm --device /dev/kvm reeloveya-vm check` prints a line), 6 GB of free memory, 30 GB of disk, and a Windows 11 image. Microsoft offers a 90-day evaluation at https://www.microsoft.com/evalcenter/evaluate-windows-11-enterprise. Its terms are accepted by the person who downloads it, and again by the unattended installation.

```bash
docker build -t reeloveya-vm desktop/vm
desktop/vm/run.sh <windows.iso> <folder with Reeloveya-Setup-*.exe> <empty folder for the disk and the results>
```
Results: `install.txt`, `acceptance.txt`, `window.png` and pictures of the pages. The screen can be watched with a VNC viewer at 127.0.0.1:5901. Delete the folder to throw the computer away.
