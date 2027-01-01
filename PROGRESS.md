# Progress (2027-01-01)

## Desktop editor programme (branch `feat/hybrid-manual-editor`)
| Phase | State |
|---|---|
| Known defects | Done, each with a regression test (`tests/unit/captions.test.ts`) |
| Manual editor | Done (`tests/unit/manual-edit.test.ts`, `npm run test:editor:manual`) |
| AI provider interface, integrations page | Not started |
| SQLite WAL store, editing memory | Not started. Real data is moved only after a tested copy and approval |
| Bulk editing, wider quality checks | Not started |
| Electron app, Windows installer | Not started. Nothing has run natively on Windows |
| Real comparison of AI modes | Blocked until approved: needs keys or eligible clients, and 4 or more further real videos |

Measured 2027-01-01 on the WSL laptop (model and transcriber mocked, rendering real):
- 139 unit tests; browser suites 40, 39 and 42 checks; typecheck, lint and production build pass
- Canvas against rendered video: a title's edges agree within 1.0 pixel of a 540x960 frame
- 21 versions made by hand: 0 model requests
- `IMG_7417.MOV`, 31 clips: 220 sound windows, none lost, correlation 0.963 or more, offset 13 ms or less, original unchanged
- Generated background sound under that voice: at least 18.7 dB below it in all 450 speech windows
- Small copy for playing that 52 s 4K recording: 18 s, once; 22 MB

Open:
- [ ] Nobody has listened to or judged these results; the editor has not been used by hand on the real recording
- [ ] Roman spelling of uncorrected Hindi words is by rule and approximate; English words come out as they sound
- [ ] Play leaves out colour, fades, moving B-roll and exact sound levels; the rendered preview has them
- [ ] Only free pictures can be cropped and rotated; footage has fit, crop and zoom points. Panel graphics cannot be moved
- [ ] The small copies are not deleted by themselves

## Completed and tested (providers mocked)
- [x] Demo mode with no keys; provider status page; fail-closed config
- [x] Login, editor/approver roles, approval audit, rate limits, private media
- [x] Script versions; approval voided by any change
- [x] PostgreSQL + Drizzle migration, JSON import, pg-boss jobs, crash recovery
- [x] Renders at 10, 15, 30, 60 s, 1080x1920, plus 540p preview; ffprobe validation
- [x] AI, voice and stock controls browser-tested in live mode against fake providers
- [x] Ollama writer (local, free): unit tests and browser workflow with a **mocked** model
- [x] Budget and per-video cost limits; SSRF-safe stock downloads
- [x] npm audit (production): 0 vulnerabilities (postcss override)

## AI Video Editor
- [x] Upload, analysis, references, versioned plans, 540p preview (P0)
- [x] LangGraph workflow with checkpoints; bounded retry, cancel, restart recovery
- [x] False starts, repeats, fillers, target length, speed, colour, loudness, brand, face-aware crop
- [x] Feedback revisions with parent versions, compare, restore; approval of one exact version; HD export
- [x] Tested with real FFmpeg and HyperFrames on generated footage (mocked model and transcriber)
- [ ] Not done: B-roll, logo images, music, word-highlight captions, project and footage deletion
- [ ] No visual model. Hindi and Hinglish need a multilingual speech model that is not installed

## Real footage (2026-12-31): 52 s 4K Hinglish talking head, local `small` model
- [x] Fixed discarded words: `small` looped on 30 s windows, then sampled noise. Now 10 s chunks, loop retry, discard if still looping (189 words, was 0)
- [x] Fixed blurred padding: OpenCV 5 removed the face detector. Pin `opencv-python-headless<5`
- [x] Phrases split at measured pauses; target length works inside one continuous take; failed stages rerun on re-analysis
- [ ] Captions have many spelling errors. A larger model (`large-v3-turbo`, not downloaded) is untested
- [ ] With no target length, the local model may still drop footage mid-thought
- [ ] Word captions, callouts, punch-ins, B-roll and clip reuse: only punch-ins and captions seen on real footage

## Phase 0 editor quality (2026-12-31)
- [x] Found defects fixed with a regression test each; measured before and after in `docs/PHASE0_REPORT.md`
- [ ] Creative quality is not clearly better: no visual in the first 20 s, uploaded pictures unused

## Two-stage editing upgrade (2026-12-31)
- [x] Rough cut approval, then composed edit approval; transcript correction; storyboard cards; per-scene revision
- [x] Real `IMG_7417.MOV`: 14 scenes, 1080x1920 30 fps export, speech within 0.1 ms of the source, 13 of 14 scenes reused on a one-scene change
- [ ] That run used a **hand-corrected transcript** (from the benchmark's cut list). Raw `small` Hinglish is not publishable
- [ ] Scene choice is rules over the words. No visual model, no model-written storyboard
- [ ] Not done: music and sound effects, full-screen graphic cutaways, zoom into cards, automatic detection of a reworded retake
- [ ] Caption timing after correction is spread over each line (median 0.10 s, 90th percentile 0.27 s from hand timings)

## Studio brief, phase 1 (2026-12-31)
- [x] Restarted-take removal, unsure-word flags, streamed local model replies, spoken-language setting
- [x] Real browser run of IMG_7417 with no corrections; results and limits in `IMPLEMENTATION_PLAN.md`
- [ ] Creative quality with the 4B model is poor; two more real videos are needed

## Live verification (2026-12-30)
- [x] Apify: one Reel and its owner's profile imported; all four metrics present
- [x] Sarvam `bulbul:v3`: Hinglish voiceover, 15 s 1080x1920 render with audio
- [ ] OpenAI: key and models accepted, but the account has no credits, so analysis and scripts are **not verified**
- [ ] Pexels: no key
- [x] Ollama `qwen3:4b-instruct` with `OLLAMA_NUM_THREAD=4`: analysis (55 s) and a 30 s script (95 s) on the CPU-only WSL2 laptop. With the default 14 threads it ran at about 0.2 tokens per second and timed out

## Partial
- [ ] OpenAI and Pexels adapters: written from documentation, not yet run successfully against the live services
- [ ] Caption sync is per segment (measured audio), not word level
- [x] MCP prototype for the editor, with a live timeline (branch `feat/live-mcp-prototype`): `docs/LIVE_MCP_REPORT.md`
- [ ] MCP for scripts: tool schemas and service functions only
- [ ] Monitoring runs only while the app is running

## Blocked
- [ ] OpenAI credits and a Pexels key; spending limits in `.env.local` are still 0
- [ ] Meta Instagram API: no adapter

## Untested / risks
- Cached-input discounts are ignored, so the OpenAI ledger errs high; output cap is 8,000 tokens including reasoning
- Model prices are list prices checked 2026-12-30; the ledger is an estimate
- One app process assumed (rate limits and import tracking are in memory)
- Apify actors scrape public pages; Instagram's terms restrict this (management decision)
- 4 moderate audit findings remain in the dev-only `drizzle-kit`
- Real renders on a 16 GB target machine and with real Sarvam audio
