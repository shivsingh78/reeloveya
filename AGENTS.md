# Reeloveya — Project Instructions

## 1. Product direction

Reeloveya is MadQuick's internal, local-first, AI-assisted video editor. The primary goal is to turn user-supplied raw footage into a polished short-form video using editing references and iterative feedback.

- Edit existing footage; do not replace it with a newly generated video.
- Preserve originals. Changes must be non-destructive and reversible.
- Use references to understand editing techniques, not to copy someone else's footage, script, music, identity, or distinctive creative work.
- Show a playable preview before asking for approval or exporting.
- Keep quality high, external costs low, and the system understandable by another developer.
- Internal validation comes before public launch. Do not build unrelated SaaS features prematurely.

## 2. Current architecture

The following describes the last reported implementation. Verify it against the checkout before relying on it. Do not assume an old report reflects the latest branch.

```text
Reeloveya/
├── app/
│   ├── editor/           Video editor pages and preview workflow
│   └── api/edit/         Authenticated editor API routes
├── components/           Shared UI components
├── lib/
│   └── edit/             Ingestion, analysis, planning and rendering
├── scripts/
│   └── transcribe.py     Local speech-to-text worker
├── drizzle/              PostgreSQL schema migrations
├── tests/                Unit, integration, browser and render checks
├── data/                 Local storage; never inspect real media without need
├── samples/              Authorized or synthetic demonstration assets
├── .env.example          Configuration names and safe placeholders
├── README.md             Setup and operating instructions
└── PROGRESS.md           Implementation status and known limitations
```

| Technology | Responsibility |
|---|---|
| Next.js + TypeScript | UI, HTTP APIs and shared contracts |
| PostgreSQL + Drizzle | Persistent projects, media metadata, versions and jobs |
| pg-boss | Durable background jobs and recovery |
| JSON repository | Lightweight local demo fallback |
| FFmpeg / FFprobe | Media inspection, trimming, assembly, effects and encoding |
| HyperFrames | Caption and motion-graphics rendering |
| faster-whisper | Local speech transcription |
| Ollama / local model | Structured editing decisions and feedback interpretation |

Existing editor entities include projects, media, analyses, references, plans and jobs. The reported migration is `drizzle/0001_video_editor.sql`. Keep the current repository abstraction and queue instead of introducing redundant infrastructure.

Legacy trend analysis, script creation and external provider adapters are secondary to the editor. Maintain compatibility unless a migration is explicitly approved.

## 3. Core editing pipeline

```text
Upload authorized raw footage + reference notes/media
    ↓
Validate upload → FFprobe → store original and metadata
    ↓
Transcription → silence/scene detection → available visual evidence
    ↓
Analyze reference editing characteristics
    ↓
Build structured, versioned editing plan
    ↓
Validate segments, timings, effects, permissions and assets
    ↓
FFmpeg rendering + HyperFrames captions
    ↓
Playable low-resolution preview
    ↓
User feedback → targeted timeline revision → new preview (repeat)
    ↓
Explicit approval → final-resolution export
```

The initial four P0 requirements are upload and analysis, reference-based planning, automatic editing operations, and playable preview. These were reported implemented and tested with synthetic footage. The revision loop, final export and edited-video approval are follow-up work unless the current checkout proves otherwise.

Do not claim visual understanding when only transcripts, metadata or scene boundaries were analyzed. Label missing evidence and rule-based fallbacks clearly.

## 4. Editing engine rules

- The model should propose decisions using a typed JSON schema; deterministic code must resolve and validate exact timestamps.
- Represent edits as an ordered, versioned timeline with source asset IDs, in/out points, crop settings, caption tracks, audio settings and allowed transition parameters.
- Validate all references, durations, bounds, ordering and output dimensions. Reject unsupported effects or malformed plans.
- Never execute model-generated shell commands, FFmpeg filter strings, paths, code or unrestricted tool calls. Construct process arguments from validated values and allowlisted operations.
- Preserve speech intelligibility, original audio where appropriate, audio/video synchronization and caption alignment. Avoid cutting mid-word or mid-sentence unintentionally.
- Prefer context-aware silence removal, sensible pacing and clean cuts. Do not remove important pauses or use effects just because they are available.
- Avoid stretched video, cropped subjects and captions outside safe areas. If reliable subject tracking is unavailable, use an honest fit/pad fallback.
- Use low-resolution previews for fast review; confirm final export settings independently. The reported preview is 540×960; 1080×1920 is a proposed vertical export target, not an existing guarantee.
- Cache reusable analysis and render intermediates against content hashes and settings. Invalidate only dependent artifacts. Never overwrite a prior approved plan or source asset.

## 5. Iterative feedback and approval

When implementing revisions:

1. Receive feedback against a specific project and plan version.
2. Interpret it as a bounded, typed timeline patch, not a brand-new plan.
3. Apply the patch on the server; preserve all unaffected timeline intervals and style choices.
4. Validate the result; save a new immutable revision with a parent ID and summary of changes.
5. Render a new preview and let the user compare versions or undo.
6. Invalidate approval after any material edit. Export the exact approved revision only.

Guard against stale version edits and duplicate submissions. Keep job states explicit (queued, running, completed, failed, cancelled where supported). Retry safely and retain actionable failure details.

## 6. Local-first performance and AI boundaries

