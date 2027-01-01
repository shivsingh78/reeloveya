# Reeloveya

MadQuick internal studio: observation → analysis → script → human approval → faceless 9:16 video → download.
Status of every feature: [`PROGRESS.md`](PROGRESS.md). Every setting: [`.env.example`](.env.example).

## Stack
Next.js 15 and TypeScript 5, Tailwind 4, HyperFrames + FFmpeg (bundled binaries, local headless Chrome),
PostgreSQL + Drizzle + pg-boss (optional; a JSON file otherwise). Node 22.13+.

## Windows app
How to install, build and test it: [docs/WINDOWS.md](docs/WINDOWS.md).

## Run
    npm install
    npm run build
    npm start                                   # http://127.0.0.1:3100
    npm run user:add -- you@company approver    # prints a password once

With no keys the app runs in demo mode. Until the first account exists, demo mode is open and
anyone on the computer can approve. Live mode always requires sign-in.
The server listens on localhost only; put it behind HTTPS before letting other machines in.

## AI Video Editor (`/editor`)
Upload your own footage, say what the video is for, and get a preview. Ask for changes until it is right, then
approve it and export in HD. Originals are stored read-only and never rewritten.

    footage + context -> analysis -> plan -> validation -> preview -> quality check -> you
      changes -> typed edits to the same timeline -> new version -> preview -> you
      approve -> HD export of exactly that version -> output check -> download

LangGraph (`lib/edit/workflow.ts`) decides the next step and waits for you; pg-boss jobs do the media work.
Its checkpoints are in PostgreSQL (schema `langgraph`, created on first use) or, without a database, in
`STORAGE_PATH/edits/workflow.bin`. A failed step is tried twice, then pauses with Retry and Stop.

**Editing:** silence removal, false starts, repeated takes and fillers (needs a transcript), target length,
reordering, fit or face-aware crop, punch and slow zoom, speed, fades and crossfades, captions with a rise
animation, colour presets, loudness levelling and a brand name on screen.

**Two approvals.** The first preview is a rough cut: best takes, silences removed, cropped to the speaker, no
captions or graphics. There you correct the transcript (an emptied line cuts that part) and ask for cut changes.
Approving it composes the edit: scenes with split screens, cards, counters, labels, captions and an end card,
chosen by rules from what is said and drawn with HyperFrames. Change single scenes (`keep the speaker
full-screen in scene 5`, `add a visual to scene 3`, `change the opening hook to "…"`), then approve and export.
The end card says `Comment "WORD"` if the instructions ask for it. Screens and chats are labelled samples.
Upload your own pictures as B-roll to appear on the cards.

**Feedback** understood without a model: `remove clip 2`, `cut the first 3 seconds`, `move clip 4 to the start`,
`captions bigger` / `at the top` / `off`, `change caption "old" to "new"`, `no zoom`, `crossfade`, `1.2x`,
`warmer`, `don't crop`, `make it 30 seconds`, `keep the pauses`, `go back to version 2`. Anything else goes to
the local Ollama model when selected; what is still not understood is reported, not guessed.

**Set up**
1. With PostgreSQL, run `npm run db:migrate` once. The rest of the app works without it.
2. Transcription and face-aware crop are optional and local. Install once, then set `TRANSCRIBE_PYTHON`:

        python3 -m venv ~/.venvs/whisper && ~/.venvs/whisper/bin/pip install faster-whisper "opencv-python-headless<5"
        ~/.venvs/whisper/bin/python -c 'from faster_whisper import WhisperModel; WhisperModel("small.en")'   # downloads the model once

   `small.en` is English only. For Hindi or Hinglish download a multilingual model the same way and set
   `TRANSCRIBE_MODEL` (tested: `large-v3-turbo`). A Hindi project with an English-only model is refused before any work.
   The brand and names in "About the business" are spelled as you typed them, and everyday English words are written in
   English; the footage analysis lists every word that was respelled. If the words cover little of the audible speech they are discarded, not captioned.
3. For model-assisted plans set `AI_PROVIDER=ollama` and, on a CPU-only laptop, `OLLAMA_NUM_THREAD=4`.
   Any other provider setting gives a labelled rule-based plan; the editor never calls a paid service.

**Automatic review.** Each preview and export is measured (length, sync, loudness, black or frozen picture, empty panels) and
checked by rules (captions over a face, repeated pictures, scenes that rules made because the model failed). The findings are
listed beside the preview with a button that applies the suggested fixes. It does not judge taste or meaning.
When the local model fails, the page says which scenes rules made and offers to ask again.

To measure one recording end to end without corrections, use `scripts/measure-edit.ts` (usage is at the top of the file).

Previews are 540p. Exports are 1080p, or 4K for a 16:9 project from 4K footage. A reference link is stored but
never downloaded. There is no visual model, so the editor does not know what is on screen.

## AI Integrations
**Settings, AI Integrations** decides who helps: nobody (rules), Ollama on this computer, or OpenAI or Anthropic with an API
key. Editing by hand never asks a model, and nothing switches from one service to another by itself.

