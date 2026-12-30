# Progress (2026-12-30)

## Completed and tested (providers mocked)
- [x] Demo mode with no keys; provider status page; fail-closed config
- [x] Login, editor/approver roles, approval audit, rate limits, private media
- [x] Script versions; approval voided by any change
- [x] PostgreSQL + Drizzle migration, JSON import, pg-boss jobs, crash recovery
- [x] Renders at 10, 15, 30, 60 s, 1080x1920, plus 540p preview; ffprobe validation
- [x] Budget and per-video cost limits; SSRF-safe stock downloads
- [x] npm audit (production): 0 vulnerabilities (postcss override)

## Partial
- [ ] Apify, OpenAI, Sarvam, Pexels adapters: written from documentation, **never run against the live services**
- [ ] Caption sync is per segment (measured audio), not word level
- [ ] MCP: tool schemas and service functions only, no server
- [ ] Monitoring runs only while the app is running
- [ ] Pexels scene picker and AI buttons in the UI appear only when configured; not browser-tested in that state

## Blocked
- [ ] Live integration tests: need credentials, budgets and authorisation
- [ ] Meta Instagram API: no adapter

## Untested / risks
- OpenAI usage field names (`usage.input_tokens`, `output_tokens`) were not confirmed in the docs read; missing usage is billed at the worst case
- Model prices are list prices checked 2026-12-30; the ledger is an estimate
- One app process assumed (rate limits and import tracking are in memory)
- Apify actors scrape public pages; Instagram's terms restrict this (management decision)
- 4 moderate audit findings remain in the dev-only `drizzle-kit`
- Real renders on a 16 GB target machine and with real Sarvam audio
