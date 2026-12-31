# Local MCP: architecture and plan

Status: **path A is built as a live editor; its results are in [`LIVE_MCP_REPORT.md`](LIVE_MCP_REPORT.md). Path B (SQLite) is not
approved and not started.** Revision 3, 31 December 2026.

**Changed from part 1 when it was approved.** The aim became a live editor that an AI app controls, not one finished
specification per video. So sections 2 and 3 are replaced: `submit_edit_spec` gave way to `get_timeline` and
`apply_timeline_operations`, `cancel_job` was added, and the open editor follows by server-sent events. The operations are
in `lib/mcp/editor-schema.ts`. Sections 1, 4, 5 and 6 hold as built.

**Recommendation in short.** Build the small prototype first on today's JSON store, with the running app as its only
writer (path A). Compare Claude with the local model. Only if Claude is clearly better, move to SQLite and the full job
system (path B), and only then consider bulk editing. The prototype's tools, edit specification and API are kept; only
the storage and job layers beneath them change.

- Part 1, sections 1 to 8: the prototype and the comparison (path A).
- Part 2, sections 9 to 19: the production design (path B).
- Part 3, sections 20 to 22: the two paths compared, phases, decisions.

# Part 1. Prototype

**Goal.** Let a person's own AI app (Claude, or any other MCP client) make the creative decisions for an edit, while this
computer does all the video work. Then find out, on one recording, whether that gives better edits than the local model.

**Not in this prototype:** bulk processing, a Windows installer, Electron, Remotion, paid API calls.

## 1. Shape

```mermaid
flowchart LR
  C[Any MCP client] -- stdio --> B[Bridge: scripts/mcp.ts]
  B -- "loopback HTTP + local token" --> R[Reeloveya app]
  W[Web editor] --> R
  R --> Q[One job queue] --> E[FFmpeg, Whisper, HyperFrames]
  R --> D[(Project store)]
```

**The bridge is thin and the app does the work.** Each MCP client starts its own copy of a stdio server. The JSON store
is safe for one process only (`lib/db/json.ts`), so two copies writing to it would lose data. The bridge therefore holds
no state and never opens the store or a video. This gives, without new machinery:

- jobs that carry on when the AI app closes;
- one queue, so an MCP render and a web render never compete for 10 GB of memory;
- the same project visible in the web editor straight away.

The cost: the app must be running. If it is not, every tool says so and gives the command to start it.

**Single writer, enforced now.** Today nothing stops a second process from writing `db.json`: `npm run user:add` does so
while the app runs, and either one can undo the other's change. The prototype adds an ownership lock that the running
app holds. Another process that wants to write is refused with a clear message, so `user:add` then needs the app stopped
or goes through it. The operating system frees the lock if the app dies, so there is no stale lock file to clean up.

**What is reused unchanged:** `transcribe`, `refine`, `buildPlan`, `piecesOf`, `accept`, `validatePlan`, `applyOps`,
`renderPlan`, `critic`, job records, plan versions, approvals and the editor page.

**Ollama is optional.** MCP mode never calls it: `analyze_video` starts the analyse job itself and builds the rough cut
with rules. The web editor keeps using it as today.

## 2. The six tools

| Tool | Takes | Returns | Changes anything? |
|---|---|---|---|
| `import_video` | path in an approved folder, brief (language, about, instructions, brand), optional picture paths, confirmation of rights | project id, media facts | creates a project, copies the files |
| `analyze_video` | project id | job id | starts a job |
| `get_video_analysis` | project id, page | beats with their words, pauses, pictures, brief, allowed templates, limits, `basis` | no |
| `submit_edit_spec` | project id, spec, `check_only` | version, or every problem listed by scene | adds a plan version |
| `render_preview` | project id, version | job id | starts a job |
| `get_job_status` | job id, `wait_seconds` up to 25 | state, step, scenes done, error, review findings, editor link | no |

- Long work returns a job id at once, because clients end slow tool calls at different limits.
- `wait_seconds` holds the answer until something changes, so the AI spends fewer turns asking.
- There is **no approve or export tool**. A person approves and exports in the web editor.
- Tools return text as well as structured data, because not every client reads the structured part.

## 3. The edit specification

The AI refers to beats by id. It never supplies a time, path, colour code, markup or command.

