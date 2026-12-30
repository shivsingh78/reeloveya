# Reeloveya (internal prototype)

> **Read this first (2026-12-30).** Configuration, accounts and database setup below replace any older
> instructions in this file (old `APIFY_MODE`/`APIFY_TOKEN` names are no longer read). See `PROGRESS.md` and `.env.example`.

## Current setup

```bash
npm install
npm run build && npm start          # http://127.0.0.1:3100, demo mode, no keys needed
npm run user:add -- you@company approver   # creating any account turns sign-in on
```

PostgreSQL (optional): set `DATABASE_URL` in `.env.local`, then `npm run db:migrate`, or
`npm run db:import` to also copy `data/db.json` (left untouched). Back up `data/` first.

Going live (administrator): set `APP_MODE=live`, `AUTH_SECRET`, `MONTHLY_API_BUDGET_USD`,
`MAX_VIDEO_COST_USD`, then per provider `*_ENABLED=true` and its key (Apify also `APIFY_AUTHORIZED_BY`).
Check Settings, then try one small request per provider and compare with the vendor's bill.

```
Browser -> Next.js routes (auth, roles) -> services -> repository (JSON | PostgreSQL)
                                              |-> Apify / OpenAI / Sarvam / Pexels (budget ledger)
                                              |-> job queue (memory | pg-boss) -> HyperFrames + FFmpeg -> MP4
```

Data flow: ingest -> analyse -> draft -> review -> approve -> voice -> render -> ffprobe -> download.

Checks: `npm run typecheck`, `lint`, `test`, `build`, `test:e2e`, `test:render`,
and `TEST_DATABASE_URL=... npm run test:db`.

---


Observation → analysis → script → human approval → faceless vertical video → preview and download.

## Run
Needs Node 22+ and about 1 GB free RAM for rendering. No API keys.

    npm install
    npm run build
    npm start            # http://127.0.0.1:3100

FFmpeg/ffprobe come from npm packages. HyperFrames uses a local headless Chrome
(on a fresh machine it may download one on the first render).

Tests: `npm run typecheck`, `npm test`, `npm run build && npm run test:e2e`
(e2e uses port 3200 and Chrome at `~/.local/bin/google-chrome`, or set `CHROME_PATH`).

Data lives in `./data` (delete it to reset to the demo dataset). Sample videos: `./samples`.
Demo dataset: `lib/demo.ts` (synthetic).

## Apify import (optional)
Off by default. Try it free with made-up responses: `APIFY_MODE=synthetic npm start`.

Actors: `apify/instagram-profile-scraper` (followers, private flag) and `apify/instagram-reel-scraper` (plays, likes, comments, caption, time).
These collect from Instagram's public web pages. They are **not** Meta's official API, and Instagram's terms restrict automated collection. Management should accept that risk in writing before live use.

**Live integration test (not yet run):**
1. Record who authorized it and which accounts may be collected.
2. Copy `.env.example` to `.env.local`; set `APIFY_MODE=live`, a development token, `APIFY_AUTHORIZED_BY`, `APIFY_MAX_USD_PER_IMPORT=0.02`, `APIFY_MONTHLY_USD_CAP=0.10`, `APIFY_ALLOWED_HANDLES=<your own account>`, `APIFY_MAX_POSTS=3`.
3. Set a spending limit in the Apify console too.
4. Restart, import your own profile once (estimate $0.0104).
5. Compare followers, captions and counts with Instagram, and the cost with the Apify console.

Limits: trend score needs views, likes, comments and followers. "Views" is Apify's view or play count. No transcripts, media downloads or scheduled monitoring. Cost booking is an estimate that never goes below list price; the console is authoritative.

## Two-minute demo
1. **Overview** (15s): the production line and the approval gate. Demo figures are labelled.
2. **Trends** (30s): paste `https://www.instagram.com/reel/AbC123xyz/`, add a topic, an opening line and four metrics. Show score and hook analysis. Say clearly: nothing is fetched from Instagram.
3. **Generate Script** (30s): edit the hook, Save, Submit for review, Approve, then edit again to show approval is cancelled. Save, resubmit, approve.
4. **Generate video** (30s): a 15s render takes roughly half a minute. While waiting, open a sample.
5. **Projects** (15s): play, download. Studio also has a Hindi script waiting for approval.

## Real versus mocked
| Real and tested | Mocked or missing |
| --- | --- |
| URL validation | Live Instagram collection (Apify built, tested with synthetic responses only) |
| Server-side approval gate and versioning | AI script writing (fixed templates per language; body lines do not depend on the topic) |
| 1080×1920 30fps MP4 rendering | AI voice (silent unless you upload a recording; no caption/voice sync) |
| Narration file mixed into the MP4 | Transcription |
| Video upload stored and inspected | Analysis of uploaded video content |
| Trend score and hook rules (simple heuristics) | Monitored profiles (3 fake handles) |
| JSON persistence across restart | Login, roles, multiple users |

## Architecture
    app/            pages and API route handlers (Next.js 15)
    lib/store.ts    Repository interface, JSON file implementation
    lib/scripts.ts  versions, state machine DRAFT > IN_REVIEW > APPROVED|REJECTED
    lib/insights.ts ingestion boundary      lib/analysis.ts  scoring
    lib/providers/  script, voice, transcription, video interfaces (only demo script implemented)
    lib/render/     composition builder, one-at-a-time queue, ffprobe check

A render stores a snapshot of the approved script. Services are separate from routes so MCP tools can call them later.

## Before real use
- Authentication and an approver role. Today anyone who can reach the app can approve.
- PostgreSQL + Drizzle, pg-boss. The JSON store is safe for one process only.
- Meta app, App Review and Business Verification.
- LLM and TTS providers with spend limits and a cost ledger.
- Word-level caption alignment, stock footage and images, brand logo, more templates.
- Storage cleanup, upload scanning, rate limits, `npm audit` review.
# reeloveya
