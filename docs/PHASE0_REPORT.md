# Phase 0 report: IMG_7417 before and after

31 December 2026. Branch `feat/phase-0-editor-quality`, local only. Same recording, pictures, brief and local model
(`qwen3:4b-instruct`, `large-v3-turbo`), no manual corrections, no paid calls. The original file's hash is unchanged.

**Result:** the faults that were found are fixed, and the video is technically cleaner. It is **not clearly better as a
piece of editing**: the opening 19.8 s now has no hook, graphic or picture.

## Measured

| | Before | After |
|---|---|---|
| Total time | 9.5 min | 10.9 min |
| Analyse / plan / rough preview | 99 / 34 / 22 s | 98 / **151** / 29 s |
| Compose / edit preview / export | 219 / 41 / 102 s | 230 / 49 / 93 s |
| Speech error (sound level, against our own reference) | 15.5% | 13.8% |
| Brand name heard correctly | 0 | 2 |
| Titles in Roman script and about what is said | 2 of 9 | 7 of 7 |
| On-screen items in the wrong script | 8 | 0 |
| Scenes the model chose that were accepted | 9 of 14 | 13 of 14 |
| Scenes with only the speaker | 5 of 14 | **7 of 14** |
| Time with something added on screen | 63% | **50%** |
| First added visual | 0 s | **19.8 s** |
| Pictures repeated / used | 2 / 4 | 0 / **0** |
| Loudness (target -14) | -15.2 LUFS | -14.1 LUFS |
| Failed model calls, rule-made scenes | not recorded / 5 | 0 / 1, shown to the user |
| Scenes asked again | none | 3 |
| Lowest free memory | not recorded | 1.1 GB |

The dev server was open during the run, so times are slightly pessimistic. The plan step's 150 s was one model call whose
only use was style choices; why it was slower than before was not established.

"Accepted" is flattering: a scene with only the speaker always passes, and 6 of the 13 accepted scenes are that. Stricter
rules on titles and pictures made the small model play safe.

## Judgement (mine, from still frames; not measured)

- Better: captions no longer collide with labels, titles are readable and relevant, nothing looks broken.
- Worse: a flat first half, and none of the three jewellery photos is used.
- Still weak: some captions are wrong words, and "Direct Purchase" with a button reading "directly" is clumsy.

## Limits

One recording, and the fixes were developed while looking at it. The model varies between runs; this is one run.

## Files

`data/baselines/phase0-after/`: `export.mp4`, `storyboard.md`, `measured.json`, `plans.json`, `transcript.json`.
The earlier files are untouched in `data/baselines/phase0-before/`.