```json
{
  "spec_version": 1,
  "basis": "hash of the transcript and rough cut it was written for",
  "base_version": null,
  "style": { "captions": { "position": "bottom", "size": "large" }, "color": "natural" },
  "drop": ["b7"],
  "scenes": [
    { "beat": "b1", "template": "hook", "title": "Selling on WhatsApp?", "items": [], "highlight": "", "file": "", "full_screen": false, "why": "Opens on the problem" }
  ],
  "caption_fixes": [{ "beat": "b3", "heard": "मेसेज", "correct": "message" }]
}
```

Checks, in order: schema; `basis` still current; ids exist; then the **same acceptance rules the local model faces**
(nothing unsaid, Roman titles, no repeated picture, scene has what it needs); then `validatePlan`.

- A refused scene is returned with its reason and the spec is not saved. All problems come back together. Nothing is
  silently replaced by a rule.
- A caption fix must sound like the words that were heard; otherwise it is refused.
- `drop` may not remove more than 40% of the footage.

**Correcting one scene.** With `base_version`, only the listed scenes change and the rest are carried over. The renderer
already caches each finished clip, so only changed scenes are drawn again. Joining, levelling and checking still cover
the whole video. A change to a global style redraws everything, and the tool says so first.

## 4. Jobs

| Need | Today | To add |
|---|---|---|
| Survives a restart | Yes: stored job, restarted twice at most | – |
| Same request twice | Yes: job keys | Key from project, version and kind |
| Progress | A sentence | Scenes done and total, seconds so far |
| Cancel | Stops at the next step; a running FFmpeg or Chrome finishes first | End the running child process |
| Recovery after a failure | Retry in the web editor; cached clips reused | `render_preview` again retries |

The six tools include no cancel. See decision 3 in section 22.

## 5. Safety

- **Folders.** `MCP_MEDIA_DIRS` lists the folders that may be read. Empty means import is refused. A path is resolved
  through links first, then compared; it must be a regular file with an allowed type, and it is probed before use.
  Windows paths such as `C:\Users\…` are converted. Files are copied in; originals are never written.
- **Access.** `npm run mcp:token` writes a random token to a file only this user can read, tied to one Reeloveya
  account. The app accepts it on MCP routes only, from this computer only, and refuses requests sent by a web page.
  `MCP_ENABLED` stays off by default.
- **Privacy.** Video, audio and frames stay here. **The transcript, brief and picture file names do go to the AI app the
  person uses**, and the setup guide will say so.
- **Speech is data.** Words in a recording can look like instructions. They are returned as marked data, and the tools
  cannot do anything harmful with them: no delete, approve, export, command or free path.
- Every write is recorded in the audit list.

## 6. Working with more than one client

Use the official server package `@modelcontextprotocol/server` 2.6.0 (Apache-2.0, Node 20+). Its stdio entry serves the
current protocol (2026-07-28) and 2025 clients from the same code. It needs `zod` (already here), `@opentelemetry/api`
and `@modelcontextprotocol/core`. MCP Tasks are not used, because older clients cannot see them; plain job ids work
everywhere. No prompt or tool text names Claude. Acceptance includes a second, different client.

Without the package, about 150 lines of our own could speak the protocol, but keeping up with two protocol
versions would then be our job. Recommended: the package.

## 7. The comparison

**Recording:** `IMG_7417.MOV` (52 s, Hinglish). **Fixed for every arm:** file hash, transcript, rough cut, brief,
pictures, style, acceptance rules, renderer, preview quality.

| Arm | Who decides the scenes | Runs |
|---|---|---|
| A | Rules only | 1 (always the same) |
| B | `qwen3:4b-instruct`, local | 3 |
| C | Claude, through the MCP tools | 3 |

C runs in a **new session with only the six tools**: no repository, no earlier edit, no knowledge of B. The session that
built this software has seen this recording's results and must not be the one tested.

| Measure | How | Kind |
|---|---|---|
| Creative quality | You rate shuffled, unnamed videos 1–5 and pick a favourite | Subjective, blind |
| Title quality, scene relevance | You mark each scene right, acceptable or wrong, unnamed | Subjective, blind |
| Scenes accepted first time | Rule results. Weak alone: a scene with only the speaker always passes | Measured |
| Visual use | Share of time with something added, time of the first visual, pictures used | Measured |
| Caption accuracy | Sound-level error against the reference transcript, before and after `caption_fixes` | Measured; the reference is ours |
| Layout faults | Critic findings, blank panels, repeats | Measured |
| Time | Deciding, rendering, total | Measured |
| Model use | Tool calls, turns, tokens where the client reports them | Measured, may be incomplete |
| Review needed | Corrections you make before you would post it, and minutes spent | Measured |

