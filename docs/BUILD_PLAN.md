# Reeloveya build plan

Revision 2, 31 December 2026. Replaces the first plan after review by the owner.

**Goal of the first release:** an internal MadQuick tool that turns raw talking-head footage into a finished 9:16
reel, where an AI proposes the storyboard, checks its own preview and improves it, and a person approves at two
points. Public sign-up, payments and separate render machines come only after editing quality is proven.

## Flow

```mermaid
flowchart TD
  U[Upload raw footage] --> A[Analyse: transcript, pauses, faces]
  A --> R[Rough cut + preview]
  R --> H1{Person: approve rough cut?}
  H1 -- corrections --> R
  H1 -- approve --> S[Director: model storyboard + asset gaps]
  S --> V[Validate: allowed scenes only, no unspoken claims]
  V --> P[Render preview, changed scenes only]
  P --> Q[Quality Critic on the rendered preview]
  Q -- fixable, score can improve, under limit --> F[Targeted fix] --> P
  Q -- good, stalled or limit reached --> H2{Person: review storyboard}
  H2 -- edit, suggest, reject, upload --> C[Change only those scenes] --> P
  H2 -- approve this version --> X[Export 1080x1920] --> D[Check the file and download]
```

## Rules

- The model proposes; deterministic code validates, places timings and renders. No model-written markup or commands.
- No invented prices, discounts, figures or results.
- A person's approved scenes are never changed by the automatic loop.
- Only the exact version a person approved is exported.
- No paid call without authorised credentials and a spending limit. Local models are the default.
- A check that could not be run is reported as not run, never as passed.

## Phases and acceptance

### 0. Checkpoint (done: `95499c9`, local branch `feat/video-editor`, not pushed)
- [x] No secrets or real footage in Git

### 1. Transcription and cutting
- Benchmark multilingual speech models on real footage against a reference transcript; pick by measured error, time and memory.
- Shorten hesitations by context; keep pauses that carry meaning; never cut inside a word.
- Offer 9:16 only for new projects.

Accept when: the chosen model's error rate, time and peak memory are recorded; no transcript text is hardcoded;
tests show a sentence-end pause and a pause before a figure surviving while a mid-phrase hesitation is shortened.

### 2. Model-directed storyboard and asset gaps
- The chosen model picks scene type, on-screen words, highlight and timing per beat from the allowed list.
- Every beat states its asset need: **available, missing, generatable or optional**, with a fallback.
- Video-specific word lists are removed. A neutral fallback runs when the model fails, and the page says so.
- Providers stay behind `LlmProvider`: local Ollama now; OpenAI and Claude only with authorised keys and limits.

Accept when: invalid or unspoken-claim output is rejected in tests; a real local-model run on real footage completes;
five videos on different topics get suitable scenes with no code change between them.

### 3. Storyboard page
- Per beat: Approve, Edit, Suggest changes, Reject, upload an asset, keep notes. Version history, compare, restore.

Accept when: each control works in a browser test; notes and approvals survive a reload and a new version of
unchanged beats; an upload changes only its beat.

### 4. Quality Critic and improvement loop
- Checks the rendered file: captions (presence, safe area, over the face), pacing, framing, audio/picture length and
  loudness, black or frozen picture, missing assets, scene relevance to its words.
- Loop: preview, critique, targeted fix, partial render, re-check. At most 2 rounds; stops when the score does not
  improve or a spending limit is reached; keeps the better version.
- Then the person's feedback loop, as many rounds as wanted.

Accept when: planted defects are found in tests; the loop stops at its limit; approved beats are untouched.
Checks that need a vision model are listed as not run until one is authorised.

### 5. Acceptance run
- Five authorised videos on different topics, including IMG_7417, upload to export **in the browser** with real
  local models.

Accept when: all five export, each at 1080x1920 H.264/AAC, watched and heard by a person, with problems recorded.
**Needs from the owner:** four more raw videos.

### Deferred
Brand kit page, music and sound effects, public registration, per-user keys, payments, per-user limits, cloud storage,
render machines, square and landscape output. Before any public deployment: review provider terms and the licences of
HyperFrames, the speech models, fonts and FFmpeg build.
