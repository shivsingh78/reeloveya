# Development progress
Roadmap to an installable Windows video editor. Branch `feat/hybrid-manual-editor`. Nothing is pushed.

| # | Phase | State | Commits |
|---|---|---|---|
| 0 | Known defects, manual editor, playback | Done | `2a7be01` `11f968c` `8b3436d` |
| 1 | AI provider interface | Done with stand-in services; **no real service has been called** | `18a9c17` |
| 2 | AI Integrations page | Done | `18a9c17` |
| 3 | Editing memory, versioned style profiles | Not started | |
| 4 | SQLite store, persistent jobs | Not started | |
| 5 | Bulk editing, review gallery | Not started | |
| 6 | Visual and audio quality checks | Not started (a first review after each preview exists) | |
| 7 | Electron app | Not started | |
| 8 | Windows installer | Not started. Nothing has run natively on Windows | |
| 9 | Clean-machine and acceptance tests | Not started | |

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

## Test results
2027-01-01, WSL laptop. Models, services and the transcriber were stand-ins; rendering and Windows encryption were real.

| Check | Result |
|---|---|
| Unit tests | 153 of 153 |
| `test:e2e` / `test:editor` / `test:editor:live` / `test:editor:manual` | 48 / 40 / 39 / 42 checks, all pass |
| `test:ai` / `test:providers` / `test:ollama:mock` | 28 / 16 / 14 checks, all pass |
| Typecheck, lint, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |

## Known limitations
- Prices are list prices stored in the code (OpenAI 2026-12-30, Anthropic 2026-12-10). They do not update themselves.
- Haiku 5.5 is counted at its long-prompt price, so its cost is overstated.
- The use of a subscription through MCP cannot be measured here.
- PostgreSQL tests were not run: they need a database server.
- Nobody has listened to or judged the edited results yet. See PROGRESS.md for older limits.

## Needs the owner
- A key and a budget for a first real request; permission to send a real transcript.
- At least four more real videos for the comparison.
- Running the installer on Windows.