- **Keys** are kept by Windows Data Protection (also from WSL) or the Linux desktop keyring, never in plain text, and are never
  sent to the browser. Where neither exists, use the server's environment.
- **Money:** a monthly budget, a limit for one request and a number of requests per day. The highest possible cost is set
  aside before each request. Without a budget nothing paid is sent. Paid services also need `APP_MODE=live`.
- **Words:** a paid service may help with a video only when paid help is switched on and the owner of that project has allowed
  that company, under **AI access** in the editor. The transcript, the brief and picture names are sent; video, sound and
  stills are not.
- **Status** shows what was seen: key saved, key accepted, or this model answered. "Ask the model" is a real, paid request.
- **Subscriptions** (Claude, ChatGPT) work only through the company's own app, connected by MCP as below.

Code: `lib/ai/registry.ts` (providers, prices, permission), `service.ts` (the one way to ask a model), `vault.ts` (keys),
`prefs.ts` (`ai-settings.json` in the data folder), `integrations.ts` (the page). To add a provider, implement `LlmProvider`.

## Where data is kept
Without `DATABASE_URL`, records are in `data/reeloveya.sqlite`. A folder from before that keeps using `data/db.json` until you stop
the app and run `npm run db:sqlite` (`-- --check` first tries it on a copy, `-- --back` undoes it, `-- --backup` saves a copy).

## Many videos at once
**Editor, Many videos at once**: name the batch, add the files, and come back to the results. Videos are worked on one at a time
and a failed one does not stop the rest. Watch each result, correct it if needed, then approve it; only approved videos are
exported. `EDIT_MIN_FREE_MB` sets how much memory must be free before the next step starts. Code: `lib/edit/batch.ts`.

## Clients and styles
**Editor, Clients and styles** keeps how each client's videos should look. Choose the client when you create a project. "Save
this look for the client" takes over the look of a finished edit, and "Remember this for" under a change request decides whether
it counts for this version, this project or the client. Code: `lib/edit/memory.ts`.

## Edit with your own AI app (MCP prototype)
Claude Code, Claude Desktop or another MCP client makes the creative decisions; Reeloveya keeps the project and does the
video work here. Keep the project open in the browser: the timeline changes as the AI app edits, without a reload.

    AI app -- stdio --> scripts/mcp.ts -- this computer only, with a token --> Reeloveya --> store, FFmpeg, Whisper, HyperFrames
    open editor <-- live events (reload the stored state on each, and after every reconnect) -- Reeloveya

1. Under **Settings, AI Integrations**, switch the connection on and approve a folder with videos. (Or set `MCP_ENABLED=true` and
   `MCP_MEDIA_DIRS` in `.env.local` and restart.)
2. Press **Create token** there, or run `npm run mcp:token -- you@company` once. The token is saved for your computer account only and is not shown.
3. Connect the AI app, with the full path of this folder:

        claude mcp add --scope user reeloveya -- /path/to/Reeloveya/node_modules/.bin/tsx /path/to/Reeloveya/scripts/mcp.ts

   Claude Desktop on Windows, with the app in WSL, in `claude_desktop_config.json`:

        { "mcpServers": { "reeloveya": { "command": "wsl.exe", "args": ["-e", "bash", "-lc", "exec /path/to/Reeloveya/node_modules/.bin/tsx /path/to/Reeloveya/scripts/mcp.ts"] } } }

4. Ask, for example: "Import /folder/video.mp4 with Reeloveya and make a 30 second reel." Open the link it gives you and
   choose under **AI access** what it may read.

Tools: `import_video`, `analyze_video`, `get_video_analysis`, `get_timeline`, `apply_timeline_operations`, `render_preview`,
`get_job_status`, `cancel_job`. A change to the timeline is saved at once and renders nothing; a preview is made when asked.

- **What leaves this computer:** nothing until you allow it for that project. Then the words, the brief and file names go to
  your AI app and its provider; up to 6 small stills only if you allow those too. Video and sound never do.
- **What an AI app cannot do:** allow itself access, approve, export, delete, or read outside `MCP_MEDIA_DIRS`.
- Text on screen with a figure or a claim that was not said is refused. Each call is one version, with undo and redo.
- No model on this computer is needed for this way of editing.

Only one program may write the data folder. `npm run user:add` therefore asks you to stop the app first (without `DATABASE_URL`).

## Database (optional)
Set `DATABASE_URL` in `.env.local`, then either `npm run db:migrate` (empty) or
`npm run db:import` (migrates and copies `data/db.json`, which is left unchanged).
Media stays in `STORAGE_PATH`. Back up both. Without a database, run one app process only.

A local database, if you need one:

    docker run -d --name reeloveya-pg -e POSTGRES_PASSWORD=<choose> -e POSTGRES_DB=reeloveya \
      -p 127.0.0.1:5432:5432 -v reeloveya-pg:/var/lib/postgresql/data postgres:16-alpine

