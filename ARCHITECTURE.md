# Architecture

One Next.js application, one job queue, local tools. Verified against the code on 2026-12-31.

```
Browser (app/editor) ── API (app/api/edit, login + ownership checks)
                              │
                   lib/edit/workflow.ts   LangGraph: order of steps and the two approval pauses
                              │
                   lib/edit/jobs.ts       pg-boss jobs, one heavy job at a time
        ┌──────────────┬──────┴───────┬──────────────┬──────────────┐
   analyse          plan (rough)    compose         revise         preview / export
   media.ts         plan.ts         direct-ai.ts    revise.ts      render.ts
   transcribe.ts    pauses.ts       storyboard.ts   agent.ts       compose.ts
   scripts/*.py     select.ts       director.ts     tools.ts       (FFmpeg + HyperFrames)
                              │
                   lib/store.ts           PostgreSQL, or a JSON file for local use
```

## The project representation

`PlanBody` (`lib/edit/types.ts`), checked by `validatePlan` (`plan.ts`), is what preview, export, rules, the agent and
the critic all use. A plan is immutable: every change is a new version with a parent.

It is a **single video track**: ordered clips of source footage, each with crop, zoom, speed, transition, captions and
at most one scene graphic. It cannot yet express several tracks, free placement, keyframes, a separate audio track or
a project with no source footage. The timeline workspace and the video creator both need that model (phase 2).

## Where models are used

| Use | Code | Fallback |
|---|---|---|
| Rough-cut style | `plan.ts` | rules |
| Scene choice, 5 beats a call | `direct-ai.ts` → `storyboard.ts` (validates) | plain scenes |
| Requests the rules cannot read | `agent.ts` → `tools.ts` (validated operations) | says it was not understood |

All calls go through `lib/ai/service.ts` behind `LlmProvider`. Editing is local unless `EDIT_ALLOW_PAID_AI=true`.
No model sees video frames. A model never supplies markup, commands, paths or timings.

## Limits to know about

- `PostgreSQL` storage loads the whole database per operation: fine for a team, not for bulk or many users.
- Rate limits and locks are in memory: one application process.
- 10 GB of memory: the speech model, the language model and a render must not run together.
