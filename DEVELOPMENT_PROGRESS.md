# Development progress
Roadmap to an installable Windows video editor. Branch `feat/professional-ai-studio`. Nothing is pushed.

| # | Phase | State | Commits |
|---|---|---|---|
| 0 | Known defects, manual editor, playback | Done | `2a7be01` `11f968c` `8b3436d` |
| 1 | AI provider interface | Done with stand-in services; **no real service has been called** | `18a9c17` |
| 2 | AI Integrations page | Done | `18a9c17` |
| 3 | Editing memory, versioned style profiles | Done | `ef3e4ce` |
| 4 | SQLite store, persistent jobs | Done; **the real data has not been moved** (needs the owner's yes) | `258bb24` |
| 5 | Bulk editing, review gallery | Done, with generated footage only | `db7d503` |
| 6 | Visual and audio quality checks | Done; the AI look has met stand-in services only | `badc3bd` |
| 7 | Electron app | Built. Its packed contents pass on Windows; **the real window has never been opened** (see below) | `8cc25d3` `74dc062` `625f26d` |
| 8 | Windows installer | Built, unsigned, checksum verified; **never run**. Older than the studio work below | `625f26d` |
| 9 | Clean-machine and acceptance tests | Not started: needs a signed build or a test computer | `c0e925c` |

## Studio roadmap (2027-01-01)
| Step | What | State |
|---|---|---|
| 1 | Workspace and timeline | Done, tested with generated footage (`3f9bd9f`) |
| 2 | Free video and sound tracks | Done, tested with generated footage (`2d9199e`) |
| 3 | Motion engine: keyframes with easing, masks, blur, LUT, noise reduction | Done, tested with generated footage |
| 4 | 20 or more original templates | Done, tested with generated footage |
| 5 | Pictures chosen by meaning, generated assets, reference styles | Not started |
| 6 | AI Director inside the app, more MCP tools | Not started |
| 7 | Creative quality judged apart from technical quality | Not started |
| 8 | IMG_7417 against version 22, then other real videos | Not started |
| 9 | New Windows installer | Not started |

## Pending work and standing rules (2027-01-02)
Order set by the owner. Detail is in `docs/AGENT-ARCHITECTURE.md` (phases approved by the owner, per the session that wrote it; phase 1
first) and `docs/STUDIO-UPGRADE.md`.

1. Transcription brief: A language change (`0cbe5b4`), B reliability (`d791dc0`), D reanalysis check (`8ec8ed6`), C transcript editor (`97dc107`;
   see below). E image generation is not started: providers and stand-ins first; approval before any paid call or model download.
2. Architecture roadmap: renderer security (the filmed page has no content security policy; reported, not yet verified here), playback
   freeze, whole-caption-style cache key that re-renders every clip, persistent creative context, `create_video_draft`, session permissions
   inside the app, custom graphics in a sandbox, batch operations, review and bounded revision, benchmark against the current workflow.
3. Style DNA: per-client reference library (8-10 authorised reels, 2 kept back to validate), analysis with confidence and evidence,
   cross-reference patterns, reviewed and versioned profile, used by manual, MCP and AI Director alike, learning from approved feedback
   with reset and delete, isolation between clients, nothing copied from references.
4. Then resume graphics: rework the 24, style packs, 40 or more templates, placement, effect browser, director, IMG_7417 benchmark.
5. Speech-aware removal of footage (cuts can still fall inside a word), zoom continuity.

Rules: local only; no push, deploy, paid request, large download or real-data migration without approval; keep security protections;
one implementation session, others read-only; one heavy job at a time. The dev server on port 3100 may be stopped and restarted with
its own settings for tests and analysis. `desktop/test-windows.mjs` has an unexplained one-line change: keep it out of commits.

### Step 1: workspace and timeline
- One window instead of a long page: library, effects, scenes and style on the left, the picture in the middle, assistant,
  properties and review on the right, the timeline below. Panels are resized and remembered. Tabs for open projects, fullscreen.
- Timeline: stills and sound drawings, trimming, reordering, moving layers, captions and zoom keyframes with the mouse, snapping
  to words and cuts, zoom at the pointer, frame by frame, lock, mute and hide per track.
- Library with search, filters, import and drag to the picture. Camera moves, transitions and colours with one click.
- Format 9:16, 1:1 or 16:9 for a whole video, as an operation shared with MCP.
- Previews in full size (1080p) besides the quick 540p. Generated 7.6 s video, two runs: 7 to 8 s quick, 10 to 14 s full size. An export
  can reuse the clips of a full-size preview.
- The assistant panel is still the earlier request box shown as a conversation. Streaming belongs to step 6.
- Found by looking at it and fixed: a picker that took a whole row; notices that moved the editor after each change.
- Not done: a choice of easing (step 3); touch screens untried; not yet tried on the owner's real footage.

Tests on this step: unit 190 of 190; browser 251 of 251 in eight existing suites, 16 of 16 provider checks, and a new suite
`test:studio` (43 of 43) that drags with a real mouse and checks the stored timeline and the rendered file. Model requests during manual
editing: 0. Models and speech recognition were stand-ins; rendering was real.

### Step 2: free video and sound tracks
Videos and sounds are layers now, beside text and pictures (`Element` in `lib/edit/types.ts`), so there is no database migration. They can
start anywhere, run over cuts, begin later in their file, fade, be divided (`layer_split`), and go quieter under speech. They hang on a
moment of the footage, so they follow their words when something before them is removed. The library, the mouse and AI apps use the same
operations. A change of a layer's sound draws no picture again; a video layer redraws only the clips under it.

| Check | Result |
|---|---|
| Unit | 195 of 195; five new, one a real render: all 60 frames of a layer right across a cut, its sound silent outside its second and within 1.5 dB of the voice |
| Browser | 313 checks in ten suites, 19 of them new (`test:tracks`): canvas and finished file within 1 of 255 brightness levels at four moments; while playing typically 0.009 s apart |
| Providers | 17 of 17, with stand-ins |
| Old projects | Previous commit against this code: cache keys and drawing instructions identical for all 32 stored versions (copy of the database, which holds no free layers); a generated project with zoom, fade, captions, music and moving layers gives identical picture and sound |
| Model requests during manual editing | 0 |
| Lowest free memory, two suites at once | 939 MB |

Not checked: real footage, long or 4K layers, many video layers at once, PostgreSQL since this change, and nobody has listened.

### Step 3: motion engine
`lib/edit/motion.ts` holds every curve, entrance and position once; the canvas, live playback and the renderer all take them from there.
- **Layers:** 11 ways to come and go, positions with turning, fading and their own curve (six named ones or any cubic Bezier), round
  corners, circles, borders, shadows, and a smear while they move. Dividing a layer divides its curve.
- **Camera:** zoom points with curves, and an optional smear. It is off by default: it adds about 1 s of work per second of zooming video
  at 1080x1920 (3.8 s against 0.7 s for a 3 s clip).
- **Colour tables (.cube):** read as numbers only and written anew before ffmpeg sees them, at any strength.
- **Noise reduction:** the noise is measured in each recording. ffmpeg's filter answers 25 ms late; that is taken out.

| Check | Result |
|---|---|
| Unit | 202 of 202, seven new: page against formula for every entrance and exit at 13 moments, also across a cut; camera filter frame by frame; generated hiss down by more than 9 dB (light) and 18 dB (strong), voice within 1 dB and not shifted |
| Browser | 328 checks in eleven suites, 15 new (`test:motion`): canvas against finished file within 2 pixels at several moments of every effect; for soft, blurred edges their middle is compared |
| Providers | 17 of 17, with stand-ins |
| Old projects | All 32 stored versions and a generated old-style project: identical to before the studio tracks |
| Lowest free memory | 1,066 MB |

Found and fixed on the way: a movement running over a cut jumped back for one frame, and layers at exactly 0.0 s were missing on the canvas.
Not checked: real recordings with real noise, colour tables from a grading program, and live playback leaves out smears and colour.

### Step 4: motion graphics
24 original graphics in `lib/edit/templates.ts`, each a layer on a track of its own: words (5), numbers (5), cards (5), labels (4), app
scenes (4) and a closing card. Each takes its own words, figures, pictures and colours; what it does not use is refused with the reason.
Drawn scenes of apps are marked "Illustration". The gallery is under Effects; its small pictures come from the same drawing code.
A sheet of all of them is in `docs/motion-graphics.png`, made with sample words.

| Check | Result |
|---|---|
| Unit | 204 of 204; two new: all 24 filmed in a browser (they move, rest inside the frame, do not depend on the order of asking or on a cut) and no markup can be carried into the page |
| Browser | 338 checks in eleven suites. All 24 graphics: canvas against finished file at two moments, most different 0.69% of 3x3 blocks; the same picture moved by 3 pixels scores 5.5% |
| Providers | 17 of 17, with stand-ins |
| Old projects | All 32 stored versions and a generated old-style project: identical |

Not checked: Hindi or very long text in the graphics, 16:9 and 1:1, real footage, and nobody has judged how they look in motion.
The next work on them is in `docs/STUDIO-UPGRADE.md`.

### Filmed pages can no longer reach the network (architecture phase 1, first part)
Confirmed: a page being filmed could call an address on this computer. Scene, caption and studio pages now carry a content policy
(`lib/render/policy.ts`) that allows only their own folder. `tests/unit/film-policy.test.ts` shows a request getting out without it and
none with it. All 24 graphics filmed with and without differ no more than two identical renders do (the renderer is not pixel-repeatable:
up to about 60 of 864 frames, at most 12 pixels each). Still open in phase 1: face, layer and real-size checks in the review.

### Transcript editor (phase C)
A "Transcript" tab in the editor: click a word to play from there; correct, delete or add words; edit a line; set a word's start and end
between its neighbours; search and replace; doubtful words underlined and warnings listed; transcribe one stretch again (can be
cancelled); undo, redo and up to 15 earlier wordings. Corrections update only the affected words in the captions of a new version, and
move no clip. A transcript corrected by hand is not heard again unless another language is chosen. Common English business words now read
as English in Roman letters. Manual only: AI apps have `captions_from_transcript` but cannot edit the transcript.

Checked: 221 unit tests; every browser suite (manual editor 47, with the new transcript steps); 32 stored versions unchanged, picture and
sound included. With the real speech model on copies of `89ad63fb` and `6edcaf70`: word and timing edits, search and replace, undo and
redo, cancelling mid-run (transcript untouched), and hearing 19.7-30.8 s again (27-71 s; words outside unchanged; no clip moved). That run
found that a text correction was rounding the word's times; fixed. Click-to-seek was checked in the browser with the stand-in model.

Limits: a correction that makes a caption line too long splits it, and transcript Undo restores the words but leaves two lines (the
editor's own Undo restores the line). Transcripts heard before the timing repair keep zero-length words (2 and 17 in those projects) until
"Transcribe again" or a section is heard again. Spelling and word accuracy have not been judged by a person. Caption translation is not
built.

### Safe reanalysis, checked on copies of two real projects (phase D)
Language set to Hinglish, transcribed again, captions taken from the new words, then undone, on scratch copies of `6edcaf70` and
`89ad63fb`: cuts, zooms, graphics, layers and sound unchanged; earlier versions and AI access unchanged; the replaced transcript kept; the
footage unchanged. `89ad63fb` kept its 28 hand-set caption lines. Cancelling a transcription was not tried in this check.
Seen in the result: English words the model wrote in Devanagari come out phonetically in Roman ("mesej", "kriyet"). Open.

### Transcription reliability (phase B)
Causes, confirmed with the local model on a copy of a 52 s Hindi recording:
- Automatic took it for English (63% sure) and the model translated it.
- A 10 s passage scored -1.01 against a limit of -1.0 in that wrong language and was dropped, noted only as "1 stretch".
- Word times were stored unchecked.

Now: a second plausible language is tried on a sample and the more surely read one wins; a rejected passage is tried with its surroundings,
in halves and (on automatic) in the other language; what still fails is recorded with its times. Word times are kept inside the
recording, in order and long enough, and marked as estimates. Sound with no words and doubtful passages are listed on screen and to AI
apps. Transcripts made before this are remade when next analysed; the old words are kept.

| Same recording, automatic | Before | After |
|---|---|---|
| Language heard | English (translated) | Hindi |
| Words | 105 | 198 |
| Words from 19.7 to 30.8 s | 0 | 54 |
| Zero-length words | 17 | 0 |

Checked: 217 unit tests, all browser suites, 17 provider tests, 32 stored versions identical.

Not measured: how many words are correct. Some are visibly misheard, and that needs a person to check. Word times against the sound
were not checked by ear.

### Language of an existing project (phase A of the transcription work)
- The spoken language (automatic, Hindi, Hinglish, English; one line each in `lib/edit/languages.ts`) can be changed on the project and
  editor screens, through `PATCH /api/edit/projects/:id`, and by AI apps with `analyze_video` `language`. Only the fields sent are
  changed; before, sending the language alone emptied the brand, brief and instructions.
- "Transcribe again" uses the stored footage. Timelines are not touched, and the replaced transcript is kept (three at most).
- "Use the transcript for captions" (`captions_from_transcript`) makes a new version; corrected lines stay and no clip moves.
- Caption letters, Roman or Devanagari (`caption_script`), change without transcribing and without moving a time. A line typed in
  Roman letters is left as typed when switching to Devanagari.
- Checked: 213 unit tests, all browser suites (44 manual-editor checks, including changing the language on screen), 17 provider tests, 32
  stored versions identical. The speech model in these tests is a stand-in.
- Not done: translated captions, and the reliability faults (missing passages, zero-length words, automatic language), which are next.

### Fix: zoom easing and splits inside words
- `zoom_keyframes` accepted `ease` and dropped it when saving, both for AI apps and for moves added by hand. It is now kept.
- An AI app's split inside a word moves to the nearest pause, else the nearest word edge, at most 0.6 s (`exact: true` keeps the moment
  asked for). A person's split stays where it is put.
- Every new split lands on a whole frame (17 ms at most from the moment asked for). A split between two frames added a frame and shifted
  the sound after it.
- A split slow push carries on across the join instead of starting again.
- Stored versions are not changed. A cut that removes footage may still fall inside a word.
- Checked: 211 unit tests, all browser suites, 17 provider tests, 32 stored versions identical; on a copy of real footage both joins sound
  identical to the unsplit video. Not checked by ear.

### Graphics upgrade, phase B, first part: how a graphic moves
Each graphic layer may set speed (0.5 to 2), strength of movement (0 to 2), a spring, and leaving again part by part. Set in Properties
or through MCP (`motion`). With nothing set, a graphic is drawn exactly as before.

| Check | Result |
|---|---|
| Unit | 205 of 205; all 24 graphics leave with no words left, and look the same across a cut and in any order |
| Browser | 340 checks in eleven suites; exported video against canvas while springing in, resting and leaving (at most 0.43% of blocks differ) |
| Providers, old projects | 17 of 17 with stand-ins; all 32 stored versions identical |

Still to do in this phase: typography, depth and layout of the 24 themselves.

### Windows build 0.1.0 (from `625f26d`)
- `C:\ReeloveyaBuild\release\Reeloveya-Setup-0.1.0.exe`, 384,809,936 bytes, SHA-256
  `d32523adf72d1e42f10c632ac8a18f52078860c3304a0cdd775de886014fbe9c`.
- 53 of 53 checks passed on its unpacked contents on Windows, with a stand-in for the Electron window.
- Smart App Control refuses unsigned programs on the owner's laptop and stays on. `docs/SIGNING.md` lists what signing needs;
  `desktop/vm/` prepares a separate test computer, which still needs a Windows image.

## Phases 1 and 2
- One interface for Ollama, OpenAI and Anthropic (`lib/ai/registry.ts`). No fallback from one to another, and no dearer model
  steps in for one a person chose.
- Keys: Windows Data Protection or the Linux keyring; no plain-text storage. Tested with real Windows encryption and made-up keys.
- Failures told apart: key, credit, rate, offline, time, server, refusal, unusable answer. At most three tries, and only when
  nothing was done. A lost answer is never sent twice and is booked at its highest cost.
- Limits per month, request and day. Settings on the server win over those in the app.
- Sending words to a paid service needs two permissions, checked again right before sending. Stopping a job stops its request.
- Tokens, cost, time, kind of failure, project and job are stored per request.
- New dependency: `@anthropic-ai/sdk` 1.25.0, pinned. Its own resending is off, so a request cannot be billed twice unseen.
  It does not ask for server-side model fallback after a refusal, because the price could then differ from the one reserved.

Defects found on the way, fixed:
- The server did not stop while an editor page was open. Now about 30 ms (measured).
- Another website could send changes to an open demo-mode app through the browser. Refused now.
- `test:e2e` had failed since `ef3c2e0`: it added accounts while the app ran.

## Phase 3: editing memory
- **Clients** have a style with versions (`lib/edit/memory.ts`). A version is never changed; going back makes a new one, and a
  save made on an older version is refused.
- **Feedback** goes as far as the person says: this version (the default), this project, or a new version of the client's style.
  What was corrected in two videos is suggested, never added by itself.
- **Applied** through the same operations as every other edit, when a video is planned or composed. Instructions typed for a
  video win over the style.
- **Approved videos** guide the next one of the same client: opening, graphics, length and pace, nearest subject first. This is
  a notebook of examples; no model is trained.
- **Same memory for everyone** who plans: rules, Ollama, OpenAI, Anthropic and outside AI apps. Words of an earlier video go to
  a company or app only if that video's own permission allows it.
- **Isolation:** by account and by client. Deleting a client deletes all that was remembered, including forgotten entries.
- Rules written in words need a model. Without one they are kept and shown, but not followed.
- PostgreSQL needs `npm run db:migrate` (`0002_editing_memory.sql`, adds three tables). It was run only on a throwaway database.

Defects found on the way, fixed: the overview named every editing project to all accounts; plans by OpenAI or Anthropic were
labelled "rules" in the history; unit tests did not clear `ANTHROPIC_*` from the shell.

## Phase 4: SQLite and persistent jobs
- `lib/db/sqlite.ts`: one file in WAL mode, one owner, one row for each record. Only changed rows are written, in one short
  transaction. Videos stay outside. Plans and analyses cannot be altered once stored.
- **New data folders start in SQLite. An existing `db.json` stays in use until its owner runs `npm run db:sqlite`.** `--check` tries
  it on a copy, `--back` returns to `db.json`, `--backup` makes a copy. The move reads everything back and compares it before the
  new file counts; `db.json` is kept in `data/backups`.
- Layout changes are numbered; a backup is made before each, and a failed one changes nothing.
- Workflow state is kept per run instead of rewriting one file for all projects.
- Jobs say which copy of the app has them and give a sign of life every 15 s. On one computer, work interrupted by a restart is
  taken up at once; with PostgreSQL, work of another copy is left alone until that one is silent for a minute.

Measured with 100 made-up videos (18 MB): reading 271 ms with `db.json`, 0.1 ms with SQLite; one change 744 ms and 8 ms.

## Phase 5: many videos at once
- **Editor, Many videos at once** (`lib/edit/batch.ts`). Each video is an ordinary project, so it uses the same plans, checks and
  renderer, and can be opened in the editor at any time. A batch holds up to 50.
- One heavy step at a time (`RENDER_CONCURRENCY`). Videos nearest to done go first. The next step waits while less than
  `EDIT_MIN_FREE_MB` of memory (1200) or 2 GB of disk is free, and the page says so.
- A failed step is tried once more, then only that video stops. Steps have keys, so none is done twice after a crash.
- A batch does not stop at the rough cut; that is recorded as the choice of the person who started it. **Export still needs a
  person's approval for each video, in the version they were shown.** A video changed in the editor meanwhile cannot be approved
  from the old preview.
- One automatic repair at most. It is undone if the result scores lower.
- Pause, stop, try again, plan again, correct one video, remaining time from earlier jobs on this computer.
- A company's model is used only if the person ticks it for that batch.
- PostgreSQL needs `npm run db:migrate` (`0003_batches.sql`, adds one table). Run only on a throwaway database.
- Left out: the cheaper delayed requests that OpenAI and Anthropic offer. They can take up to a day, and no paid request is approved.

## Phase 6: checking the finished video
Every preview and export is checked by measurement (`lib/edit/critic.ts`, `lib/edit/quality.ts`). New in this phase:
- **Sound against the recording:** holes of a tenth of a second or more where the recording has speech, a voice more than 60 ms
  beside its picture, speech that got lost, and recordings that were made too loud.
- **Picture:** every frame is looked at for empty frames and single frames that flash.
- **Cuts** that go through a word, with a correction that moves the cut to the edge of the word.
- **Captions** that reach under the app's own buttons, cross a graphic or a title, or show for less than a quarter second.
- **Missing** pictures or sounds, and titles of which no word is said nearby (pointed out only; they may be right).
- **Contact sheets:** a still of every scene, in the editor and in the gallery.
- **An AI's opinion, only when asked.** The page first says how many stills would go to which company and the most it can cost, and
  asks each time. It is shown apart, does not count in the score and changes nothing. A local model that cannot see pictures is refused.
- Repairs stay bounded: one automatic round in a batch, none in the editor unless the person presses the button.
- **The score does not approve anything.** A person still approves each version.

On seven previews made earlier from the owner's real recording: no false alarm about sound or picture, about a second each. It
found captions of 0.08 to 0.24 s in two older versions and one cut it places inside a word.

Not checked: lips against words, spelling, taste, and sound by ear.

## Phase 7, first part: the engine on Windows
- Starting and stopping programs, finding FFprobe, reading approved folders and calling Python no longer assume Linux
  (`lib/programs.ts`, `lib/live/work.ts`, `lib/mcp/access.ts`). On Windows an AI app cannot name a network address.
- `tests/windows.ts` was run with Windows' own Node 26, FFmpeg 9.1 and a Chrome that was already there, without WSL: 5 of 5. It
  rendered a video with English and Hindi captions and a graphic, reviewed it, stopped a running job, and stored a made-up key.
- Not run on Windows yet: the app's pages, the database, speech recognition, batches, and anything on a PC without these programs.
- The renderer fetches its own browser when there is none. The installer has to bring it, or the first render needs the internet.

## Test results
2027-01-01, WSL laptop. Models, services and the transcriber were stand-ins; rendering and Windows encryption were real.

| Check | Result |
|---|---|
| Unit tests | 181 of 181, on the SQLite store |
| `test:e2e` / `test:editor` / `test:editor:live` / `test:editor:manual` | 48 / 43 / 39 / 42 checks, all pass |
| `test:batch` / `test:memory` / `test:ai` / `test:providers` / `test:ollama:mock` | 19 / 18 / 28 / 16 / 14 checks, all pass |
| `test:db`, PostgreSQL 17 in a throwaway container | 7 of 7, including recovery after a killed process |
| Trial move of the real `db.json`, on a copy | Read back the same; the original was not touched |
| `tests/windows.ts`, natively on Windows | 5 of 5 |
| Least free memory during the full run, three suites at a time | 2.0 GB |
| Typecheck, lint, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |

## Known limitations
- Prices are list prices stored in the code (OpenAI 2026-12-30, Anthropic 2026-12-10). They do not update themselves.
- Haiku 5.5 is counted at its long-prompt price, so its cost is overstated.
- The use of a subscription through MCP cannot be measured here.
- Batches have run with short generated clips, at most three at once in a batch. Not yet with real footage or dozens of videos.
- Nobody has listened to or judged the edited results yet. See PROGRESS.md for older limits.

## Needs the owner
- A yes to move the real data into SQLite, with the app stopped.
- A key and a budget for a first real request; permission to send a real transcript.
- At least four more real videos for the comparison.
- Running the installer on Windows: a signing certificate, or a test computer or Windows image.