Captions are the same in every arm until `caption_fixes`, so that one line isolates the AI's effect on them.

**Continue only if, on this recording:** C beats B by at least 1 point on median creative quality; at least 80% of C's
scenes are right or acceptable; corrections are at most half of B's; captions are no worse; no unsaid claim appears.

Phase 0 shows why visual use matters: the local model had 13 of 14 scenes accepted, but its first 19.8 s are only the
speaker and it used none of the three pictures. That run (`docs/PHASE0_REPORT.md`) is a first sample of arm B.

**Limit:** one recording that the software was tuned on can show that the idea fails, not that it works in general. The
two extra recordings you promised should be run before any bulk or installer work.

**Cost:** C uses the allowance of the Claude plan you are signed in to. No API key is used.

## 8. Steps

| # | Work | Done when |
|---|---|---|
| 1 | `lib/mcp/edit-tools.ts`: six tool functions, spec schema, checks | Unit tests: each refusal, stale basis, one-scene change |
| 2 | Folder and token checks, MCP routes in the app | Tests: links out of the folder, `..`, Windows paths, wrong token, web-page request |
| 3 | Job progress counts; cancel ends the child process | Tests: cancel mid-render leaves no process or partial file; restart resumes |
| 4 | Bridge and setup guide | Real protocol test over stdio with a current and a 2025 client |
| 5 | MCP versions shown in the web editor with "made by" and the reasons | Browser test; existing tests still pass |
| 6 | Whole run on `IMG_7417`, then change one scene | Only that scene is redrawn |
| 7 | Comparison and report | You have rated the videos; **stop for your decision** |

Rollback: `MCP_ENABLED` off removes the feature; no stored record changes shape.

# Part 2. Production design

## 9. One owner, one source of truth

```mermaid
flowchart TB
  C[MCP clients] -- stdio --> B[Thin MCP bridge]
  B -- "loopback API + token" --> O
  W[Browser: web editor] -- "same origin + session" --> O
  subgraph O[Owner process]
    S[Application services] --> T[(SQLite, WAL)]
    J[Job orchestrator] --> S
  end
  J -- "start, stop, messages" --> P[Bounded worker processes]
  P -- "write only to staging" --> F[Media files]
  O -- "publish, read" --> F
```

| Rule | Meaning |
|---|---|
| One owner | Only the owner process opens the database. It takes SQLite's exclusive lock at start; a second owner is refused. |
| One set of services | Web routes and MCP routes call the same functions. Neither contains business rules. |
| Workers are clients | FFmpeg, Whisper, HyperFrames and Ollama work runs in child processes. They report by message, never open the database and never choose a final path. |
| Facts in the database, bytes on disk | A row never points at a file that is not complete. Files without a row are rubbish to be collected. |
| No slow work in a transaction | A transaction reads and writes rows, then ends. Model calls, renders, hashing and file copies happen between transactions. |

The owner is the existing Next.js server, started once in production mode, with the orchestrator beside it. A separate
daemon with the website as its client would mean rewriting about 25 files that call the store directly, for no gain on
one computer. The service boundary makes that split possible later.

**Tried on throwaway files on this machine** (Node 24.24, its built-in SQLite 3.54.1; no package to install):

| Check | Result |
|---|---|
| Second process opens an owned database | Refused: "database is locked" |
| Owner ended with `kill -9`, then restarted | Opens at once, data present |
| 4 processes claiming 400 jobs | 400 claims, 400 different jobs |
| 8 hard kills while writing pairs of rows | No half-written pair, last confirmed write present, integrity check passes |
| Online backup | Opens, same rows |

Hard kills are not power cuts; section 18 covers what is still unproven.

**Settings:** `journal_mode=WAL`, `locking_mode=EXCLUSIVE`, `synchronous=FULL`, `foreign_keys=ON`, `trusted_schema=OFF`,
`busy_timeout=5000`. The data folder must be on the Linux disk. The owner refuses to start on `/mnt/c`, where WAL is not
dependable. Calls to SQLite block the owner, so list queries are paged and each transaction should stay under 50 ms.

## 10. Schema

Times are UTC milliseconds. JSON columns are validated by the existing zod schemas before they are written.

