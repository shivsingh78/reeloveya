# Reeloveya for Windows

## Installing
1. You need 64-bit Windows 11 (Windows 10 is untested), 8 GB of memory (16 is better) and about 2 GB of free disk space, plus room for your videos and a speech model.
2. Check the file: in PowerShell, `Get-FileHash .\Reeloveya-Setup-0.1.0.exe`. The result must be the SHA-256 given with the file.
3. Start `Reeloveya-Setup-0.1.0.exe`. It installs for your Windows account only and needs no administrator.
4. This version has **no code signature**. Windows SmartScreen may say "Windows protected your PC"; *More info*, *Run anyway* goes on. Where **Smart App Control** is on, Windows refuses the program and offers no exception. See below.
5. At the first start, Setup looks at the computer and offers a speech model (486 MB or 1.6 GB, from Hugging Face). Without one there are no captions and no cutting by words; everything else works.
6. AI help is optional, under Settings, AI Integrations. Until you choose one, rules plan the scenes and nothing is sent.

Nothing else has to be installed: no WSL, Node.js, Python or FFmpeg.

## Smart App Control
It only lets programs run that Microsoft knows or that carry a recognised signature, and has no list of exceptions. The lasting answer is to sign Reeloveya with a certificate of MadQuick. Turning the protection off is a decision about the whole computer, for its owner alone. Microsoft says recent Windows updates can turn it on again without a new installation; older ones cannot.

## Where things are
| What | Where |
|---|---|
| The app | `%LOCALAPPDATA%\Programs\Reeloveya` |
| Your videos, projects and database | `C:\Users\<you>\Reeloveya`, or the folder chosen under Setup |
| Speech models, logs, window settings | `%LOCALAPPDATA%\Reeloveya` |

The installer does not let you choose the app's folder, on purpose: removing the app empties that folder, and it must never be one that holds your work.

## Removing
Windows Settings, Apps, Reeloveya, Uninstall. Your work folder, speech models and logs stay. Delete those two folders yourself if you no longer want them.

## Your existing projects
The app starts empty. It does not look for the projects of the development version, and they are not moved. That is a separate step which needs your decision.

## Connecting Claude, Codex or another AI app
Start Reeloveya, open Settings, AI Integrations, switch the connection on and create a token. The page shows the exact command. The bridge finds the running app by itself. Close AI apps that use it before you update or remove Reeloveya.

## If something does not work
Help, Open the log folder. Logs name programs and errors. They hold no keys, no transcripts and no sign-in.

## How it is built
| Part | What it does |
|---|---|
| `desktop/main.cjs` | The window: starts and ends the service, dialogs, notifications. No video work here |
| `desktop/preload.cjs` | Four fixed questions a page may ask the window. Isolated, sandboxed, no Node |
| `desktop/server.mjs` | The same server as on the web, on 127.0.0.1 only. Ends when the window program ends, also if that crashes |
| `lib/desktop/` | Setup checks, speech models, the account of the person at this computer |
| `desktop/fetch.mjs` | Downloads Electron, Node, FFmpeg, Python and the drawing browser. Versions and checksums are fixed there |
| `desktop/requirements.txt` | Python packages with their checksums |
| `desktop/pack.mjs`, `desktop/release.sh` | Put everything together; refuse to pack `.env` files, data, keys or personal paths |
| `desktop/test-windows.mjs` | Acceptance test of the packed app |

To make an installer, from WSL with Node and Visual Studio Build Tools on Windows:
```bash
mkdir -p /mnt/c/ReeloveyaBuild/downloads/{wheels,vcredist}
node desktop/fetch.mjs /mnt/c/ReeloveyaBuild/downloads
# Python packages, each checked against requirements.txt
python3 -m pip download --require-hashes --only-binary :all: --no-deps --platform win_amd64 --python-version 3.13 \
  --implementation cp --abi cp313 --abi abi3 --abi none -r desktop/requirements.txt -d /mnt/c/ReeloveyaBuild/downloads/wheels
# msvcp140.dll and msvcp140_1.dll from VC/Redist/MSVC/<version>/x64/Microsoft.VC*.CRT of Visual Studio go into downloads/vcredist,
# and Node's licence, from its source repository, into downloads/node-LICENSE.txt
node desktop/pack.mjs /mnt/c/ReeloveyaBuild/downloads <empty folder in WSL>
desktop/release.sh <that folder> /mnt/c/ReeloveyaBuild
```

## Security
- The service listens on 127.0.0.1 only and needs a session. Only the window program gets one, by a secret made at each start.
- Settings and keys of other programs on the computer are not passed to the service.
- API keys are encrypted by Windows (Data Protection) for your account and are never given back to a page.
- Electron is set not to run as Node and not to accept debugging options or changed program files.
