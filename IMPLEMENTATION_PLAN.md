# Implementation plan

Read this first when resuming. It records where work stands, what was decided and what blocks progress.
Detail of the original eight phases is in `docs/BUILD_PLAN.md`; the order below replaces it.

## Priorities (owner, 2026-12-31)

| Priority | Work | Status |
|---|---|---|
| P0.1 | Tool-calling editing agent | not started |
| P0.2 | More video composition operations | not started |
| P0.3 | Hinglish transcription | partly: benchmark done, language setting added |
| P0.4 | Contextual storyboard and asset detection | partly: code written, never run with a real model |
| P0.5 | Inspect and revise rendered previews (quality critic) | not started |
| P1 | Persistent learning and preference retrieval | not started |
| P1 | Bulk editing | not started |
| P2 | Fine-tuning, production scaling | not started |

**Gate:** finish P0, show evidence, and wait for the owner's approval before starting P1.

## Acceptance for P0

- IMG_7417 and two more authorised raw videos go from upload to export **in the browser**.
- No transcript or scene rule written for a particular video.
- Exports are 1080×1920, H.264/AAC, with picture and sound in step; rendered frames are inspected.
- The agent changes a video only through validated tools, and each change is a new version.
- Every scene states its assets as available, missing, generatable or optional.
- A planted rendering defect is found and fixed; approved scenes are untouched.
- Remaining manual corrections are reported.

## Decisions

- Keep the existing stack: Next.js, LangGraph, pg-boss, FFmpeg, HyperFrames, faster-whisper. No new frameworks.
- The model never writes markup, commands or timings. It names operations; code validates and applies them.
- Local models by default. A paid provider edits only with `EDIT_ALLOW_PAID_AI=true`.
- Speech: `large-v3-turbo` with the language fixed. On `IMG_7417` it scored 15% sound-level error against 30% for
  `small`, took 313 s for 52 s of audio and peaked near 2 GB. On automatic language it translated the clip.
- 9:16 only.

## Measurements

| What | Result |
|---|---|
| Speech `small` (hi) | 30% error, 158–203 s, 0.9 GB |
| Speech `large-v3-turbo` (hi) | 15% error, 313 s, 2.0 GB |
| Speech `large-v3-turbo` (auto) | translated into English: unusable |

The error compares consonant skeletons against the benchmark's hand-corrected lines, so it measures what was heard,
not spelling. It is one clip. Word timestamp accuracy has no hand-timed reference yet.

## Blockers

- Only one real raw video is available. Two more are needed for P0 acceptance.
- No model here can see video frames. Visual checks are rule-based until one is authorised.
- 10 GB of memory: a render, the speech model and the dev server together cause heavy swapping.

## Checkpoints and rollback

Local branch `feat/video-editor`, not pushed. `git log --oneline` lists checkpoints; `git revert <commit>` undoes one.
`95499c9` is the two-approval editor before this work.