```sql
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT;

CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE UNIQUE, role TEXT NOT NULL CHECK (role IN ('editor','approver')),
  password_hash TEXT NOT NULL, created_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1) STRICT;

-- One row per MCP client. Only a hash of its token is kept.
CREATE TABLE api_clients (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL CHECK (json_valid(scopes)), created_at INTEGER NOT NULL, expires_at INTEGER, last_used_at INTEGER, revoked_at INTEGER) STRICT;

CREATE TABLE style_profiles (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  active_version INTEGER, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, UNIQUE (owner_id, name),
  FOREIGN KEY (id, active_version) REFERENCES style_profile_versions(profile_id, number) DEFERRABLE INITIALLY DEFERRED) STRICT;
CREATE TABLE style_profile_versions (
  profile_id TEXT NOT NULL REFERENCES style_profiles(id), number INTEGER NOT NULL, body TEXT NOT NULL CHECK (json_valid(body)), body_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','approved','rejected','retired')),
  proposed_by TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, decided_by TEXT REFERENCES users(id), decided_at INTEGER,
  PRIMARY KEY (profile_id, number), CHECK (state = 'proposed' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))) STRICT;

CREATE TABLE projects (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, aspect TEXT NOT NULL,
  brief TEXT NOT NULL CHECK (json_valid(brief)), head_revision INTEGER NOT NULL DEFAULT 0, workflow_run INTEGER NOT NULL DEFAULT 0,
  style_profile_id TEXT, style_profile_version INTEGER, version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER,
  FOREIGN KEY (style_profile_id, style_profile_version) REFERENCES style_profile_versions(profile_id, number)) STRICT;
CREATE INDEX projects_by_owner ON projects(owner_id, updated_at DESC);

-- Every finished file: footage, frames, clips, previews, exports. A new result is a new row and a new path.
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), kind TEXT NOT NULL CHECK (kind IN ('source','frame','clip','preview','export')),
  path TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL CHECK (size_bytes > 0), info TEXT NOT NULL CHECK (json_valid(info)),
  made_by_job TEXT REFERENCES jobs(id), state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','missing','deleting','deleted')),
  created_at INTEGER NOT NULL) STRICT;
CREATE INDEX artifacts_by_project ON artifacts(project_id, kind, created_at);

CREATE TABLE media (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), artifact_id TEXT NOT NULL REFERENCES artifacts(id),
  role TEXT NOT NULL CHECK (role IN ('raw','reference','broll')), name TEXT NOT NULL, sha256 TEXT NOT NULL, probe TEXT NOT NULL CHECK (json_valid(probe)),
  created_at INTEGER NOT NULL, UNIQUE (project_id, role, sha256)) STRICT;
CREATE TABLE edit_references (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), key TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)), UNIQUE (project_id, key)) STRICT;

-- A new measurement never replaces an old one, so an earlier edit can still be explained.
CREATE TABLE analyses (
  id TEXT PRIMARY KEY, media_id TEXT NOT NULL REFERENCES media(id), number INTEGER NOT NULL, engine TEXT NOT NULL, language TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL CHECK (json_valid(data)), created_at INTEGER NOT NULL, UNIQUE (media_id, number)) STRICT;

CREATE TABLE edit_revisions (
  project_id TEXT NOT NULL REFERENCES projects(id), number INTEGER NOT NULL, id TEXT NOT NULL UNIQUE, parent INTEGER,
  stage TEXT NOT NULL CHECK (stage IN ('rough','edit')), body TEXT NOT NULL CHECK (json_valid(body)), body_hash TEXT NOT NULL,
  planner TEXT NOT NULL CHECK (json_valid(planner)), source TEXT NOT NULL CHECK (source IN ('web','mcp','rules','import')), spec TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, number), FOREIGN KEY (project_id, parent) REFERENCES edit_revisions(project_id, number)) STRICT;
-- An approval is by a signed-in person, for one version with exact contents.
CREATE TABLE approvals (
  id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, revision INTEGER NOT NULL, stage TEXT NOT NULL CHECK (stage IN ('rough','edit')), body_hash TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id), via TEXT NOT NULL CHECK (via = 'web'), created_at INTEGER NOT NULL, withdrawn_at INTEGER,
  FOREIGN KEY (project_id, revision) REFERENCES edit_revisions(project_id, number)) STRICT;

CREATE TABLE jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), kind TEXT NOT NULL CHECK (kind IN ('import','analyze','plan','compose','revise','preview','export')),
  resource TEXT NOT NULL CHECK (resource IN ('heavy','light')), input TEXT NOT NULL CHECK (json_valid(input)), dedupe_key TEXT NOT NULL, revision INTEGER,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','cancelling','succeeded','failed','cancelled')),
  priority INTEGER NOT NULL DEFAULT 0, run_after INTEGER NOT NULL DEFAULT 0, attempt INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 2,
  lease_token TEXT, lease_until INTEGER, progress TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(progress)), result TEXT, error TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, finished_at INTEGER, version INTEGER NOT NULL DEFAULT 1,
  CHECK ((state IN ('running','cancelling')) = (lease_token IS NOT NULL))) STRICT;
CREATE INDEX jobs_waiting ON jobs(priority DESC, created_at) WHERE state = 'queued';
CREATE INDEX jobs_leased ON jobs(lease_until) WHERE state IN ('running','cancelling');
CREATE UNIQUE INDEX jobs_one_active ON jobs(dedupe_key) WHERE state IN ('queued','running','cancelling');
CREATE TABLE job_attempts (
  job_id TEXT NOT NULL REFERENCES jobs(id), attempt INTEGER NOT NULL, lease_token TEXT NOT NULL, owner_run TEXT NOT NULL, pid INTEGER, pid_started TEXT,
  started_at INTEGER NOT NULL, ended_at INTEGER, outcome TEXT, PRIMARY KEY (job_id, attempt)) STRICT;

CREATE TABLE idempotency_keys (
  actor TEXT NOT NULL, operation TEXT NOT NULL, key TEXT NOT NULL, request_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('in_progress','done')), response TEXT, resource_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY (actor, operation, key)) STRICT, WITHOUT ROWID;

CREATE TABLE feedback_events (
  id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER, scene TEXT, actor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('comment','change_request','scene_accepted','scene_rejected','caption_fixed','rating','retracted')),
  scope TEXT NOT NULL CHECK (scope IN ('this_video','always')), data TEXT NOT NULL CHECK (json_valid(data)),
  retracts INTEGER REFERENCES feedback_events(id), created_at INTEGER NOT NULL) STRICT;
CREATE TABLE style_evidence (profile_id TEXT NOT NULL, number INTEGER NOT NULL, event_id INTEGER NOT NULL REFERENCES feedback_events(id),
  PRIMARY KEY (profile_id, number, event_id), FOREIGN KEY (profile_id, number) REFERENCES style_profile_versions(profile_id, number)) STRICT, WITHOUT ROWID;

-- Written in the same transaction as the change; delivered afterwards, and again after a crash.
CREATE TABLE outbox (id INTEGER PRIMARY KEY, topic TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)), created_at INTEGER NOT NULL, delivered_at INTEGER) STRICT;
CREATE TABLE audit_events (id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)), created_at INTEGER NOT NULL) STRICT;
CREATE TABLE workflow_state (thread TEXT PRIMARY KEY, data BLOB NOT NULL, updated_at INTEGER NOT NULL) STRICT;
-- Scripts, insights, renders and the other non-editor records keep their present shape.
CREATE TABLE records (collection TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)), PRIMARY KEY (collection, id)) STRICT;

CREATE TRIGGER feedback_no_update BEFORE UPDATE ON feedback_events BEGIN SELECT RAISE(ABORT, 'feedback is append-only'); END;
CREATE TRIGGER feedback_no_delete BEFORE DELETE ON feedback_events BEGIN SELECT RAISE(ABORT, 'feedback is append-only'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
CREATE TRIGGER revision_fixed BEFORE UPDATE ON edit_revisions BEGIN SELECT RAISE(ABORT, 'a revision never changes'); END;
CREATE TRIGGER style_body_fixed BEFORE UPDATE OF body, body_hash ON style_profile_versions BEGIN SELECT RAISE(ABORT, 'a style version never changes'); END;
CREATE TRIGGER style_only_approved BEFORE UPDATE OF active_version ON style_profiles WHEN NEW.active_version IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM style_profile_versions v WHERE v.profile_id = NEW.id AND v.number = NEW.active_version AND v.state = 'approved')
  BEGIN SELECT RAISE(ABORT, 'only an approved style version can be active'); END;
```

