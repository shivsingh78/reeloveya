# Signing Reeloveya for release

Looked up on 2027-01-01. Prices and rules change; check the linked pages before buying.

## Why
Without a signature Windows warns at the first start, and where **Smart App Control** is on it refuses the app with no exception. This was seen on the development laptop: Reeloveya.exe and a half-built installer were refused. Smart App Control accepts a valid certificate [from a trusted provider](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/code-signing-for-smart-app-control). A certificate made by ourselves counts as none.

A signature does not remove the SmartScreen warning at once. Microsoft: the reputation builds with downloads, and a later version signed by the same certificate can build on it. [An EV certificate no longer helps with that](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation), so the ordinary kind is enough.

## Which certificate
| Way | For MadQuick |
|---|---|
| Microsoft Artifact Signing, public trust | **Not available to organisations in India** at present ([countries](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)). Its "private trust" kind is of no use here |
| Organisation (OV) code signing certificate from a public certificate authority, for example DigiCert, GlobalSign, Sectigo, SSL.com | **Recommended** |
| Microsoft Store | No warning at all, signed by Microsoft. A separate project: the app would have to follow the Store's packaging and rules |

## What MadQuick has to provide
1. The legal name exactly as registered, registration number, address, and a phone number the authority can verify in a public register. The authority says which papers it accepts; expect an incorporation certificate and a call back.
2. One named person who orders it, and one who may sign releases.
3. A choice of where the key lives. It [must be in certified hardware](https://cabforum.org/working-groups/code-signing/requirements/): a USB token sent by the authority, or its cloud service. A cloud service is easier if releases are to be signed by a build server.
4. A renewal date in the calendar: since March 2026 a certificate is valid for 460 days at most.

The key, its PIN and passwords never go into Git, `.env` files or a chat.

## What has to be signed
Smart App Control looks at every program and library, not only at the installer:
- `Reeloveya.exe`, the uninstaller and `Reeloveya-Setup-<version>.exe`
- every `.exe`, `.dll`, `.pyd` and `.node` inside that carries no signature yet. Files signed by their maker (Microsoft, Python, Node, Google) keep that signature.

In version 0.1.0 that is 74 files without a signature (Electron, FFmpeg, the drawing browser, parts of the Python packages, esbuild, sharp) and 40 that carry their maker's. `desktop/tools/signatures.ps1` lists them.

Signing another maker's file says "MadQuick delivered this unchanged", so the checksum check in `desktop/fetch.mjs` has to stay before it.

## Settings
In `desktop/tools/builder.json`, under `win`, once the certificate is there:
```json
"signtoolOptions": {
  "certificateSubjectName": "<name in the certificate>",
  "signingHashAlgorithms": ["sha256"],
  "rfc3161TimeStampServer": "<time stamp address of the authority>"
},
"signExts": [".exe", ".dll", ".pyd", ".node"],
"forceCodeSigning": true
```
`forceCodeSigning` makes a build fail rather than come out unsigned. The time stamp keeps a release valid after the certificate ends. Not tried yet: there is no certificate to try it with.

## Before a release goes out
- [ ] `Get-AuthenticodeSignature` says `Valid` for the installer, the app, the uninstaller and every file listed above
- [ ] The installer starts on a Windows 11 with Smart App Control **on**
- [ ] The acceptance test passes on the installed, signed app
- [ ] The version number is new; a signed file is never changed afterwards
- [ ] The SHA-256 is published beside the file
- [ ] The licences of the packed programs are included (`LICENSES`), FFmpeg's GPL in particular. Have the company's counsel look at redistribution once
