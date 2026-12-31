# Acceptance criteria

A box is ticked only when demonstrated with real output, with the evidence noted. Mocked tests do not count.

## Phase 1: engine and footage understanding
- [x] IMG_7417 from upload to export **in the browser** with real local models (2026-12-31, 9.5 min; creative quality poor)
- [ ] Two more authorised videos on other topics, same way (**needs the videos**)
- [x] A restarted or reworded first take is removed without any video-specific text (real run, 0.7–4.1 s)
- [ ] Words the speech model was unsure of are pointed out for correction
- [x] Speech models compared on real audio (`IMPLEMENTATION_PLAN.md`, measurements)
- [x] Export 1080×1920 H.264/AAC, picture and sound in step, frames inspected (one video; not heard)

## Phase 2: canonical timeline and workspace
- [ ] Several tracks in one validated model; existing projects still open
- [ ] Trim, split, reorder, duplicate, delete, undo and redo by hand, reflected in the render
- [ ] Manual and AI edits change the same data
- [ ] Media panel, preview controls, timeline with thumbnails and waveforms, assistant panel

## Phase 3: agent, tools, providers
- [ ] A real model completes a multi-step request through tools only
- [ ] Provider registry refuses a model that lacks the needed capability
- [ ] Usage, errors, latency and spending limit visible

## Phase 4: storyboard, assets, creation
- [ ] Five different topics, no code change between them
- [ ] Missing assets listed once; one upload updates every beat that needed it
- [ ] Approve, edit, suggest and reject per beat; reject keeps the footage
- [ ] A video made from a prompt with no uploaded footage

## Phase 5: composition, quality review, approval
- [ ] Planted defects found in a rendered file and fixed; approved beats untouched
- [ ] Automatic attempts are limited and a worse result is discarded
- [ ] Only the exact human-approved version exports

## Phases 6 to 8
- [ ] Preferences: saved on approval, visible, deletable, never shared across users
- [ ] Batches of 5, 10 and 20 with measured time and memory; one failure does not stop the rest
- [ ] Security review, tenant isolation, licences checked, before anyone outside the team