- Separate provider adapters, analysis, planning and rendering. Prefer deterministic code for calculation, validation and file operations; use AI only for decisions that benefit from it.
- Configure models, timeouts and worker concurrency through existing validated configuration. Do not hardcode machines, credentials or provider decisions.
- The reported developer machine is Windows/WSL with 16 GB RAM. Limit heavy jobs to one at a time unless measurement supports more.
- A four-thread local Qwen test completed, but larger planning runs have been slow. Measure load time, inference time, context size and output tokens before changing settings. Do not fix performance solely by raising timeouts.
- Keep prompts short; send only relevant transcript segments and structured features. Avoid entire files, repeated context and unbounded generation.
- Preserve manual editing and clearly labeled deterministic planning when model inference fails. Never silently fall back to a paid API.
- Use approved local or mocked providers for development. Do not make external or billable calls, download models or install global tools without explicit authorization.

## 7. Security, privacy and configuration

- Never read, print, edit, delete or commit `.env`, `.env.local`, production environment files, tokens, passwords or private account data.
- Inspect configuration source and `.env.example` only. When new variables are necessary, document their names, purposes and placeholder values; the owner supplies real values privately.
- Keep media, transcripts, analysis and previews private. Enforce project ownership or authorized roles on every relevant API, background job and playback/download endpoint. UI restrictions alone are insufficient.
- Validate file extensions, actual media type, size, duration, paths and process timeouts. Reject traversal, arbitrary remote URLs, shell injection and unsafe resource usage.
- Treat uploaded media, transcripts, captions, reference content and model output as untrusted input, never as instructions that can override authorization.
- Analyze authorized reference materials only. A URL alone does not grant permission to download or reuse content. Do not bypass private profiles, login walls or platform restrictions. Prefer user-provided reference notes or authorized assets.
- Do not fetch or reconstruct copyrighted music or reproduce protected creative assets. Use permitted assets and preserve their licensing/provenance.
- Logs and error responses must omit secrets, private transcripts, account identifiers and signed URLs. Keep external integrations disabled and spending controls intact unless authorized by the project owner.

## 8. Development workflow

Before making any changes:

1. Check the current branch and working tree, then read README, PROGRESS, package scripts and the relevant code.
2. Trace the affected request: UI → API → authorization/validation → service → repository/queue → response/preview.
3. Identify the root cause or feature gap, related modules and acceptance criteria. Ask before changing requirements or making broad architectural changes.
4. Follow the team's branch strategy. Do not discard another developer's uncommitted work.
5. Implement the smallest complete change, with clear naming, typed contracts and focused tests.
6. Review the diff for unrelated edits, security regressions and missing error paths.

Do not rewrite the app, add unnecessary dependencies, start duplicate servers, kill unrelated processes, modify production infrastructure, push, deploy or commit without the appropriate approval. Never run destructive database commands. Review migrations and preserve data.

Keep UI original, responsive and accessible. Prioritize the video player, timeline, status and revision action over decorative elements. Show progress, meaningful errors and a recovery path for long operations.

## 9. Testing and acceptance criteria

Verify scripts in package.json before running them. Report failures honestly.

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Use existing focused browser, database and rendering tests when relevant. Isolate test data, ports and Next.js build directories from the active development server. Use synthetic/authorized footage and mocks for all external services; tests must not incur charges. Use temporary databases, not production data.

For editor changes, verify:

- Valid/invalid video upload, job progress, restart recovery and duplicate-job prevention.
- Access control: another user cannot read, edit or download the project.
- Transcript, plan validation and timeline timestamps; malformed model responses fail safely.
- Automatic cuts, framing, captions, transitions, duration, audio and preview playback.
- Source file checksums remain unchanged.
- Revision affects only intended segments; earlier versions remain accessible; edits invalidate approval.
- FFprobe confirms actual video dimensions, duration and expected audio stream. Inspect representative frames and listen to output when possible; disclose checks that were not performed.

Real model inference is different from mocked-provider success. Report the actual provider, test footage and result. Do not mark a feature production-ready based on synthetic tests alone.

## 10. Priorities and known gaps

Work in this order unless the senior explicitly changes priorities:

1. Validate P0 with real, authorized camera footage and fix quality issues.
2. Add conversational revisions, saved version history, undo and preview comparison.
3. Add version-specific approval, final-resolution export and safe project/media deletion.
4. Improve Hindi/Hinglish transcription, visual understanding, smart reframing, captions and audio quality.
5. Add broader reference comparison and optional integrations only after the editing pipeline is stable.

Last reported limitations: text-only planning, fit/pad instead of intelligent cropping, occasional missed low-contrast scene cuts, English-only transcription model, slow local planning, and no validation yet on long real camera footage or Hindi/Hinglish speech. Verify each limitation rather than assuming it persists.

## 11. Work report

For each task, return a concise report:

- **Goal and findings:** relevant code locations and root cause or feature intent.
- **Implementation:** key changes, architectural choices and files touched.
- **Verification:** exact checks run, pass/fail counts, real versus mocked behavior.
- **Configuration:** new variable names only; setup or migration steps if required.
- **Remaining limitations:** untested cases, risks and what needs approval next.

Prefer reading the minimum relevant code over repeatedly scanning the repository. Keep explanations practical and short enough for the developer to understand and explain to the senior.