## 11. Transactions and claiming

All writes use short `BEGIN IMMEDIATE` transactions. The callback is synchronous, so an `await` inside one is impossible
by construction.

| Operation | In one transaction | Outside it |
|---|---|---|
| Submit an edit | idempotency row, project version check, revision, new head, withdraw approval, audit | Validating the spec first |
| Start a job | idempotency row, job row (or the active one with the same `dedupe_key`), audit | – |
| Claim | Update below, attempt row | Starting the worker |
| Finish | Artifact rows, job succeeded, revision if one was made, outbox | Render, hash, move the file |
| Approve | Check version and hash, approval row, audit | – |

```sql
UPDATE jobs SET state = 'running', attempt = attempt + 1, lease_token = :token, lease_until = :now + 30000, version = version + 1
WHERE id = (SELECT id FROM jobs WHERE state = 'queued' AND run_after <= :now
              AND (resource = 'light' OR (SELECT count(*) FROM jobs WHERE resource = 'heavy' AND state IN ('running','cancelling')) < :heavy_limit)
            ORDER BY priority DESC, created_at LIMIT 1)
  AND state = 'queued'
RETURNING *;
```

Choosing and taking are one statement, so two claimers cannot get the same job. `heavy_limit` is 1 on this computer:
speech recognition, local models and rendering each need most of its memory. `light` work (probing, checks) has its own
small limit.

