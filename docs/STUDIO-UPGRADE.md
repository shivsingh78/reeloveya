# Motion graphics and creative intelligence upgrade: assessment and plan

## 1. What exists now
- **One project model** for canvas, timeline, MCP, database and renderer; versions, undo/redo, locks, approval gates.
- **Motion engine** (`lib/edit/motion.ts`): cubic Bezier easing, 11 entrances and exits, positions with turning and fading, masks,
  motion blur, colour tables, noise reduction.
- **24 graphics** (`lib/edit/templates.ts`): each is a function from a few fields to page markup and a list of movements. The canvas,
  the gallery and the export all use that same function.
- **Speech:** word timings in the captions, one marked keyword per line, and a check that stops AI apps showing unsaid figures.
- **Seeing:** a face detector (OpenCV) that samples a frame every 2 s or more and keeps the middle position, used only for cropping.
- **AI:** an 8-tool MCP server; an in-app model agent limited to 6 steps without streaming; a critic that flags repeated pictures and
  graphics; client style profiles (editing memory).

## 2. Gaps against the brief
| Area | Missing |
|---|---|
| Templates | Entrances only (no staggered exits), no speed or intensity setting, one layout each, many are cards |
| Style packs | None. Colour and font are set layer by layer; only Poppins and Noto Sans are bundled |
| Safety | No face position over time for graphics; no graphic-to-graphic collision check; moving layers are skipped; one safe zone |
| Editing | Effects cannot be dragged onto the timeline or previewed before adding; no saved presets |
| Vision | No person segmentation, no background removal, no object tracking |
| Creative choices | Nothing picks a graphic from the meaning of the speech; qualifiers such as "eligible" are not protected |
| Proof | Codex through MCP and the API director have never run here; no real-footage comparison |

## 3. Architecture
- **Design tokens.** A template gets a `style` (fonts, colours, corner, shadow, texture, movement character, intensity) instead of
  hard-coded values. A style pack is one such object. A project picks a pack; a layer may override single values. Old layers have no
  style and look as before.
- **Movement presets.** Named entrance, emphasis and exit behaviours built on the existing curves (a spring is an overshooting curve
  sequence), with speed and intensity. One place, used by all templates.
- **Placement.** One function takes face track, caption boxes, other layers and the platform's safe zone, and returns free places.
  Manual "auto place", the director and the quality check all call it.
- **Director.** Transcript -> beats (claim, number, comparison, process, product, feeling) -> per beat either a template with grounded
  words or nothing. Deterministic rules first; a model only ranks and writes. Output is ordinary timeline operations, so MCP and hand
  editing see the same result. Leaving the footage alone is the default.

## 4. Can be built on the current engine, no new model
Kinetic typography synced to word times, animated bento grid, mixed-media collage (paper drawn in CSS/SVG), split-screen layouts,
speech-to-motion diagrams (message to many customers, process, comparison), floating UI demonstrations (drawn, marked as
illustration), marker and scribble, editorial layout, storytelling timeline, product carousel, data diagrams, freeze-frame
introduction (a still from the footage), product reveal and 2.5D parallax **with pictures that already have a transparent background**.
That is 13 to 14 new templates.

## 5. Needs a dependency or model (approval before any model download)
| Feature | Needs | Without it |
|---|---|---|
| Text behind the speaker | A small local person-segmentation model; sizes to be confirmed before asking | Not offered |
| Cut-out product from an ordinary photo | A local background-removal model (larger) | Use a transparent PNG |
| Tracked annotations | Optical flow in the OpenCV already used, from a point the user clicks: no model. Finding objects by name needs a model | Place by hand |
| Luxury and handwritten packs | Extra open-licensed font packages, including Devanagari ones | Fewer packs look distinct |
| Director quality with a real model | An API key and budget, or your Claude Code / Codex through MCP | Rules and a stand-in only |

## 6. Phases, in order of visual gain for least risk
| # | Phase |
|---|---|
| A | Commit the 24 graphics once the regression passes |
| B | Movement presets, then rework the 24 (typography, depth, exits, speed) |
| C | Design tokens, six style packs, fonts, brand assets, saved presets |
| D | New templates from section 4 |
| E | Face track, placement, collision, safe zones, repetition |
| F | Effect browser: drag to timeline, preview before adding, keyframe editing of graphics |
| G | Creative director and the richer MCP tools |
| H | Segmentation, cut-outs and tracking (after approval) |
| I | Contact sheet of every template and pack, rendered demonstration, `IMG_7417` benchmark |

## 7. Done when
- **B:** every template is reworked, enters and leaves with its parts staggered, and obeys speed and intensity; old projects render
  identically.
- **C:** each pack renders every compatible template in English, Hindi and Hinglish in 9:16, 16:9 and 1:1 without overflow; a user can
  change fonts, colours and intensity in the app.
- **D:** at least 40 templates; each passes browser, export, canvas-against-file, cut-across, long-text and MCP tests.
- **E:** on real footage no graphic covers a face or caption unflagged; with no face found, placement falls back to safe zones.
- **F:** each effect can be dragged, previewed, adjusted, saved as a preset and undone.
- **G:** on the benchmark transcript it chooses graphics with grounded words, keeps qualifiers, and leaves stretches untouched; real
  MCP runs are recorded.
- **H:** works offline; off by default where the model is absent.
- **I:** technical measures and your own creative ratings are reported separately.

## 8. Risks and performance
- **Memory** is the tightest limit: with a dev server and a local model loaded, under 1 GB has been free. One render at a time, and
  tests wait for room.
- **Render time:** blur, large shadows and textures slow filming. Measure each pack; camera smear already adds about 1 s per second
  of zooming video at 1080x1920.
- **Backward compatibility:** restyling the 24 would change videos that already use them. Layers keep a template version; old ones
  keep the old drawing.
- **Truthfulness:** diagrams must not invent figures, products, reviews or drop qualifiers.
- **Originality:** all designs are our own; no proprietary template or app interface is copied.
- **Taste** cannot be tested automatically. Your review of the contact sheet and the demonstration is the real gate.