## Demo and live mode
| | `APP_MODE=demo` | `APP_MODE=live` |
| --- | --- | --- |
| Instagram data | manual, upload, synthetic Apify | manual, upload, real Apify |
| Scripts | templates, or Ollama | OpenAI or Ollama (template only if chosen) |
| Voice | your recording, or silent | your recording, Sarvam, or silent |
| Stock media | motion graphics, company assets | plus Pexels |

A provider that is enabled but incomplete shows as unavailable in Settings. It is never replaced by a mock.

## Local AI with Ollama (optional)
Set `AI_PROVIDER=ollama` in `.env.local`, run `ollama pull qwen3:4b-instruct`, then restart the app.
It works in demo and live mode, costs nothing and accepts only loopback addresses. The model name is read
from `OLLAMA_MODEL`. It needs about 3 GB of free memory. On a CPU-only laptop set `OLLAMA_NUM_THREAD=4`; letting
Ollama use every core can make it too slow to finish (see `PROGRESS.md`).

## Going live (administrator)
Put values in `.env.local` (never in Git), then restart.

1. All: `APP_MODE=live`, `AUTH_SECRET` (`openssl rand -hex 32`), `APP_URL`, `MONTHLY_API_BUDGET_USD`.
2. Apify: `APIFY_ENABLED=true`, `APIFY_API_TOKEN`, `APIFY_AUTHORIZED_BY` (who approved collection).
   Start with `APIFY_MAX_RESULTS=3` and `APIFY_ALLOWED_HANDLES=<your own account>`.
3. OpenAI: `OPENAI_ENABLED=true`, `OPENAI_API_KEY`.
4. Sarvam: `SARVAM_ENABLED=true`, `SARVAM_API_KEY`, `MAX_VIDEO_COST_USD`.
5. Pexels: `PEXELS_ENABLED=true`, `PEXELS_API_KEY`.

Set spending limits in each vendor's console too. Then test one small request per provider and
compare the result and the bill with the ledger in Settings. `npm run test:live -- <instagram url> 0.10` does this
(**paid**; uses `data/live-test`). Verification status is in `PROGRESS.md`.

Apify actors read Instagram's public web pages. They are not Meta's official API, and Instagram's terms
restrict automated collection; management should accept that in writing first.

## Architecture
    Browser ── Next.js routes (session, role, rate limit)
                 │
               services (lib/scripts, insights, assets, apify, ai, voice, stock)
                 ├── repository ── JSON file | PostgreSQL
                 ├── providers ── Apify · OpenAI · Sarvam · Pexels   (budget ledger first)
                 └── job queue ── memory | pg-boss ── HyperFrames + FFmpeg ── ffprobe ── MP4

Editor over MCP: `scripts/mcp.ts` (bridge) → `app/api/agent` → `lib/mcp/editor-tools.ts` → `lib/edit/live-timeline.ts`. Live
updates: `lib/live/events.ts` → `…/events` (SSE) → `components/live.ts`. `lib/mcp/tools.ts` holds older script tool schemas and
is not exposed. There is no approve tool.

## Data flow
1. Ingest: a post is entered, uploaded or imported; metrics that are missing stay missing.
2. Analyse: rules, or AI on request. Source wording is rejected if a script repeats it.
3. Draft, edit, submit, approve. Any change makes a new version that needs approval again.
4. Render the approved snapshot: voice per segment, scene timing from measured audio, backgrounds, MP4.
5. ffprobe checks size, codec, duration and audio before the video is offered for download.

## Tests
    npm run typecheck && npm run lint && npm test
    npm run build && npm run test:e2e          # demo mode, port 3200
    npm run test:editor                        # editor in the browser: revisions, approval, export; mocked model and transcriber, port 3203
    npm run test:editor:live                   # MCP bridges, live timeline, reconnect, consent; mocked transcriber, port 3204
    npm run test:editor:manual                 # editing by hand; port 3205
    npm run test:memory                        # clients, styles and remembered feedback; port 3207
    npm run test:batch                         # many videos at once; port 3208
    npm run test:ai                            # AI Integrations page, stand-in services, made-up key; port 3206
    TEST_DATABASE_URL=postgres://… npx tsx --test tests/unit/edit.test.ts   # editor on PostgreSQL + pg-boss
    npm run test:providers                     # live-mode UI, fake providers, port 3201
    npm run test:ollama:mock                   # Ollama workflow, mocked model, port 3202
    npm run test:ollama                        # same with the real local model (slow)
    npm run test:render                        # real 15, 30 and 60 s renders
    TEST_DATABASE_URL=postgres://… npm run test:db

`test:e2e` uses `.next`, which `npm run dev` overwrites. While the dev server runs, use a separate folder:
`NEXT_DIST_DIR=.next-test npm run build && NEXT_DIST_DIR=.next-test npm run test:e2e`.

No test calls a paid service. Browser tests use `~/.local/bin/google-chrome` or `CHROME_PATH`.
