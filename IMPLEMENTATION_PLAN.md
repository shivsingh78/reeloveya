# Implementation plan

**Read this first when resuming.** Then `ARCHITECTURE.md`, `ACCEPTANCE_CRITERIA.md`, `PROGRESS.md`.

## Current phase

Phase 1 of the owner's "complete studio" brief (2026-12-31): stabilise the engine and improve footage understanding.
Earlier phase lists (`docs/BUILD_PLAN.md`, the eight-phase plan and the P0 list) are folded into this one.

Ask the owner before: paid calls, downloading models, pushing, deploying, or a change that alters stored projects.

## Baseline against the brief (2026-12-31)

| Area | State |
|---|---|
| Footage editing: upload, transcript, rough cut, approval, composed edit, export | Working. Full run proven only with a hand-corrected transcript |
| Video creation from a prompt | Missing from the editor. The older Studio makes simple scripted videos separately |
| Desktop editing workspace, multi-track manual timeline, undo/redo | Missing. There is a clip strip and a storyboard list |
| Central project model | Partial: one video track |
| Provider abstraction | Partial: text only (Ollama, OpenAI). No registry, vision, image or video generation |
| Editing agent and tools | New. Proven only with a stand-in model |
| Storyboard | Partial: model choice and asset needs written; no per-beat approve/reject, no asset upload per beat |
| Composition | 17 scene types in fixed layouts. No keyframes, charts, mixing, music |
| Quality critic | Written (`critic.ts`), not connected |
| Learning memory, bulk editing, production hardening | Missing |

## Measurements on this machine (WSL2, 8 cores, 10 GB, no GPU)

| What | Result |
|---|---|
| Speech `small` (hi), 52 s | 30% sound-level error, 158–203 s, 0.9 GB |
| Speech `large-v3-turbo` (hi), 52 s | 15% error, 313–401 s, 2.0 GB |
| Speech `large-v3-turbo` (language auto) | translated into English: unusable |
| `qwen3:4b-instruct`, 5-beat storyboard, idle machine | 43 s (1867 tokens in, 391 out, 9 tok/s) |
| Same model while memory was swapping | over 290 s, timed out |
| Unit tests | 74 pass |
| **IMG_7417 in the browser, real models, no corrections** | rough cut 3.3 min, edit 4.4 min, export 1.8 min; 9.5 min total, no page errors |

The speech error compares consonant skeletons with the benchmark's corrected lines, on one clip.

## Result of the first uncorrected run (2026-12-31)

Export: 1080×1920, 30 fps, H.264/AAC, 47.1 s, -15.2 LUFS, decodes cleanly. The abandoned first take was removed
automatically. 3 of 198 words were flagged as unsure, although there are more wrong words than that.

**The edit is clearly weaker than the hand-corrected rules run and the benchmark.** The 4B model skipped a beat, had
5 of 14 choices refused and titled scenes poorly. Three defects its choices exposed are now blocked in code (captions
moved mid-frame, photos replacing drawn screens, brand layout for other words, plus empty screens). Those fixes were
checked by re-rendering the stored edit, not by a new model run. Captions are in Devanagari and contain errors.

## Next

Phase 0 is done: `docs/PHASE0_REPORT.md`. The critic is connected. The proposed next step, awaiting approval, is
`docs/MCP_PLAN.md`.

1. Flat openings: the local model now plays safe and adds nothing for the first 20 s.
2. Per-beat approve, edit, reject and asset upload.
3. Canonical multi-track timeline (phase 2): changes stored projects, so agree the design first.

## Blockers

1. **Only one real raw video.** Two more for phase 1, five for phase 4.
2. **Model quality.** The 4B local model chose poor scenes (product photos on beats about a message). Good direction
   and any visual review need a stronger model: an authorised API key, or a larger local download and more memory.
3. **No GPU.** Local image and video generation are not practical here; the video creator needs a provider for them.

## Checkpoints and rollback

Branch `feat/video-editor`, local only. `git revert <commit>` undoes one step.
`95499c9` two-approval editor · `544584d` storyboard, pauses, language · `44e1762` agent, scenes, critic (unwired)