**A model or render step is always:** read a snapshot and end the read → do the work → open a new transaction, check that
the lease and base version still hold, and save. If the project moved on meanwhile, the result is not saved over it.

## 12. Optimistic concurrency

- Rows that change (`projects`, `jobs`, `style_profiles`, `users`) have a `version`. Every update says
  `WHERE id = ? AND version = ?` and adds one. No row changed means somebody else was first.
- Edits are never updated. A new revision needs `head_revision` to equal the caller's base, and the primary key
  `(project_id, number)` is the backstop.
- The API returns 409 with the current version. The web editor offers a reload and keeps what was typed; MCP returns the
  current version and which scenes changed. Nothing is merged silently.

## 13. Idempotency

- Every writing call has a key. The web editor makes one per click. An MCP client may send `request_id`; since AI
  clients often do not, the bridge otherwise derives one from project, base version and a hash of the input.
- Same key and same request: the stored answer. Same key, different request: 409. Same key while the first is still
  running: "in progress" with the job id.
- The key is saved in the same transaction as its effect, so a crash leaves both or neither. Importing a file cannot be
  one transaction: the key is reserved, the file copied, then the result saved. A reservation left by a crash is
  released at start-up and its partial file removed.
- Keys last 30 days. `jobs_one_active` still blocks duplicate work without a key.

## 14. Leases, heartbeats, recovery, cancellation

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: claim
  queued --> cancelled: cancel
  running --> succeeded: finish with a valid lease
  running --> failed: error, or attempts used up
  running --> queued: interrupted, attempts left
  running --> cancelling: cancel
  cancelling --> cancelled: process has ended
  failed --> queued: person retries
```

- **Heartbeat:** the worker reports every 5 s; the owner extends the 30 s lease at most every 10 s.
- **Fencing:** each claim has a new random token. Every later write requires it. A worker that was given up on and comes
  back changes no rows and stops, so it cannot overwrite the new attempt.
- **Expired lease:** the owner ends the old process group, waits until it is gone, and only then queues the job again. If
  the laptop slept, all leases get one fresh period first, so sleep is not mistaken for a crash.
- **Owner crash:** workers stop when their message channel closes. At start-up the owner takes the database lock, ends
  leftovers (process id **and** start time must match, so another program is never hit), queues interrupted jobs that
  have attempts left, and delivers waiting `outbox` events.
- **Repeats:** interruption is retried once, as today. A real error, such as an unreadable file, is not repeated
  automatically. Finished clips are cached, so a repeated render continues from there.
- **Cancel:** a waiting job is cancelled at once. A running one becomes `cancelling`; its process group is asked to
  stop, then forced after 5 s. Finishing requires state `running`, so cancel and finish cannot both win.

Today a cancelled job keeps working until its next step, and a retry in that gap can overlap it. This removes the gap.

## 15. Feedback and style

**Feedback events are only ever added.** Database triggers refuse changes and deletions. A correction is a new event that
retracts an earlier one. Each event says whether it is for `this_video` or `always`; the editor asks, and the default is
this video. Erasing a person's project is a separate, confirmed maintenance action with its own audit entry.

**Style profiles have versions and need a person.**

1. Events marked `always` can lead to a *proposed* version, with links to the events it came from.
2. The web editor shows what would change, beside the current version.
3. A signed-in person approves or rejects. MCP has no tool for this and its token is refused on that route. The
   database will not activate a version that is not approved.
4. Projects record the version they used. Approving a new one never changes an existing edit.

## 16. Publishing files

```
data/  (0700)
  reeloveya.sqlite            staging/<job>/<attempt>/     artifacts/<project>/<kind>/<artifact id>.<ext>  (0440)
```

1. The worker writes in its own staging folder, on the same disk.
2. The output is checked (as today), hashed and flushed to disk.
3. The owner checks the lease, then moves the file to a new name that has never been used, and flushes the folder.
4. One transaction adds the artifact row and finishes the job, still requiring the lease.

| Crash or loss | What is found | Recovery |
|---|---|---|
| During 1–2 | Staging folder, no row | Removed; job runs again |
| Between 3 and 4 | File without a row | Set aside, removed after 24 hours; job runs again, clips reused |
| After 4 | Row and file | Nothing to do |
| File deleted by hand | Row without a file | Marked `missing`; offered for re-rendering, or upload again if it was footage |

Deleting goes the other way: mark `deleting`, remove the file, mark `deleted`. Footage and exports are never removed by
clean-up; only the clip cache is, by size. Two present weaknesses end here: a new analysis overwrites the old one's
frames, and `db.json` is not flushed before it replaces the earlier copy.

## 17. Access and file permissions

- Listen on `127.0.0.1` only. Check the `Host` header, and refuse token requests that carry an `Origin`, so a web page
  cannot use the API. Browser sessions stay as they are, with the present cross-site check.
- One token per MCP client: random 256 bits, shown once, stored as a hash, revocable, with an expiry. Scopes: `read`,
  `edit`, `render`. No scope for approving, exporting, deleting, accounts or settings.
- The bridge reads its token from a file with mode 0600, never from the command line.
- Data folder 0700, database, backups and secrets 0600. **Today `data/db.json`, which contains the password hash, is
  readable by every account on the Linux system (0644, in a 0755 folder).** Path A corrects this too.
- These permissions protect against other accounts, not against a program running as you.
- Responses and logs never contain full paths, tokens or password hashes.

## 18. Migration, backup, rollback

**The first step changes no behaviour.** `sqliteRepository` implements the present `Repository` interface (`read`,
`update`), as the PostgreSQL one does. All 97 tests must pass on it unchanged. Job claiming, revisions and events then
move to direct statements one at a time.

**Moving the data** (`npm run db:to-sqlite`, with `--dry-run` as the default):

1. Require the app to be stopped, and hold its lock.
2. Copy `db.json` and `edits/workflow.bin` to `data/backups/<time>/`, with hashes. The originals are only read.
3. Build `reeloveya.sqlite.importing` in one transaction. Ids, password hashes, versions, approvals and dates are
   unchanged, so people stay signed in and links still work. Unknown fields are kept, not dropped.
4. Media stays where it is; rows are added for it. Unfinished jobs become interrupted jobs.
5. Verify: count per collection; export back to the JSON shape and compare every record; foreign keys; integrity check;
   every footage file present with its recorded hash. Any difference stops the move and is listed.
6. Rename the file into place. The setting `STORE=sqlite` selects it. `db.json` stays, read-only.

The present file is small: 1 account, 8 projects, 7 media files, 7 analyses, 14 plan versions, 40 jobs, 7 insights,
8 scripts, 11 renders. A rehearsal on a copy comes first and is reported to you.

**Rollback**

| When | How | Lost |
|---|---|---|
| Before the first write in SQLite | `STORE=json` | Nothing |
| Later | Export SQLite to `db.json` with the tested exporter, then `STORE=json` | Existing features: nothing. Style versions and feedback events go to a side file, because the JSON app cannot show them |
| Damaged database | Restore the newest good backup, then compare with files on disk | Changes since that backup |

**Backups.** Use SQLite's online backup from inside the owner, daily and before every migration, then open the copy and
check it. Keep 7 daily, 4 weekly, and every pre-migration copy. Never copy the live file by hand: recent changes may
still be in the WAL. Footage is large, so backups list its hashes; copying `data/` to another disk remains your job. A
restore is rehearsed in the tests, because an untested backup is not a backup.

**Still to prove:** behaviour on a real power cut or a forced `wsl --shutdown`, long-run speed at bulk size, and
`node:sqlite` inside the production build of Next.js. The last is the first task of path B; if it fails, the fallback is
the `better-sqlite3` package, which needs your approval.

**PostgreSQL** support stays in place during the move, untested by the usual run because it needs a server. Whether to
keep three stores afterwards is a later decision; I would then retire JSON writing.

## 19. Tests

Each runs on a temporary folder with small generated media. Crash tests start real processes and stop them with
`SIGKILL` at named points, not by simulating an error.

| Case | Must hold |
|---|---|
| 20 submissions at once on one base version | One revision; 19 get 409; no gap in numbers |
| Web edit and MCP edit together | One wins, the other is told the current version |
| Same request 50 times, same key | One effect, the same answer each time |
| Same key, different request | 409, no change |
| Two renders of one revision asked for together | One job |
| 4 claimers, 400 jobs | Each claimed once; never more than the heavy limit |
| Cancel while waiting, drawing, encoding, publishing | No process or staging file left; state `cancelled` |
| Cancel and finish at the same moment, 200 times | Exactly one outcome, and files agree with it |
| Cancel, then retry at once | The old attempt cannot write |
| Worker killed; worker silent; laptop sleep | Job repeated once; sleep alone repeats nothing |
| Owner killed at each of the 4 publishing steps | After restart: no row without a file, no lost finished work |
| Owner killed during import, claim, approval | All or nothing |
| Second owner started | Refused |
| Disk full; database locked; damaged file | Clear message, existing data untouched |
| Change or delete feedback; activate an unapproved style; approve with an MCP token | Refused by the database or the route |
| Transaction guard | Fails a test if any transaction exceeds 250 ms or a model or render starts inside one |
| Migration there and back, on a copy of real data | Every record equal; hashes equal; sign-in works |
| All existing tests and the browser test, on JSON and on SQLite | Pass |

# Part 3. Choice

## 20. The two paths

| | A. Prototype on JSON, app as only writer | B. SQLite first, then MCP |
|---|---|---|
| New parts | Bridge, six tools, spec, token, lock | All of A, plus schema, repository, migration, orchestrator, workers, publishing, style, feedback |
| Complexity | Low | High |
| Risk to working features | Low: added beside them, off by default | Medium to high: replaces storage and jobs under every feature |
| Data risk | None: format unchanged | Managed by copies, comparison and rollback, but real |
| My working time, a rough estimate without your reviews | 1 to 1.5 hours, plus about 1 hour of comparison runs | 4 to 6 hours, in several reviewed steps |
| Answers "is Claude better?" | Soon | Only after everything else |
| Safe against two processes writing | Yes, with the lock | Yes |
| Safe against crashes | As today: jobs repeat once; power loss can cost the last change or the file | Strong |
| Bulk editing | **Not suitable** | Suitable, one heavy job at a time on this computer |
| Thrown away later | The JSON lock and thin adapters, a small part | – |

**Why JSON does not reach bulk.** Every change, including each progress line, reads and rewrites the whole file. Measured
here with synthetic data of about 52 KB per video: 17 ms at 36 videos, 64 ms at 100, **422 ms at 500**, during which the
app answers nobody. There is also no lease, no fencing and no way to query one project alone.

**What path B does not improve:** video quality, or the speed of one render. If Claude's edits are not better, path B
would be effort spent on the wrong problem. That is the reason for A first.

## 21. Phases

| Phase | Content | Stop and decide |
|---|---|---|
| 0 | Phase 0 report: done, `docs/PHASE0_REPORT.md` | You accept the result |
| 1 | Path A, section 8, steps 1 to 6, plus lock and file permissions | Demonstration, one scene changed |
| 2 | Comparison, section 7, then your two further recordings | **Gate: is Claude clearly better?** If not, stop here |
| 3 | SQLite behind the present interface, migration rehearsed on a copy | You approve moving the real data |
| 4 | Orchestrator, leases, cancellation, publishing, crash tests | Crash tests pass |
| 5 | Feedback events, style versions and their approval screen | You approve the first style |
| 6 | Production MCP: client tokens, second client, setup guide | You decide on bulk editing, then on a Windows installer |

Each phase is its own set of local commits and can be reverted alone. Phases 3 to 6 are not approved by approving 1.

To keep path A from blocking path B: tools call services, never the store; ids and versions are already those of the
final design; `submit_edit_spec` already needs a base version; and clients see plain job states that will not change.

## 22. Decisions needed

1. **Path.** A first, then B only after the gate? Recommended: yes.
2. **Package.** Add `@modelcontextprotocol/server` 2.6.0? Recommended: yes. SQLite needs no package.
3. **Cancel.** Add a seventh tool, `cancel_job`? Recommended: yes.
4. **Rough-cut approval.** Let an MCP *preview* skip today's first approval? Approval before export stays. Recommended: yes.
5. **Transcripts.** Is it acceptable that transcripts reach the AI app you use?
